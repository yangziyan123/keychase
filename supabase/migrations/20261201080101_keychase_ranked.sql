create table public.keychase_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  nickname text not null check (char_length(nickname) between 2 and 24)
);

create table public.keychase_ranked_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.keychase_profiles (user_id) on delete cascade,
  challenge_day date not null,
  language text not null check (language in ('zh', 'en')),
  difficulty text not null check (difficulty in ('easy', 'normal', 'hard')),
  rules_version integer not null check (rules_version > 0),
  seed bigint not null check (seed between 0 and 4294967295),
  created_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  distance_dm integer check (distance_dm > 0),
  duration_ms integer check (duration_ms between 1 and 360000),
  accuracy integer check (accuracy between 0 and 100),
  typing_rate integer check (typing_rate >= 0),
  check ((finished_at is null and distance_dm is null and duration_ms is null and accuracy is null and typing_rate is null)
      or (finished_at is not null and distance_dm is not null and duration_ms is not null and accuracy is not null))
);

create index keychase_runs_by_user on public.keychase_ranked_runs (user_id, created_at desc);

create table public.keychase_daily_bests (
  challenge_day date not null,
  language text not null,
  difficulty text not null,
  rules_version integer not null,
  user_id uuid not null references public.keychase_profiles (user_id) on delete cascade,
  run_id uuid not null references public.keychase_ranked_runs (id) on delete cascade,
  distance_dm integer not null,
  achieved_at timestamptz not null,
  primary key (challenge_day, language, difficulty, rules_version, user_id)
);

create index keychase_daily_rank on public.keychase_daily_bests (
  challenge_day, language, difficulty, rules_version, distance_dm desc, achieved_at, run_id
);
create index keychase_personal_best on public.keychase_daily_bests (
  user_id, language, difficulty, rules_version, distance_dm desc
);
create index keychase_daily_run on public.keychase_daily_bests (run_id);

alter table public.keychase_profiles enable row level security;
alter table public.keychase_ranked_runs enable row level security;
alter table public.keychase_daily_bests enable row level security;

revoke all on public.keychase_profiles, public.keychase_ranked_runs, public.keychase_daily_bests
  from public, anon, authenticated;
grant select on public.keychase_profiles, public.keychase_ranked_runs to authenticated;
grant select, insert, update on public.keychase_profiles, public.keychase_ranked_runs, public.keychase_daily_bests
  to service_role;

create policy keychase_read_own_profile on public.keychase_profiles for select to authenticated
  using ((select auth.uid()) = user_id);
create policy keychase_read_own_runs on public.keychase_ranked_runs for select to authenticated
  using ((select auth.uid()) = user_id);

create function public.keychase_start_run(
  p_user_id uuid, p_day date, p_language text, p_difficulty text, p_rules_version integer, p_seed bigint
) returns public.keychase_ranked_runs
language plpgsql set search_path = '' as $$
declare
  started public.keychase_ranked_runs;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 7460));
  if (
    select count(*) from public.keychase_ranked_runs
    where user_id = p_user_id and created_at >= now() - interval '1 minute'
  ) >= 8 then
    raise sqlstate 'PT429' using message = 'Too many ranked runs';
  end if;

  insert into public.keychase_ranked_runs (user_id, challenge_day, language, difficulty, rules_version, seed)
  values (p_user_id, p_day, p_language, p_difficulty, p_rules_version, p_seed)
  returning * into started;
  return started;
end;
$$;

create function public.keychase_finish_run(
  p_user_id uuid, p_run_id uuid, p_distance_dm integer, p_duration_ms integer, p_accuracy integer, p_typing_rate integer
) returns public.keychase_ranked_runs
language plpgsql set search_path = '' as $$
declare
  finished public.keychase_ranked_runs;
  settled_at timestamptz;
begin
  select * into finished from public.keychase_ranked_runs
    where id = p_run_id and user_id = p_user_id for update;
  if not found then
    raise sqlstate 'PT404' using message = 'Ranked run not found';
  end if;
  if finished.finished_at is not null then return finished; end if;
  settled_at := clock_timestamp();
  if settled_at > finished.created_at + interval '15 minutes' then
    raise sqlstate 'PT410' using message = 'Ranked run expired';
  end if;
  if settled_at + interval '750 milliseconds' < finished.created_at + p_duration_ms * interval '1 millisecond' then
    raise sqlstate 'PT422' using message = 'Impossible elapsed time';
  end if;

  update public.keychase_ranked_runs set
    finished_at = settled_at, distance_dm = p_distance_dm, duration_ms = p_duration_ms,
    accuracy = p_accuracy, typing_rate = p_typing_rate
  where id = p_run_id returning * into finished;

  insert into public.keychase_daily_bests as best (
    challenge_day, language, difficulty, rules_version, user_id, run_id, distance_dm, achieved_at
  ) values (
    finished.challenge_day, finished.language, finished.difficulty, finished.rules_version,
    finished.user_id, finished.id, finished.distance_dm, finished.finished_at
  )
  on conflict (challenge_day, language, difficulty, rules_version, user_id) do update set
    run_id = excluded.run_id, distance_dm = excluded.distance_dm, achieved_at = excluded.achieved_at
  where excluded.distance_dm > best.distance_dm
    or (excluded.distance_dm = best.distance_dm
      and (excluded.achieved_at, excluded.run_id) < (best.achieved_at, best.run_id));

  return finished;
end;
$$;

create function public.keychase_leaderboard(
  p_day date, p_language text, p_difficulty text, p_rules_version integer, p_user_id uuid
) returns jsonb
language sql stable set search_path = '' as $$
  with top_scores as (
    select b.user_id, b.run_id, b.distance_dm, b.achieved_at
    from public.keychase_daily_bests b
    where b.challenge_day = p_day and b.language = p_language
      and b.difficulty = p_difficulty and b.rules_version = p_rules_version
    order by b.distance_dm desc, b.achieved_at, b.run_id
    limit 30
  ), mine as (
    select b.run_id, b.distance_dm, b.achieved_at
    from public.keychase_daily_bests b
    where b.challenge_day = p_day and b.language = p_language
      and b.difficulty = p_difficulty and b.rules_version = p_rules_version and b.user_id = p_user_id
  ), entries as (
    select row_number() over (order by s.distance_dm desc, s.achieved_at, s.run_id) as rank,
      p.nickname, s.distance_dm, r.accuracy, r.typing_rate
    from top_scores s join public.keychase_profiles p on p.user_id = s.user_id
    join public.keychase_ranked_runs r on r.id = s.run_id
  )
  select jsonb_build_object(
    'entries', coalesce((select jsonb_agg(to_jsonb(entries) order by rank) from entries), '[]'::jsonb),
    'mine', (
      select jsonb_build_object('distance_dm', m.distance_dm, 'rank', 1 + (
        select count(*) from public.keychase_daily_bests b
        where b.challenge_day = p_day and b.language = p_language
          and b.difficulty = p_difficulty and b.rules_version = p_rules_version
          and (b.distance_dm > m.distance_dm or
            (b.distance_dm = m.distance_dm and (b.achieved_at, b.run_id) < (m.achieved_at, m.run_id)))
      )) from mine m
    ),
    'personal_best_dm', (
      select b.distance_dm from public.keychase_daily_bests b
      where b.user_id = p_user_id and b.language = p_language
        and b.difficulty = p_difficulty and b.rules_version = p_rules_version
      order by b.distance_dm desc limit 1
    )
  );
$$;

revoke execute on function
  public.keychase_start_run(uuid, date, text, text, integer, bigint),
  public.keychase_finish_run(uuid, uuid, integer, integer, integer, integer),
  public.keychase_leaderboard(date, text, text, integer, uuid)
  from public, anon, authenticated;
grant execute on function
  public.keychase_start_run(uuid, date, text, text, integer, bigint),
  public.keychase_finish_run(uuid, uuid, integer, integer, integer, integer),
  public.keychase_leaderboard(date, text, text, integer, uuid)
  to service_role;
