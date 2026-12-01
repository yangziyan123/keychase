import { DEFAULT_DIFFICULTY } from "./difficulty.js";
import "./style.css";

const cover = document.getElementById("cover");
const coverImage = document.getElementById("cover-image");
const app = document.getElementById("app");
const start = document.getElementById("start-game");
const dialog = document.getElementById("difficulty-dialog");
const difficultyForm = dialog.querySelector("form");
const choices = difficultyForm.elements.namedItem("difficulty");
const note = document.getElementById("difficulty-note");
const confirm = document.getElementById("difficulty-confirm");
const cancel = document.getElementById("difficulty-cancel");

const showCoverBrand = () => cover.classList.add("cover-ready");
coverImage.decode().then(showCoverBrand, showCoverBrand);

cancel.addEventListener("click", () => dialog.close());

function pickDifficulty(current = null) {
  choices.value = current ?? DEFAULT_DIFFICULTY;
  note.textContent = current ? "切换难度会在同一张地图上重开本局。" : "难度会影响打字文案和追击速度。";
  confirm.textContent = current ? "切换并重开" : "进入游戏";
  confirm.disabled = current !== null;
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

start.addEventListener("click", async () => {
  const difficulty = await pickDifficulty();
  if (!difficulty) return;
  start.disabled = true;
  cover.hidden = true;
  app.hidden = false;
  app.focus({ preventScroll: true });

  try {
    const { main } = await import("./main.js");
    await main(difficulty, pickDifficulty);
  } catch (reason) {
    app.dataset.state = "error";
    document.getElementById("loading").hidden = true;
    const error = document.getElementById("error");
    error.hidden = false;
    error.textContent = "街区加载失败。请使用支持 WebGL 2 的电脑浏览器刷新重试。";
    console.error(reason);
  }
});

start.disabled = false;
