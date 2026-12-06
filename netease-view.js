import { showView } from "./views.js";

export function setupNetease({ play, enqueue, onSignedOut }) {
  const service = window.netease;
  if (!service) return null;
  const byId = (id) => document.getElementById(id);
  const accountButton = byId("netease-account");
  const accountName = byId("netease-account-name");
  const form = byId("netease-search");
  const dialog = byId("netease-dialog");
  const qr = byId("netease-qr");
  const loginStatus = byId("netease-login-status");
  const refresh = byId("netease-refresh");
  const logout = byId("netease-logout");
  const resultStatus = byId("search-status");
  const results = byId("search-results");
  let account = null;
  let loginRequest = 0;
  let searchRequest = 0;
  let pollTimer;
  let pendingSearch = false;

  function updateAccount(name) {
    account = name;
    accountName.textContent = name || "登录网易云";
    byId("netease-dialog-title").textContent = name ? "网易云账号" : "登录网易云音乐";
    logout.hidden = !name;
    refresh.hidden = Boolean(name);
  }

  function signedOut() {
    updateAccount(null);
    searchRequest += 1;
    results.replaceChildren();
    resultStatus.textContent = "登录网易云后即可搜索和播放在线歌曲。";
    onSignedOut();
  }

  function stopPoll() {
    loginRequest += 1;
    clearTimeout(pollTimer);
    void service.cancel();
  }

  async function pollLogin(request) {
    const response = await service.poll().catch(() => ({ error: true }));
    if (request !== loginRequest || !dialog.open) return;
    if (response.state === "signed-in") {
      updateAccount(response.account);
      const searchAfterLogin = pendingSearch;
      pendingSearch = false;
      dialog.close();
      if (searchAfterLogin) form.requestSubmit();
    } else if (response.state === "waiting" || response.state === "confirm") {
      loginStatus.textContent = response.state === "confirm" ? "请在手机上确认登录。" : "请用网易云音乐 App 扫码。";
      pollTimer = setTimeout(() => void pollLogin(request), 2500);
    } else {
      qr.hidden = true;
      const message = response.state === "expired" ? "二维码已过期，请刷新。" : "暂时无法确认登录，请刷新后重试。";
      loginStatus.textContent = message;
    }
  }

  async function beginLogin() {
    stopPoll();
    const request = loginRequest;
    qr.hidden = true;
    refresh.disabled = true;
    loginStatus.textContent = "正在获取二维码…";
    const response = await service.begin().catch(() => ({ error: true }));
    if (request !== loginRequest || !dialog.open) return;
    refresh.disabled = false;
    if (!response.image) {
      loginStatus.textContent = "二维码暂不可用，请检查网络后重试。";
      return;
    }
    qr.src = response.image;
    qr.hidden = false;
    loginStatus.textContent = "请用网易云音乐 App 扫码。";
    pollTimer = setTimeout(() => void pollLogin(request), 2500);
  }

  function openAccount() {
    if (dialog.open) return;
    dialog.showModal();
    qr.hidden = true;
    if (account) loginStatus.textContent = `已登录 ${account}`;
    else void beginLogin();
  }

  function resultRow(list, index) {
    const track = list[index];
    const row = document.createElement("li");
    row.className = "track-row online-row";
    const description = document.createElement("div");
    description.className = "online-description";
    const title = document.createElement("strong");
    title.textContent = track.title;
    const artist = document.createElement("small");
    artist.textContent = track.style;
    description.append(title, artist);
    const album = document.createElement("span");
    album.className = "track-genre";
    album.textContent = track.album;
    const playButton = document.createElement("button");
    playButton.type = "button";
    playButton.className = "secondary";
    playButton.textContent = "播放";
    playButton.setAttribute("aria-label", `播放《${track.title}》`);
    playButton.addEventListener("click", () => void play(list, index));
    const add = document.createElement("button");
    add.type = "button";
    add.className = "icon-button";
    add.textContent = "＋";
    add.setAttribute("aria-label", `加入待播《${track.title}》`);
    add.addEventListener("click", () => enqueue(list, index));
    row.append(description, album, playButton, add);
    return row;
  }

  accountButton.hidden = false;
  form.hidden = false;
  void service.status().then(({ account: name }) => updateAccount(name)).catch(() => {});
  accountButton.addEventListener("click", openAccount);
  refresh.addEventListener("click", () => void beginLogin());
  dialog.addEventListener("close", stopPoll);
  logout.addEventListener("click", async () => {
    await service.logout().catch(() => {});
    signedOut();
    dialog.close();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!account) {
      pendingSearch = true;
      openAccount();
      return;
    }
    const keywords = new FormData(form).get("keywords");
    const request = ++searchRequest;
    showView("search");
    results.replaceChildren();
    resultStatus.textContent = "正在搜索…";
    const response = await service.search(keywords).catch(() => ({ error: "unavailable" }));
    if (request !== searchRequest) return;
    if (response.error === "login-required") {
      signedOut();
      pendingSearch = true;
      openAccount();
    } else if (response.error) {
      resultStatus.textContent = "搜索未成功，请检查网络或输入后重试。";
    } else {
      const list = response.tracks;
      results.replaceChildren(...list.map((_, index) => resultRow(list, index)));
      resultStatus.textContent = list.length ? `${list.length} 首歌曲` : "没有找到匹配的歌曲。";
    }
  });
  return { signedOut };
}
