import assert from "node:assert/strict";
import test from "node:test";
import { createRankedRun, MAX_RANKED_TICKS, replayRankedRun } from "../src/ranked.js";

const challenge = { language: "zh", difficulty: "easy", seed: 8675309 };

test("Chinese IME batches, pedestrian greetings and reward edits replay on the same fixed clock", () => {
  const run = createRankedRun(challenge);
  const { chase } = run;
  const events = [];
  const submit = (tick, action, value) => {
    events.push(value === undefined ? [tick, action] : [tick, action, value]);
    run.apply(action, value);
  };
  let greeted = false;
  let claimed = false;
  for (let tick = 0; tick < MAX_RANKED_TICKS; tick++) {
    run.advance(tick);
    if (chase.phase === "finished") break;
    if (tick % 12 !== 0) continue;
    if (chase.canStartGreeting) {
      submit(tick, "type", "#");
      submit(tick, "cancel-greeting");
      submit(tick, "type", "#");
      submit(tick, "type", chase.greetingTarget.phrase);
      greeted = true;
    } else if (chase.canStartRewardCommand) {
      const { command } = chase.rewardOffer.options[0];
      submit(tick, "type", "@z");
      submit(tick, "erase");
      submit(tick, "type", command.slice(1));
      claimed = true;
    } else {
      submit(tick, "type", chase.article.characters.slice(chase.index, chase.index + 3).join(""));
    }
  }
  assert.ok(greeted && claimed);
  assert.ok(chase.articleIndex > 0);
  assert.equal(chase.phase, "finished");
  assert.deepEqual(replayRankedRun(challenge, events), {
    distance_dm: Math.round(chase.distance * 10),
    duration_ms: Math.round(chase.elapsed * 1_000),
    accuracy: chase.accuracy,
    typing_rate: chase.rate,
  });
});

test("ranked replay rejects malformed, nonchronological and post-capture events", () => {
  const { chase } = createRankedRun(challenge);
  const first = [0, "type", chase.expectedCharacter];
  const score = replayRankedRun(challenge, [first]);
  assert.ok(score.distance_dm > 0);
  for (const events of [
    [[1, "type", chase.expectedCharacter]],
    [first, [10, "type", "x"], [3, "type", "y"]],
    [first, [1, "type", "\n"]],
    [first, [1, "pause"]],
    [first, [1, "erase", "extra"]],
    [first, [MAX_RANKED_TICKS - 1, "type", "x"]],
  ]) assert.equal(replayRankedRun(challenge, events), null);
});
