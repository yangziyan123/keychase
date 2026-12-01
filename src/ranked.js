import { createArticleDeck } from "./articles.js";
import { Chase } from "./chase.js";
import { DIFFICULTIES } from "./difficulty.js";
import { randomFor } from "./route.js";

// Bump this when timed gameplay or the article catalog changes.
export const RANKED_RULES_VERSION = 1;
export const RANKED_TICK_MS = 20;
export const MAX_RANKED_TICKS = 6 * 60_000 / RANKED_TICK_MS;
export const MAX_RANKED_EVENTS = 6_000;
const MAX_INPUT_LENGTH = 32;

export function isRankedDivision(language, difficulty) {
  return (language === "zh" || language === "en") && typeof difficulty === "string" && Object.hasOwn(DIFFICULTIES, difficulty);
}

export function isRankedInput(value) {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_INPUT_LENGTH * 2
    && !/[\p{Cc}\p{Cs}]/u.test(value) && Array.from(value).length <= MAX_INPUT_LENGTH;
}

export function createRankedRun({ language, difficulty, seed }) {
  const deck = createArticleDeck(language, undefined, difficulty, randomFor(seed ^ 0x12beb101, 0));
  const chase = new Chase(language, seed, deck, difficulty);
  let tick = 0;

  function advance(toTick) {
    while (tick < toTick && chase.phase === "running") {
      chase.step(RANKED_TICK_MS / 1_000);
      tick++;
      // In ranked play the prompt depends on the route and distance, not on camera visibility.
      const piece = chase.route.pieceAt(chase.thief);
      if (!piece.turn && chase.pedestrian.at <= piece.end && chase.pedestrian.at - chase.thief <= 30) {
        chase.revealPedestrian();
      }
    }
  }

  function apply(action, value) {
    if (action === "type") return chase.submit(value);
    if (action === "cancel-greeting") chase.cancelGreeting();
    else chase.editRewardCommand(action === "erase" ? "Backspace" : "Escape");
  }

  return { chase, advance, apply };
}

export function replayRankedRun(challenge, events) {
  if (!Array.isArray(events) || events.length === 0 || events.length > MAX_RANKED_EVENTS) return null;
  const { chase, advance, apply } = createRankedRun(challenge);
  let previous = 0;
  for (const event of events) {
    if (!Array.isArray(event)) return null;
    const [tick, action, value] = event;
    if (!Number.isInteger(tick) || tick < previous || tick >= MAX_RANKED_TICKS) return null;
    if (chase.phase === "ready" && tick !== 0) return null;
    if (action === "type" ? event.length !== 3 || !isRankedInput(value)
      : event.length !== 2 || !["erase", "cancel-reward", "cancel-greeting"].includes(action)) return null;
    advance(tick);
    if (chase.phase === "finished") return null;
    apply(action, value);
    previous = tick;
  }
  advance(MAX_RANKED_TICKS);
  if (chase.phase !== "finished") return null;

  return {
    distance_dm: Math.round(chase.distance * 10),
    duration_ms: Math.round(chase.elapsed * 1_000),
    accuracy: chase.accuracy,
    typing_rate: chase.rate,
  };
}
