import assert from "node:assert/strict";
import { test } from "node:test";
import { Chase } from "../src/chase.js";

const article = { characters: Array(256).fill("x") };
const deck = { draw: () => article, peek: () => article };

function approach(language = "en") {
  const chase = new Chase(language, 0x14629a, deck, "easy");
  chase.submit("x");
  for (let i = 0; i < 100 && !chase.greetingOffer; i++) {
    chase.step(.1);
    if (chase.pedestrian.at - chase.thief <= 20) chase.revealPedestrian();
    if (!chase.greetingOffer) chase.submit("x");
  }
  assert.ok(chase.greetingOffer);
  return chase;
}

test("the map seed determines encounters on straight road segments", () => {
  const first = (seed, language = "en") => new Chase(language, seed, deck).pedestrian;
  const positions = new Set();
  const models = new Set();
  for (let seed = 0; seed < 32; seed++) {
    const chase = new Chase("en", seed, deck);
    const encounter = chase.pedestrian;
    assert.deepEqual(encounter, first(seed));
    assert.equal(encounter.at, first(seed, "zh").at);
    assert.equal(chase.route.pieceAt(encounter.at).turn, 0);
    positions.add(encounter.at);
    models.add(encounter.model);
  }
  assert.ok(positions.size > 24);
  assert.equal(models.size, 8);
});

test("an encounter stays inactive until sighting and never penalizes an unseen pedestrian", () => {
  const chase = new Chase("zh", 0x14629a, deck);
  chase.submit("x");
  chase.speed = chase.speeds.maxSpeed;
  chase.holdSpeed(10);
  const encounter = chase.pedestrian;
  chase.step((encounter.at - chase.thief) / chase.runningSpeed - .25);
  assert.equal(chase.greetingOffer, null);
  assert.equal(chase.canStartGreeting, false);
  chase.revealPedestrian();
  assert.equal(chase.greetingOffer, null);
  chase.step(.28);
  assert.notEqual(chase.pedestrian, encounter);
  assert.equal(chase.pedestrianNotice, null);
  assert.equal(chase.runningSpeed, chase.speeds.maxSpeed);
});

test("an exact greeting clears the road and preserves the article cursor", () => {
  const chase = approach();
  const greeting = chase.greetingOffer;
  assert.equal(chase.greetingTarget, null);
  assert.equal(chase.submit("x").correct, 1);
  assert.equal(chase.submit(greeting.phrase).wrong, greeting.phrase.length);
  assert.equal(greeting.index, 0);
  assert.equal(chase.canStartRewardCommand, true);
  chase.submit("@");
  assert.equal(chase.rewardCommand, "@");
  const attempts = chase.attempts;
  assert.deepEqual(chase.submit("#"), { correct: 0, wrong: 0 });
  assert.equal(chase.attempts, attempts);
  assert.equal(chase.rewardCommand, "");
  assert.equal(chase.greetingTarget, greeting);
  const cursor = chase.index;
  assert.deepEqual(chase.submit("!"), { correct: 0, wrong: 1 });
  assert.equal(greeting.index, 0);
  assert.equal(chase.canStartRewardCommand, false);
  assert.deepEqual(chase.submit(greeting.phrase.toUpperCase()), { correct: greeting.phrase.length, wrong: 0 });
  assert.equal(chase.index, cursor);
  assert.equal(chase.greetingTarget, null);
  assert.equal(chase.pedestrianNotice.outcome, "avoided");

  chase.holdSpeed(10);
  chase.step((greeting.at - chase.thief) / chase.runningSpeed + .01);
  assert.equal(chase.recentPedestrian.greeted, true);
  assert.equal(chase.runningSpeed, chase.speeds.maxSpeed);
  assert.notEqual(chase.pedestrian.model, greeting.model);
  assert.equal(chase.submit("x").correct, 1);
  assert.equal(chase.index, cursor + 1);
});

test("an incomplete greeting records a single impact and slows physical movement", () => {
  const chase = approach();
  chase.submit("#");
  const greeting = chase.greetingTarget;
  chase.submit(greeting.phrase[0]);
  chase.holdSpeed(10);
  const before = chase.runningSpeed;
  const untilImpact = (greeting.at - chase.thief) / before;
  chase.step(untilImpact - .01);
  assert.equal(chase.pedestrianNotice, null);
  chase.step(.02);
  const notice = chase.pedestrianNotice;
  assert.equal(notice.outcome, "collision");
  assert.equal(chase.recentPedestrian.at, greeting.at);
  assert.ok(Math.abs(chase.runningSpeed - before * .66 * .52) < 1e-9);
  const position = chase.thief;
  chase.step(.25);
  assert.ok(Math.abs(chase.thief - position - chase.runningSpeed * .25) < 1e-9);
  chase.step(.99);
  assert.equal(chase.pedestrianNotice, notice);
  assert.equal(chase.runningSpeed, before * .66);
});

test("Chinese composition keeps its original target across encounter changes", () => {
  const chase = approach("zh");
  chase.submit("＃");
  const greeting = chase.greetingTarget;
  const before = chase.index;
  assert.equal(chase.submit("x", null).correct, 1);
  assert.equal(greeting.index, 0);
  assert.deepEqual(chase.submit(greeting.phrase + "x", greeting), { correct: greeting.phrase.length, wrong: 0 });
  assert.equal(chase.index, before + 1);
  assert.deepEqual(chase.submit(greeting.phrase, greeting), { correct: 0, wrong: 0 });
});

test("skipping or cancelling a greeting keeps the article active and still causes a collision", () => {
  const chase = approach();
  const greeting = chase.greetingOffer;
  chase.submit("#" + greeting.phrase[0]);
  assert.equal(greeting.index, 1);
  chase.cancelGreeting();
  assert.equal(greeting.index, 0);
  assert.equal(chase.greetingTarget, null);
  assert.equal(chase.submit("x").correct, 1);

  chase.holdSpeed(10);
  chase.step((greeting.at - chase.thief) / chase.runningSpeed + .01);
  assert.equal(chase.pedestrianNotice.outcome, "collision");
  assert.equal(chase.greetingOffer, null);
});
