import { createClient } from "@supabase/supabase-js";
import { RANKED_RULES_VERSION } from "./ranked.js";

const messages = {
  sign_in_required: "请重新登录后再试。",
  nickname_required: "请先保存上榜昵称。",
  invalid_nickname: "昵称须为 2 到 24 个可见字符。",
  rules_changed: "排位规则已更新，请刷新游戏。",
  too_many_runs: "开局太频繁，请稍后再试。",
  run_not_found: "当前账号无法提交这局成绩。",
  run_expired: "本局提交时间已过，请再开一局。",
  invalid_replay: "服务器未能复现本局成绩。",
  payload_too_large: "本局记录超过可提交大小。",
  over_email_send_rate_limit: "发码太频繁，请稍后再试。",
  over_request_rate_limit: "操作太频繁，请稍后再试。",
  otp_expired: "验证码错误或已过期，可重新发送。",
  email_address_not_authorized: "这个邮箱暂时无法收到游戏的验证码。",
  email_address_invalid: "请输入有效的邮箱地址。",
};

export function onlineError(error, fallback = "连接失败，请稍后再试。") {
  return messages[error?.code] ?? fallback;
}

export function createOnlineView() {
  const url = import.meta.env.VITE_SUPABASE_URL.replace(/\/$/, "");
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const emailEnabled = import.meta.env.VITE_EMAIL_LOGIN_ENABLED === "true";
  const supabase = createClient(url, key, { auth: { detectSessionInUrl: false } });
  const get = (id) => document.getElementById(id);
  const boardDialog = get("online-dialog");
  const accountDialog = get("account-dialog");
  const coverBoard = get("cover-online");
  const gameBoard = get("game-online");
  const startLogin = get("start-login");
  const gameAccount = get("game-account");
  const language = get("online-language");
  const difficulty = get("online-difficulty");
  const board = get("online-board");
  const boardStatus = get("online-board-status");
  const boardContainer = get("online-scores");
  const personal = get("online-personal");
  const accountStatus = get("online-account-status");
  const emailForm = get("online-email-form");
  const codeForm = get("online-code-form");
  const profileForm = get("online-profile-form");
  const startButton = get("online-start");
  const startStatus = get("online-start-status");
  const signOut = get("online-sign-out");
  let startRanked;
  let playerId = null;
  let afterSignIn;
  let signedInEmail = "";
  let nickname = null;
  let email = "";
  let busy = false;
  let profileLoaded = false;
  let profileRequest = 0;
  let boardRequest = 0;
  let resendAt = 0;
  let resendTimer;

  async function api(path, body) {
    const { data } = await supabase.auth.getSession();
    const headers = { apikey: key };
    if (data.session) headers.authorization = `Bearer ${data.session.access_token}`;
    if (body) headers["content-type"] = "application/json";
    const response = await fetch(`${url}/functions/v1/keychase/${path}`, {
      method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error("Keychase API request failed"), { code: result.error, status: response.status });
    return result;
  }

  function updateAccount() {
    const signedIn = Boolean(playerId);
    startLogin.textContent = gameAccount.textContent = signedIn ? "账号" : "登录";
    get("account-title").textContent = signedIn ? "我的账号" : "邮箱登录";
    const currentEmail = get("online-current-email");
    currentEmail.textContent = signedInEmail;
    currentEmail.hidden = !signedInEmail;
    get("online-unavailable").hidden = emailEnabled || signedIn;
    emailForm.hidden = !emailEnabled || signedIn || Boolean(email);
    codeForm.hidden = !emailEnabled || signedIn || !email;
    profileForm.hidden = !signedIn || !profileLoaded;
    signOut.hidden = !signedIn;
    startButton.hidden = !startRanked || (!emailEnabled && !signedIn);
    startButton.textContent = !signedIn ? "登录后挑战" : profileLoaded && !nickname ? "设置昵称后挑战" : "开始排位挑战";
    startButton.disabled = busy;
    for (const control of accountDialog.querySelectorAll(".online-body button")) control.disabled = busy;
    get("online-resend").disabled = busy || Date.now() < resendAt;
  }

  async function refreshProfile() {
    if (!playerId || profileLoaded) return;
    const request = ++profileRequest;
    try {
      const data = await api("profile");
      if (request !== profileRequest) return;
      nickname = data.nickname;
      get("online-nickname").value = nickname ?? "";
      profileLoaded = true;
      if (!nickname) accountStatus.textContent = "保存昵称后即可参加排位。";
      updateAccount();
    } catch (error) {
      if (request === profileRequest) accountStatus.textContent = onlineError(error, "暂时无法读取账号，请重新打开账号窗口。");
    }
  }

  async function refreshBoard() {
    const request = ++boardRequest;
    const query = new URLSearchParams({ scope: "all", language: language.value, difficulty: difficulty.value });
    board.replaceChildren();
    boardContainer.hidden = personal.hidden = true;
    boardStatus.hidden = false;
    boardStatus.textContent = "正在读取成绩…";
    try {
      const { entries, mine } = await api(`leaderboard?${query}`);
      if (request !== boardRequest) return;
      const rows = document.createDocumentFragment();
      for (const entry of entries) {
        const row = document.createElement("tr");
        for (const value of [entry.rank, entry.nickname, `${(entry.distance_dm / 10).toFixed(1)} 米`, `${entry.accuracy}%`]) {
          row.appendChild(document.createElement("td")).textContent = value;
        }
        rows.appendChild(row);
      }
      board.appendChild(rows);
      boardContainer.hidden = entries.length === 0;
      boardStatus.hidden = entries.length > 0;
      boardStatus.textContent = entries.length ? "" : "暂无上榜成绩";
      if (mine) {
        personal.textContent = `总榜第 ${mine.rank} 名 · 个人最佳 ${(mine.distance_dm / 10).toFixed(1)} 米`;
        personal.hidden = false;
      }
    } catch (error) {
      if (request === boardRequest) boardStatus.textContent = onlineError(error, "暂时无法读取排行，请重新打开排行榜。");
    }
  }

  function openBoard(division = {}) {
    if (boardDialog.open) return;
    if (division.language === "zh" || division.language === "en") language.value = division.language;
    if (division.difficulty) difficulty.value = division.difficulty;
    startStatus.textContent = "";
    boardDialog.showModal();
    updateAccount();
    void refreshBoard();
    void refreshProfile();
  }

  function openAccount(continuation = null) {
    if (accountDialog.open) return;
    afterSignIn = continuation;
    updateAccount();
    accountDialog.showModal();
    if (!playerId && emailEnabled) get(email ? "online-code" : "online-email").focus();
    void refreshProfile();
  }

  async function runAction(action, fallback, status = accountStatus) {
    if (busy) return;
    busy = true;
    status.textContent = "";
    updateAccount();
    try {
      await action();
    } catch (error) {
      status.textContent = onlineError(error, fallback);
    } finally {
      busy = false;
      updateAccount();
    }
  }

  async function sendCode(address) {
    const { error } = await supabase.auth.signInWithOtp({ email: address, options: { shouldCreateUser: true } });
    if (error) throw error;
    email = address;
    resendAt = Date.now() + 60_000;
    clearTimeout(resendTimer);
    resendTimer = setTimeout(updateAccount, 60_000);
    get("online-code-email").textContent = `验证码已发送至 ${email}。`;
    codeForm.reset();
    updateAccount();
    get("online-code").focus();
  }

  supabase.auth.onAuthStateChange((_event, session) => {
    const nextId = session?.user.id ?? null;
    if (nextId === playerId) return;
    playerId = nextId;
    signedInEmail = session?.user.email ?? "";
    profileRequest++;
    boardRequest++;
    nickname = null;
    profileLoaded = false;
    email = "";
    codeForm.reset();
    setTimeout(() => {
      updateAccount();
      if (accountDialog.open || boardDialog.open) void refreshProfile();
      if (boardDialog.open) void refreshBoard();
    }, 0);
  });

  coverBoard.hidden = gameBoard.hidden = gameAccount.hidden = false;
  coverBoard.addEventListener("click", () => openBoard({ language: new URLSearchParams(location.search).get("lang") }));
  accountDialog.addEventListener("close", () => {
    if (!accountDialog.open) afterSignIn = null;
  });
  for (const filter of [language, difficulty]) filter.addEventListener("change", refreshBoard);

  emailForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void runAction(() => sendCode(get("online-email").value.trim()), "发送验证码失败，请稍后再试。");
  });
  get("online-resend").addEventListener("click", () => {
    void runAction(() => sendCode(email), "重发失败，请稍后再试。");
  });
  get("online-change-email").addEventListener("click", () => {
    email = "";
    accountStatus.textContent = "";
    updateAccount();
    get("online-email").focus();
  });
  codeForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void runAction(async () => {
      const continuation = afterSignIn;
      const { error } = await supabase.auth.verifyOtp({
        email, token: get("online-code").value.trim(), type: "email",
      });
      if (error) throw error;
      accountStatus.textContent = "已登录。";
      if (continuation && accountDialog.open && afterSignIn === continuation) {
        accountDialog.close();
        await continuation();
      }
    }, "验证码错误或已过期。");
  });
  profileForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void runAction(async () => {
      const data = await api("profile", { nickname: get("online-nickname").value });
      nickname = data.nickname;
      get("online-nickname").value = nickname;
      accountStatus.textContent = "昵称已保存。";
      if (boardDialog.open) void refreshBoard();
    }, "暂时无法保存昵称。");
  });
  signOut.addEventListener("click", () => {
    void runAction(async () => {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
      emailForm.reset();
      accountStatus.textContent = "已退出登录。";
    }, "暂时无法退出登录。");
  });
  startButton.addEventListener("click", () => {
    void runAction(async () => {
      if (playerId && !profileLoaded) await refreshProfile();
      if (!playerId || !nickname) {
        openAccount();
        return;
      }
      const challenge = await api("runs", {
        language: language.value, difficulty: difficulty.value, rules_version: RANKED_RULES_VERSION,
      });
      boardDialog.close();
      await startRanked(challenge);
    }, "暂时无法开始挑战。", startStatus);
  });
  updateAccount();

  return {
    boardDialog, accountDialog, gameBoard, gameAccount, openBoard, openAccount, errorMessage: onlineError,
    isOpen: () => boardDialog.open || accountDialog.open,
    setRankedStarter(start) { startRanked = start; updateAccount(); },
    finish: (runId, events) => api("finish", { run_id: runId, events }),
  };
}
