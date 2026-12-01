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
import { createRankedRun, isRankedInput, MAX_RANKED_EVENTS, MAX_RANKED_TICKS, RANKED_TICK_MS } from "./ranked.js";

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
const rankedResult = get("ranked-result");
const retryScore = get("retry-score");
const typingStatus = get("typing-status");
const accuracyUnit = get("accuracy-unit");
const metrics = Object.fromEntries(["distance", "gap", "speed", "police-speed", "rate", "accuracy"].map((id) => [id, get(id)]));
const controls = Object.fromEntries(["en", "zh", "reset", "mute"].map((id) => [id, get(id)]));

function text(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];
const canType = () => !input.disabled && !input.readOnly;
const prompts = {
  ready: "打对第一个字符起跑，空格和标点也要输入。遇到路人时，按 # 喊他们让路。",
  running: "",
  ...(import.meta.env.DEV ? { paused: "继续后可接着输入。" } : {}),
  finished: "",
};
const errorMessage = "输错了，请重试高亮的字符。";

export async function main(difficulty, pickDifficulty, online = null, initialChallenge = null) {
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
  let language = initialChallenge?.language ?? (url.searchParams.get("lang") === "zh" ? "zh" : "en");
  let articleStorage;
  try {
    articleStorage = window.localStorage;
  } catch {
    // The article deck can run without persistent storage.
  }
  const articleDecks = {};
  let chase;
  let ranked;
  let simulatedAt = performance.now();
  let drawnAt = simulatedAt;
  let dirty = true;
  let errorTimer;
  let muted = false;
  let heardReward;
  let heardPedestrian;
  let pauseButton;
  let shuffleButton;
  let autoRun;
  let resumeAfterGuide = false;
  let resumeAfterOnline = false;

  function focusInput() {
    if (canType()) input.focus({ preventScroll: true });
  }

  function clearError() {
    clearTimeout(errorTimer);
    typing.dataset.error = "false";
    text(typingStatus, "");
    text(hint, ranked && chase.phase === "ready" ? "排位挑战 · 打对第一个字符起跑。挑战计时连续进行。" : prompts[chase.phase]);
  }

  function showPhase() {
    const { phase } = chase;
    const paused = import.meta.env.DEV && phase === "paused";
    const finished = phase === "finished";
    const readOnly = paused || finished || (import.meta.env.DEV && chase.autoRunning);
    if (import.meta.env.DEV && autoRun.getAttribute("aria-pressed") !== String(chase.autoRunning)) {
      autoRun.setAttribute("aria-pressed", String(chase.autoRunning));
    }
    if (input.readOnly !== readOnly) {
      input.readOnly = readOnly;
      input.tabIndex = readOnly ? -1 : 0;
      clearInput();
    }
    if (app.dataset.state === phase) return;
    app.dataset.state = phase;
    if (import.meta.env.DEV) {
      pauseButton.disabled = !!ranked || (phase !== "running" && !paused);
      text(pauseButton, paused ? "继续" : "暂停");
      if (paused) text(get("result-status"), "已暂停");
    }
    const rankedRunning = !!ranked && phase === "running";
    controls.en.disabled = controls.zh.disabled = difficultyButton.disabled = !!ranked;
    if (online) online.gameBoard.disabled = online.gameAccount.disabled = rankedRunning;
    overlay.hidden = result.hidden = !paused && !finished;
    replay.hidden = resultDistance.hidden = !finished;
    clearError();
    if (finished) {
      text(resultDistance, `本局跑了 ${chase.distance.toFixed(1)} 米`);
      text(get("result-status"), "被抓了");
      if (!document.hidden) replay.focus({ preventScroll: true });
      if (ranked) void submitRankedResult();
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

  function restart(challenge = null) {
    const activeSeed = challenge?.seed ?? seed;
    if (challenge) {
      ranked = { id: challenge.run_id, engine: createRankedRun(challenge), events: [], startedAt: null };
      chase = ranked.engine.chase;
    } else {
      ranked = null;
      const key = `${language}.${difficulty}`;
      const deck = articleDecks[key] ??= createArticleDeck(language, articleStorage, difficulty);
      chase = new Chase(language, activeSeed, deck, difficulty);
    }
    if (import.meta.env.DEV) {
      shuffleButton.disabled = autoRun.disabled = Boolean(ranked);
      resumeAfterOnline = false;
    }
    text(controls.reset, ranked ? "退出挑战" : "重开");
    text(replay, ranked ? "再挑战一局" : "再跑一局");
    rankedResult.hidden = retryScore.hidden = true;
    text(rankedResult, "");
    app.dataset.state = "";
    app.dataset.difficulty = difficulty;
    text(get("difficulty-current"), DIFFICULTIES[difficulty].label);
    street.reset(activeSeed, chase.route);
    simulatedAt = performance.now();
    dirty = true;
    clearInput();
    clearError();
    const code = activeSeed.toString(16).padStart(8, "0");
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
    if (ranked) ranked.engine.advance(rankedTick(now));
    else chase.step(delta);
    dirty = true;
    if (chase.phase === "finished") sound.play("caught");
  }

  function rankedTick(now) {
    return ranked.startedAt === null ? 0 : Math.min(MAX_RANKED_TICKS, Math.floor((now - ranked.startedAt) / RANKED_TICK_MS));
  }

  function rankedInput(now, action, value) {
    const tick = rankedTick(now);
    if (ranked.events.length < MAX_RANKED_EVENTS && tick < MAX_RANKED_TICKS) {
      ranked.events.push(value === undefined ? [tick, action] : [tick, action, value]);
    } else {
      ranked.overflow = true;
    }
    const result = ranked.engine.apply(action, value);
    if (ranked.startedAt === null && chase.phase === "running") ranked.startedAt = now;
    return result;
  }

  async function submitRankedResult() {
    const run = ranked;
    if (!run || run.submitting || run.saved || chase.phase !== "finished") return;
    rankedResult.hidden = false;
    retryScore.hidden = true;
    if (run.overflow) {
      text(rankedResult, "本局输入记录超过上限。");
      return;
    }
    run.submitting = true;
    text(rankedResult, "正在校验成绩…");
    try {
      const score = await online.finish(run.id, run.events);
      run.saved = true;
      if (ranked !== run) return;
      text(resultDistance, `本局跑了 ${(score.distance_dm / 10).toFixed(1)} 米`);
      text(rankedResult, "成绩已提交。");
    } catch (error) {
      if (ranked !== run) return;
      text(rankedResult, online.errorMessage(error, "暂时无法提交成绩。"));
      retryScore.hidden = Boolean(error?.status && error.status >= 400 && error.status < 500
        && error.status !== 401 && error.status !== 429);
    } finally {
      run.submitting = false;
    }
  }

  function pause() {
    if (!import.meta.env.DEV || ranked) return;
    advance(performance.now());
    if (chase.phase === "running") chase.phase = "paused";
    else if (chase.phase === "paused") chase.phase = "running";
    dirty = true;
    show();
    if (document.hidden) return;
    if (chase.phase === "paused") pauseButton.focus({ preventScroll: true });
    else focusInput();
  }

  function capturesCommand(key) {
    return (isGreetingKey(key) && chase.canStartGreeting)
      || !!chase.rewardCommand || (key === "@" && chase.canStartRewardCommand);
  }

  function submit(value, commandKey = false, target = chase.greetingTarget) {
    const now = performance.now();
    advance(now);
    if (commandKey && !capturesCommand(value)) {
      show();
      return;
    }
    if (ranked && (chase.phase === "finished" || target !== chase.greetingTarget || !isRankedInput(value))) {
      show();
      return;
    }
    const { correct, wrong } = ranked ? rankedInput(now, "type", value) : chase.submit(value, target);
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

  controls.reset.addEventListener("click", () => restart());
  replay.addEventListener("click", () => {
    if (ranked) online.openBoard({ language, difficulty });
    else restart();
  });
  retryScore.addEventListener("click", submitRankedResult);
  if (online) {
    online.setRankedStarter((challenge) => {
      ({ language, difficulty } = challenge);
      restart(challenge);
    });
    function pauseForOnline() {
      resumeAfterOnline = !ranked && chase.phase === "running";
      if (resumeAfterOnline) pause();
    }
    online.gameBoard.addEventListener("click", () => {
      if (import.meta.env.DEV) pauseForOnline();
      online.openBoard({ language, difficulty });
    });
    online.gameAccount.addEventListener("click", () => {
      if (import.meta.env.DEV) pauseForOnline();
      online.openAccount();
    });
    const restoreAfterOnlineCloses = () => {
      if (online.isOpen()) return;
      const resume = import.meta.env.DEV && resumeAfterOnline && chase.phase === "paused";
      if (import.meta.env.DEV) resumeAfterOnline = false;
      if (document.hidden) return;
      if (resume) pause();
      else if (chase.phase === "running") focusInput();
    };
    online.boardDialog.addEventListener("close", restoreAfterOnlineCloses);
    online.accountDialog.addEventListener("close", restoreAfterOnlineCloses);
  }
  if (import.meta.env.DEV) {
    const createDevButton = (id, label) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button";
      button.id = id;
      button.textContent = label;
      return button;
    };

    pauseButton = createDevButton("pause", "暂停");
    pauseButton.addEventListener("click", pause);
    controls.reset.after(pauseButton);

    shuffleButton = createDevButton("shuffle", "换地图");
    shuffleButton.addEventListener("click", () => {
      let next = randomSeed();
      while (next === seed) next = randomSeed();
      seed = next;
      restart();
    });
    get("seed").closest(".map-controls").append(shuffleButton);

    autoRun = createDevButton("auto-run", "自动跑");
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
    const pauseForDifficulty = import.meta.env.DEV && chase.phase === "running";
    if (pauseForDifficulty) pause();
    const selected = await pickDifficulty(difficulty);
    if (selected && selected !== difficulty) {
      difficulty = selected;
      restart();
    } else if (pauseForDifficulty && chase.phase === "paused" && !document.hidden) {
      pause();
    } else if (chase.phase === "running" && !document.hidden) {
      focusInput();
    } else {
      difficultyButton.focus({ preventScroll: true });
    }
  });
  guideButton.addEventListener("click", () => {
    if (import.meta.env.DEV) {
      resumeAfterGuide = false;
      if (chase.phase === "running") {
        pause();
        resumeAfterGuide = chase.phase === "paused";
      }
    }
    openGuide(chase.rewardWindow);
  });
  guide.addEventListener("close", () => {
    if (import.meta.env.DEV) {
      const resume = resumeAfterGuide && chase.phase === "paused" && !document.hidden;
      resumeAfterGuide = false;
      if (resume) {
        pause();
        return;
      }
    }
    if (chase.phase === "running" && !document.hidden) focusInput();
    else guideButton.focus({ preventScroll: true });
  });

  typing.addEventListener("click", focusInput);
  view.addEventListener("click", focusInput);
  if (import.meta.env.DEV) {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && chase.phase === "running") pause();
    });
  }
  document.addEventListener("keydown", (event) => {
    if (guide.open || difficultyDialog.open || online?.isOpen()) return;
    if (event.isComposing || input.dataset.composing === "true" || event.keyCode === 229) return;
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (canType() && chase.greetingTarget && event.key === "Escape" && !event.repeat) {
      event.preventDefault();
      const now = performance.now();
      advance(now);
      if (ranked && chase.phase !== "finished") rankedInput(now, "cancel-greeting");
      else chase.cancelGreeting();
      show();
      return;
    }
    if (canType() && chase.rewardCommand && (event.key === "Escape" || event.key === "Backspace")) {
      event.preventDefault();
      const now = performance.now();
      advance(now);
      if (ranked && chase.phase !== "finished") rankedInput(now, event.key === "Backspace" ? "erase" : "cancel-reward");
      else chase.editRewardCommand(event.key);
      show();
      return;
    }
    if (import.meta.env.DEV && event.key === "Escape" && !event.repeat && (chase.phase === "running" || chase.phase === "paused")) {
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
  restart(initialChallenge);

  new ResizeObserver(() => { dirty = true; }).observe(view);
  function frame() {
    const now = performance.now();
    advance(now);
    if (dirty) {
      const { warning, pedestrianInSight } = street.draw(chase, Math.min(.10, (now - drawnAt) / 1000));
      if (!ranked && pedestrianInSight) chase.revealPedestrian();
      if (app.dataset.policeWarning !== warning) app.dataset.policeWarning = warning;
      drawnAt = now;
      dirty = false;
      show();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
