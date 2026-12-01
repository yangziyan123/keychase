import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { isRankedDivision, replayRankedRun, RANKED_RULES_VERSION } from "../src/ranked.js";

const database = createClient(
  Deno.env.get("SUPABASE_URL"),
  JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
  { auth: { autoRefreshToken: false, persistSession: false } },
);
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};
const RUN_WINDOW_MS = 15 * 60_000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class RequestError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function reply(data, status = 200, cache = "no-store") {
  return Response.json(data, {
    status,
    headers: { ...cors, "cache-control": cache, vary: "Authorization" },
  });
}

async function jsonBody(request, limit = 1_024) {
  if (!request.body) throw new RequestError(400, "invalid_request");
  if (Number(request.headers.get("content-length")) > limit) throw new RequestError(413, "payload_too_large");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new RequestError(413, "payload_too_large");
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    const data = JSON.parse(text + decoder.decode());
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {
    // Use the same response for every malformed body.
  }
  throw new RequestError(400, "invalid_request");
}

async function player(request, optional = false) {
  const authorization = request.headers.get("authorization");
  if (!authorization && optional) return null;
  const token = authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) throw new RequestError(401, "sign_in_required");
  const { data, error } = await database.auth.getUser(token);
  if (error?.status >= 500) throw error;
  if (error || !data?.user || data.user.is_anonymous) throw new RequestError(401, "sign_in_required");
  return data.user.id;
}

function readDivision(language, difficulty) {
  if (!isRankedDivision(language, difficulty)) throw new RequestError(400, "invalid_division");
  return { language, difficulty };
}

function challengeDay() {
  // The ranked map rotates at midnight in Asia/Shanghai (UTC+8).
  return new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
}

async function dailySeed(day, language, difficulty) {
  const input = new TextEncoder().encode(`keychase:${RANKED_RULES_VERSION}:${day}:${language}:${difficulty}`);
  return new DataView(await crypto.subtle.digest("SHA-256", input)).getUint32(0);
}

function runConfig(run) {
  return {
    run_id: run.id, day: run.challenge_day, rules_version: run.rules_version,
    language: run.language, difficulty: run.difficulty, seed: run.seed,
  };
}

function score(run) {
  return {
    ...runConfig(run), distance_dm: run.distance_dm, duration_ms: run.duration_ms,
    accuracy: run.accuracy, typing_rate: run.typing_rate,
  };
}

async function leaderboard(request, url) {
  const { language, difficulty } = readDivision(url.searchParams.get("language"), url.searchParams.get("difficulty"));
  const userId = await player(request, true);
  const params = { p_language: language, p_difficulty: difficulty, p_user_id: userId };
  const cache = userId ? "no-store" : "public, max-age=15";

  if (url.searchParams.get("scope") === "all") {
    const { data, error } = await database.rpc("keychase_total_leaderboard", params);
    if (error) throw error;
    return reply({ language, difficulty, ...data }, 200, cache);
  }

  // Older clients still expect daily scores and a date.
  const day = challengeDay();
  const { data, error } = await database.rpc("keychase_leaderboard", {
    ...params, p_day: day, p_rules_version: RANKED_RULES_VERSION,
  });
  if (error) throw error;
  return reply({ day, language, difficulty, ...data }, 200, cache);
}

async function profile(request, userId) {
  if (request.method === "GET") {
    const { data, error } = await database.from("keychase_profiles").select("nickname").eq("user_id", userId).maybeSingle();
    if (error) throw error;
    return reply({ nickname: data?.nickname ?? null });
  }
  const body = await jsonBody(request);
  const nickname = typeof body.nickname === "string" ? body.nickname.normalize("NFKC").trim().replace(/ +/g, " ") : "";
  const length = Array.from(nickname).length;
  if (length < 2 || length > 24 || /[\p{C}\p{Zl}\p{Zp}]/u.test(nickname)) {
    throw new RequestError(400, "invalid_nickname");
  }
  const { error } = await database.from("keychase_profiles").upsert({ user_id: userId, nickname });
  if (error) throw error;
  return reply({ nickname });
}

async function start(request, userId) {
  const body = await jsonBody(request);
  const { language, difficulty } = readDivision(body.language, body.difficulty);
  if (body.rules_version !== RANKED_RULES_VERSION) throw new RequestError(409, "rules_changed");
  const day = challengeDay();
  const seed = await dailySeed(day, language, difficulty);
  const { data, error } = await database.rpc("keychase_start_run", {
    p_user_id: userId, p_day: day, p_language: language, p_difficulty: difficulty,
    p_rules_version: RANKED_RULES_VERSION, p_seed: seed,
  });
  if (error?.code === "23503") throw new RequestError(409, "nickname_required");
  if (error?.code === "PT429") throw new RequestError(429, "too_many_runs");
  if (error) throw error;
  return reply(runConfig(data), 201);
}

async function finish(request, userId) {
  const { run_id: runId, events } = await jsonBody(request, 256 * 1_024);
  if (typeof runId !== "string" || !uuid.test(runId)) throw new RequestError(400, "invalid_request");
  const { data: run, error: readError } = await database.from("keychase_ranked_runs").select()
    .eq("id", runId).eq("user_id", userId).maybeSingle();
  if (readError) throw readError;
  if (!run) throw new RequestError(404, "run_not_found");
  if (run.finished_at) return reply(score(run));
  if (Date.now() - Date.parse(run.created_at) > RUN_WINDOW_MS) throw new RequestError(410, "run_expired");
  if (run.rules_version !== RANKED_RULES_VERSION) throw new RequestError(409, "rules_changed");

  const stats = replayRankedRun(run, events);
  if (!stats || stats.distance_dm <= 0) throw new RequestError(422, "invalid_replay");
  const { data, error } = await database.rpc("keychase_finish_run", {
    p_user_id: userId, p_run_id: runId, p_distance_dm: stats.distance_dm, p_duration_ms: stats.duration_ms,
    p_accuracy: stats.accuracy, p_typing_rate: stats.typing_rate,
  });
  if (error?.code === "PT410") throw new RequestError(410, "run_expired");
  if (error?.code === "PT404") throw new RequestError(404, "run_not_found");
  if (error?.code === "PT422") throw new RequestError(422, "invalid_replay");
  if (error) throw error;
  return reply(score(data));
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  try {
    const url = new URL(request.url);
    const path = url.pathname.split("/").filter(Boolean).at(-1);
    if (path === "leaderboard" && request.method === "GET") return await leaderboard(request, url);
    if (path === "profile" && ["GET", "POST"].includes(request.method)) {
      return await profile(request, await player(request));
    }
    if (path === "runs" && request.method === "POST") return await start(request, await player(request));
    if (path === "finish" && request.method === "POST") return await finish(request, await player(request));
    throw new RequestError(404, "not_found");
  } catch (error) {
    if (error instanceof RequestError) return reply({ error: error.code }, error.status);
    console.error("Keychase request error", error.code ?? error.name ?? "unknown");
    return reply({ error: "server_error" }, 500);
  }
});
