import { DEFAULT_DIFFICULTY } from "./difficulty.js";
import "./style.css";

const cover = document.getElementById("cover");
const coverImage = document.getElementById("cover-image");
const app = document.getElementById("app");
const start = document.getElementById("start-game");
const startOptions = document.getElementById("start-options");
const startLogin = document.getElementById("start-login");
const startDirect = document.getElementById("start-direct");
const dialog = document.getElementById("difficulty-dialog");
const difficultyForm = dialog.querySelector("form");
const choices = difficultyForm.elements.namedItem("difficulty");
const confirm = document.getElementById("difficulty-confirm");
const cancel = document.getElementById("difficulty-cancel");

const showCoverBrand = () => cover.classList.add("cover-ready");
coverImage.decode().then(showCoverBrand, showCoverBrand);

cancel.addEventListener("click", () => dialog.close());

function pickDifficulty(current) {
  choices.value = current;
  confirm.disabled = true;
  difficultyForm.onchange = () => { confirm.disabled = choices.value === current; };
  dialog.returnValue = "";
  const selected = new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue === confirm.value ? choices.value : null);
    }, { once: true });
  });
  dialog.showModal();
  dialog.querySelector("input:checked").focus();
  return selected;
}

async function enterGame(difficulty, online, challenge = null) {
  if (cover.hidden) return;
  cover.hidden = true;
  app.hidden = false;
  app.focus({ preventScroll: true });

  try {
    const { main } = await import("./main.js");
    await main(difficulty, pickDifficulty, online, challenge);
  } catch (reason) {
    app.dataset.state = "error";
    document.getElementById("loading").hidden = true;
    const error = document.getElementById("error");
    error.hidden = false;
    error.textContent = "街区加载失败。请使用支持 WebGL 2 的电脑浏览器刷新重试。";
    console.error(reason);
  }
}

const onlineReady = import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
  ? import("./online.js").then(({ createOnlineView }) => {
    const online = createOnlineView();
    online.setRankedStarter((challenge) => enterGame(challenge.difficulty, online, challenge));
    return online;
  }).catch((error) => { console.error("Online services could not start", error); return null; })
  : Promise.resolve(null);

start.addEventListener("click", () => {
  start.hidden = true;
  startOptions.hidden = false;
  startDirect.focus({ preventScroll: true });
});

startLogin.addEventListener("click", async () => {
  const online = await onlineReady;
  if (cover.hidden) return;
  if (online) online.openAccount(() => enterGame(DEFAULT_DIFFICULTY, online));
  else {
    document.getElementById("online-unavailable").hidden = false;
    document.getElementById("account-dialog").showModal();
  }
});

startDirect.addEventListener("click", async () => enterGame(DEFAULT_DIFFICULTY, await onlineReady));

start.disabled = false;
