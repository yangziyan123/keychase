export const THIEF_START = -19;
const POLICE_SLOWDOWN = .2;
const STUMBLE_SLOWDOWN = .48;

function firstTime(upper, reached) {
  let lower = 0;
  for (let iteration = 0; iteration < 30; iteration++) {
    const middle = (lower + upper) / 2;
    if (reached(middle)) upper = middle;
    else lower = middle;
  }
  return upper;
}

export class Pursuit {
  phase = "ready";
  thief = THIEF_START;
  police;
  speed = 0;
  elapsed = 0;
  sinceHit = 0;
  holdUntil = 0;
  policeSlowUntil = 0;
  #stumbleUntil = 0;

  constructor(speeds, startLead = 16) {
    this.speeds = speeds;
    this.police = this.thief - startLead;
  }

  get distance() { return this.thief - THIEF_START; }
  get gap() { return this.thief - this.police; }
  get runningSpeed() {
    return this.elapsed < this.#stumbleUntil ? this.speed * (1 - STUMBLE_SLOWDOWN) : this.speed;
  }
  get policeSpeed() {
    if (this.phase === "ready" || this.phase === "finished") return 0;
    const { policeStartSpeed, policeAcceleration } = this.speeds;
    const speed = policeStartSpeed + policeAcceleration * this.elapsed;
    return this.elapsed < this.policeSlowUntil ? speed * (1 - POLICE_SLOWDOWN) : speed;
  }

  accelerate(multiplier = 1) {
    const { baseSpeed, maxSpeed, boost } = this.speeds;
    this.phase = "running";
    this.sinceHit = 0;
    this.speed = Math.min(maxSpeed, Math.max(baseSpeed, this.speed) + boost * multiplier);
  }

  holdSpeed(seconds) {
    this.holdUntil = Math.max(this.holdUntil, this.elapsed + seconds);
  }

  stumble() {
    this.speed = Math.max(this.speeds.baseSpeed, this.speed * .66);
    this.#stumbleUntil = this.elapsed + 1.2;
  }

  step(seconds, stopAt = Infinity) {
    if (this.phase !== "running" || seconds <= 0) return;
    const untilRecovery = this.#stumbleUntil - this.elapsed;
    if (untilRecovery > 0 && untilRecovery < seconds) {
      this.move(untilRecovery, stopAt);
      seconds -= untilRecovery;
    }
    if (this.phase === "running" && this.thief < stopAt) this.move(seconds, stopAt);
  }

  move(seconds, stopAt = Infinity) {
    const { baseSpeed, brakeDelay, deceleration, policeStartSpeed, policeAcceleration } = this.speeds;
    const holdLeft = Math.max(0, brakeDelay - this.sinceHit, this.holdUntil - this.elapsed);
    const excess = this.speed - baseSpeed;
    const timeToFloor = deceleration > 0 ? excess / deceleration : Infinity;
    const speedFactor = this.elapsed < this.#stumbleUntil ? 1 - STUMBLE_SLOWDOWN : 1;
    const thiefTravel = (time) => {
      const held = Math.min(time, holdLeft);
      const braking = Math.min(time - held, timeToFloor);
      return speedFactor * (baseSpeed * time + excess * (held + braking) - .5 * deceleration * braking ** 2);
    };
    const policeBaseSpeed = policeStartSpeed + policeAcceleration * this.elapsed;
    const policeTravelAtFullSpeed = (time) => policeBaseSpeed * time + .5 * policeAcceleration * time ** 2;
    const slowLeft = Math.max(0, this.policeSlowUntil - this.elapsed);
    const policeTravel = (time) => policeTravelAtFullSpeed(time)
      - POLICE_SLOWDOWN * policeTravelAtFullSpeed(Math.min(time, slowLeft));
    const gap = this.gap;
    const captured = (time) => policeTravel(time) - thiefTravel(time) >= gap;
    const distanceToStop = stopAt - this.thief;
    const reachedStop = thiefTravel(seconds) >= distanceToStop;
    let duration = reachedStop ? firstTime(seconds, (time) => thiefTravel(time) >= distanceToStop) : seconds;
    const caught = captured(duration);
    if (caught) duration = firstTime(duration, captured);

    this.elapsed += duration;
    this.sinceHit += duration;
    this.thief = reachedStop && !caught ? stopAt : this.thief + thiefTravel(duration);
    this.police += policeTravel(duration);
    this.speed = Math.max(baseSpeed, this.speed - deceleration * Math.max(0, duration - holdLeft));
    if (!caught) return;

    this.police = this.thief;
    this.phase = "finished";
    this.speed = 0;
  }
}
