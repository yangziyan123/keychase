create index keychase_total_rank_candidates on public.keychase_daily_bests (
  language, difficulty, user_id, distance_dm desc, achieved_at, run_id
);

create function public.keychase_total_leaderboard(
  p_language text, p_difficulty text, p_user_id uuid
) returns jsonb
language sql stable set search_path = '' as $$
  with best_scores as (
    select distinct on (b.user_id) b.user_id, b.run_id, b.distance_dm, b.achieved_at
    from public.keychase_daily_bests b
    where b.language = p_language and b.difficulty = p_difficulty
    order by b.user_id, b.distance_dm desc, b.achieved_at, b.run_id
  ), ranked_scores as (
    select user_id, run_id, distance_dm,
      row_number() over (order by distance_dm desc, achieved_at, run_id) as rank
    from best_scores
  ), entries as (
    select s.rank, p.nickname, s.distance_dm, r.accuracy, r.typing_rate
    from ranked_scores s
    join public.keychase_profiles p on p.user_id = s.user_id
    join public.keychase_ranked_runs r on r.id = s.run_id
    where s.rank <= 30
  )
  select jsonb_build_object(
    'entries', coalesce((select jsonb_agg(to_jsonb(entries) order by rank) from entries), '[]'::jsonb),
    'mine', (
      select jsonb_build_object('distance_dm', distance_dm, 'rank', rank)
      from ranked_scores where user_id = p_user_id
    )
  );
$$;

revoke execute on function public.keychase_total_leaderboard(text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.keychase_total_leaderboard(text, text, uuid)
  to service_role;
