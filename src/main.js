import { createArticleView } from "./article-view.js";
import { createArticleDeck } from "./articles.js";
import { DIFFICULTIES } from "./difficulty.js";
import { createStreet } from "./street.js";
import { Chase } from "./chase.js";
import { createSound } from "./sound.js";
import { connectTypingInput } from "./typing-input.js";
import { isGreetingKey } from "./pedestrians.js";
import { createPedestrianView } from "./pedestrian-view.js";
import { createRewardGuide, createRewardView } from "./reward-view.js";

const get = (id) => document.getElementById(id);
const app = get("app");
const view = get("view");
const typing = get("typing");
const input = get("typing-input");
const hint = get("hint");
const overlay = get("overlay");
const result = get("result");
const replay = get("replay");
const resultDistance = get("result-distance");
const typingStatus = get("typing-status");
const accuracyUnit = get("accuracy-unit");
const metrics = Object.fromEntries(["distance", "gap", "speed", "police-speed", "rate", "accuracy"].map((id) => [id, get(id)]));
const controls = Object.fromEntries(["en", "zh", "reset", "pause", "shuffle", "mute"].map((id) => [id, get(id)]));
const autoRun = import.meta.env.DEV ? document.createElement("button") : null;

function text(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];
const canType = () => !input.disabled && !input.readOnly;
const prompts = {
  ready: "打对第一个字符起跑，空格和标点也要输入。遇到路人时，按 # 喊他们让路。",
  running: "",
  paused: "继续后可接着输入。",
  finished: "",
};
const errorMessage = "输错了，请重试高亮的字符。";

export async function main(difficulty, pickDifficulty) {
  const street = await createStreet(view);
  const showArticle = createArticleView(get("article-window"), get("article-track"), get("active-character"), get("article-source"));
  const showRewards = createRewardView(get("bend-rewards"), get("reward-feedback"), get("reward-announcement"));
  const showPedestrian = createPedestrianView(get("pedestrian-prompt"), get("pedestrian-feedback"),
    get("pedestrian-instruction"), get("pedestrian-announcement"), input);
  const guideButton = get("reward-guide-button");
  const guide = get("reward-guide");
  const openGuide = createRewardGuide(guideButton, guide);
  const difficultyButton = get("difficulty-toggle");
  const difficultyDialog = get("difficulty-dialog");
  const sound = createSound();
  const clearInput = connectTypingInput(input, (value, target) => submit(value, false, target),
    sound.unlock, () => chase.greetingTarget);
  const url = new URL(window.location.href);
  const seedQuery = url.searchParams.get("seed") ?? "";
  let seed = /^[0-9a-f]{1,8}$/i.test(seedQuery) ? Number.parseInt(seedQuery, 16) : randomSeed();
  let language = url.searchParams.get("lang") === "zh" ? "zh" : "en";
  let articleStorage;
  try {
    articleStorage = window.localStorage;
  } catch {
    // The article deck can run without persistent storage.
  }
  const articleDecks = {};
  let chase;
  let simulatedAt = performance.now();
  let drawnAt = simulatedAt;
  let dirty = true;
  let errorTimer;
  let muted = false;
  let heardReward;
  let heardPedestrian;
  let resumeAfterGuide = false;

  function focusInput() {
    if (canType()) input.focus({ preventScroll: true });
  }

  function clearError() {
    clearTimeout(errorTimer);
    typing.dataset.error = "false";
    text(typingStatus, "");
    text(hint, prompts[chase.phase]);
  }

  function showPhase() {
    const { phase, autoRunning } = chase;
    const paused = phase === "paused";
    const finished = phase === "finished";
    const readOnly = paused || finished || autoRunning;
    if (autoRun && autoRun.getAttribute("aria-pressed") !== String(autoRunning)) {
      autoRun.setAttribute("aria-pressed", String(autoRunning));
    }
    if (input.readOnly !== readOnly) {
      input.readOnly = readOnly;
      input.tabIndex = readOnly ? -1 : 0;
      clearInput();
    }
    if (app.dataset.state === phase) return;
    app.dataset.state = phase;
    controls.pause.disabled = phase !== "running" && !paused;
    text(controls.pause, paused ? "继续" : "暂停");
    overlay.hidden = result.hidden = !paused && !finished;
    replay.hidden = resultDistance.hidden = !finished;
    clearError();
    if (paused) text(get("result-status"), "已暂停");
    if (finished) {
      text(resultDistance, `本局跑了 ${chase.distance.toFixed(1)} 米`);
      text(get("result-status"), "被抓了");
      if (!document.hidden) replay.focus({ preventScroll: true });
    }
  }

  function show() {
    showPhase();
    const { gap } = chase;
    text(metrics.distance, chase.distance.toFixed(1));
    text(metrics.gap, gap > 0 && gap < .1 ? "<0.1" : gap.toFixed(1));
    text(metrics.speed, chase.runningSpeed.toFixed(1));
    text(metrics["police-speed"], chase.policeSpeed.toFixed(1));
    text(metrics.rate, String(chase.rate ?? "—"));
    text(metrics.accuracy, String(chase.accuracy ?? "—"));
    accuracyUnit.hidden = chase.accuracy === null;
    showArticle(chase);
    if (showPedestrian(chase)) clearError();
    showRewards(chase);
    if (heardReward !== chase.rewardNotice) {
      heardReward = chase.rewardNotice;
      if (heardReward) sound.play("reward");
    }
    if (heardPedestrian !== chase.pedestrianNotice) {
      heardPedestrian = chase.pedestrianNotice;
      if (heardPedestrian) sound.play(heardPedestrian.outcome === "collision" ? "collision" : "reward");
    }
  }

  function restart() {
    const key = `${language}.${difficulty}`;
    const deck = articleDecks[key] ??= createArticleDeck(language, articleStorage, difficulty);
    chase = new Chase(language, seed, deck, difficulty);
    app.dataset.difficulty = difficulty;
    text(get("difficulty-current"), DIFFICULTIES[difficulty].label);
    street.reset(seed, chase.route);
    simulatedAt = performance.now();
    dirty = true;
    clearInput();
    clearError();
    const code = seed.toString(16).padStart(8, "0");
    text(get("seed"), code);
    url.searchParams.set("seed", code);
    if (language === "zh") url.searchParams.set("lang", "zh");
    else url.searchParams.delete("lang");
    if (url.href !== location.href) history.replaceState(null, "", url);
    input.lang = language === "zh" ? "zh-CN" : "en";
    text(get("rate-unit"), language === "zh" ? "字/分" : "词/分");
    controls.en.setAttribute("aria-pressed", String(language === "en"));
    controls.zh.setAttribute("aria-pressed", String(language === "zh"));
    show();
    if (!document.hidden) focusInput();
  }

  function advance(now) {
    const delta = (now - simulatedAt) / 1000;
    simulatedAt = now;
    if (chase.phase !== "running" || delta <= 0) return;
    chase.step(delta);
    dirty = true;
    if (chase.phase === "finished") sound.play("caught");
  }

  function pause() {
    advance(performance.now());
    if (chase.phase === "running") chase.phase = "paused";
    else if (chase.phase === "paused") chase.phase = "running";
    dirty = true;
    show();
    if (document.hidden) return;
    if (chase.phase === "paused") controls.pause.focus({ preventScroll: true });
    else focusInput();
  }

  function capturesCommand(key) {
    return (isGreetingKey(key) && chase.canStartGreeting)
      || !!chase.rewardCommand || (key === "@" && chase.canStartRewardCommand);
  }

  function submit(value, commandKey = false, target = chase.greetingTarget) {
    advance(performance.now());
    if (commandKey && !capturesCommand(value)) {
      show();
      return;
    }
    const { correct, wrong } = chase.submit(value, target);
    show();
    if (!correct && !wrong) return;
    sound.unlock();
    sound.play(wrong ? "wrong" : "correct");
    clearError();
    if (wrong) {
      typing.dataset.error = "true";
      text(hint, errorMessage);
      text(typingStatus, errorMessage);
      errorTimer = setTimeout(clearError, 700);
    }
  }

  controls.reset.addEventListener("click", restart);
  replay.addEventListener("click", restart);
  controls.pause.addEventListener("click", pause);
  if (autoRun) {
    autoRun.type = "button";
    autoRun.className = "button";
    autoRun.id = "auto-run";
    autoRun.textContent = "自动跑";
    autoRun.setAttribute("aria-pressed", "false");
    autoRun.addEventListener("click", () => {
      advance(performance.now());
      if (chase.phase === "finished") restart();
      chase.setAutoRunning(!chase.autoRunning);
      clearError();
      dirty = true;
      show();
      focusInput();
    });
    controls.mute.before(autoRun);
  }
  controls.shuffle.addEventListener("click", () => {
    let next = randomSeed();
    while (next === seed) next = randomSeed();
    seed = next;
    restart();
  });
  controls.mute.addEventListener("click", () => {
    muted = !muted;
    controls.mute.setAttribute("aria-pressed", String(muted));
    sound.mute(muted);
    focusInput();
  });
  for (const nextLanguage of ["en", "zh"]) {
    controls[nextLanguage].addEventListener("click", () => {
      if (language === nextLanguage) {
        focusInput();
        return;
      }
      language = nextLanguage;
      restart();
    });
  }
  difficultyButton.addEventListener("click", async () => {
    const wasRunning = chase.phase === "running";
    if (wasRunning) pause();
    const selected = await pickDifficulty(difficulty);
    if (selected && selected !== difficulty) {
      difficulty = selected;
      restart();
    } else if (wasRunning && chase.phase === "paused" && !document.hidden) {
      pause();
    } else {
      difficultyButton.focus({ preventScroll: true });
    }
  });
  guideButton.addEventListener("click", () => {
    resumeAfterGuide = false;
    if (chase.phase === "running") {
      pause();
      resumeAfterGuide = chase.phase === "paused";
    }
    openGuide(chase.rewardWindow);
  });
  guide.addEventListener("close", () => {
    const resume = resumeAfterGuide && chase.phase === "paused" && !document.hidden;
    resumeAfterGuide = false;
    if (resume) pause();
    else guideButton.focus({ preventScroll: true });
  });

  typing.addEventListener("click", focusInput);
  view.addEventListener("click", focusInput);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && chase.phase === "running") pause();
  });
  document.addEventListener("keydown", (event) => {
    if (guide.open || difficultyDialog.open) return;
    if (event.isComposing || input.dataset.composing === "true" || event.keyCode === 229) return;
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (canType() && chase.greetingTarget && event.key === "Escape" && !event.repeat) {
      event.preventDefault();
      advance(performance.now());
      chase.cancelGreeting();
      show();
      return;
    }
    if (canType() && chase.rewardCommand && (event.key === "Escape" || event.key === "Backspace")) {
      event.preventDefault();
      advance(performance.now());
      chase.editRewardCommand(event.key);
      show();
      return;
    }
    if (event.key === "Escape" && !event.repeat && ["running", "paused"].includes(chase.phase)) {
      event.preventDefault();
      pause();
      return;
    }
    if (!canType() || Array.from(event.key).length !== 1) return;
    if (event.key === " " && event.target.closest?.("button")) return;
    if (event.repeat) {
      event.preventDefault();
      return;
    }
    sound.unlock();
    if (capturesCommand(event.key)) {
      event.preventDefault();
      submit(event.key, true);
      focusInput();
      return;
    }
    if (event.target === input) return;
    focusInput();
    if (language === "en") {
      event.preventDefault();
      submit(event.key);
    }
  });

  for (const control of Object.values(controls)) control.disabled = false;
  guideButton.disabled = false;
  difficultyButton.disabled = false;
  input.disabled = false;
  get("loading").hidden = true;
  restart();

  new ResizeObserver(() => { dirty = true; }).observe(view);
  function frame() {
    const now = performance.now();
    advance(now);
    if (dirty) {
      const { warning, pedestrianInSight } = street.draw(chase, Math.min(.10, (now - drawnAt) / 1000));
      if (pedestrianInSight) chase.revealPedestrian();
      if (app.dataset.policeWarning !== warning) app.dataset.policeWarning = warning;
      drawnAt = now;
      dirty = false;
      show();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
