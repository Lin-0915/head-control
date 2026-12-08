import { showView } from "./views.js";
import { artwork, setCover } from "./artwork.js";

export function setupNetease({ play, enqueue, onAccountIdChange, onSignedOut }) {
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
  const searchKind = form.elements.kind;
  const importForm = byId("playlist-import");
  const importStatus = byId("playlist-import-status");
  const playlistStatus = byId("playlist-status");
  const playlistColumns = byId("playlist-columns");
  const playlistCover = byId("playlist-cover");
  const playlistByline = byId("playlist-byline");
  const playlistTracks = byId("playlist-tracks");
  const subscribe = byId("playlist-subscribe");
  const moreTracks = byId("more-playlist-tracks");
  const morePlaylists = byId("more-playlists");
  const playPlaylist = byId("playlist-play");
  let account = null;
  let uid = null;
  let accountPlaylists = [];
  let imported = [];
  let libraryOffset = null;
  let libraryRequest = 0;
  let playlistRequest = 0;
  let importRequest = 0;
  let opened = null;
  let returnView = "playlists";
  let loginRequest = 0;
  let searchRequest = 0;
  let pollTimer;
  let afterLogin;

  function updateAccount(name, userId = null) {
    account = name;
    useAccountId(userId);
    accountName.textContent = name || "登录网易云";
    byId("netease-dialog-title").textContent = name ? "网易云账号" : "登录网易云音乐";
    logout.hidden = !name;
    refresh.hidden = Boolean(name);
  }

  function signedOut() {
    updateAccount(null);
    searchRequest += 1;
    libraryRequest += 1;
    playlistRequest += 1;
    importRequest += 1;
    accountPlaylists = [];
    libraryOffset = null;
    opened = null;
    importForm.reset();
    importStatus.textContent = "";
    byId("playlists-status").textContent = "登录网易云后可加载账号歌单。";
    renderLibrary();
    showPlaylistLoading("登录网易云后可查看歌单。");
    results.replaceChildren();
    resultStatus.textContent = "登录网易云后即可搜索和播放在线歌曲。";
    onSignedOut();
  }

  function useAccountId(userId) {
    userId ??= null;
    if (uid === userId) return;
    uid = userId;
    onAccountIdChange(uid);
    imported = [];
    if (!uid) return;
    try {
      const saved = JSON.parse(localStorage.getItem(`nod-radio.imports.${uid}`));
      if (Array.isArray(saved)) imported = saved.filter((entry) => /^\d{1,20}$/.test(entry?.id) && typeof entry?.title === "string");
    } catch { /* Keep the library usable without local storage. */ }
  }

  function requireAccount(retry) {
    if (account) return true;
    afterLogin = retry;
    openAccount();
    return false;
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
      updateAccount(response.account, response.uid);
      const resume = afterLogin;
      afterLogin = null;
      dialog.close();
      resume?.();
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

  function resultRow(list, index, inPlaylist = false) {
    const track = list[index];
    const row = document.createElement("li");
    row.className = inPlaylist ? "track-row playlist-track" : "track-row online-row";
    const song = document.createElement("div");
    song.className = "online-song";
    const description = document.createElement("span");
    description.className = "online-description";
    const title = document.createElement("strong");
    title.textContent = track.title;
    const artist = document.createElement("small");
    artist.textContent = track.style;
    description.append(title, artist);
    song.append(artwork("online", track.cover, track.id), description);
    const album = document.createElement("span");
    album.className = "track-genre";
    album.textContent = track.album;
    if (inPlaylist) {
      album.classList.add("playlist-album");
      const number = document.createElement("span");
      number.className = "track-number";
      number.textContent = String(index + 1).padStart(2, "0");
      row.append(number);
    }
    row.append(song, album);
    if (inPlaylist) {
      const duration = document.createElement("span");
      duration.className = "playlist-duration";
      const seconds = Math.floor(track.duration / 1000);
      duration.textContent = track.duration ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "—";
      row.append(duration);
    }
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
    row.append(playButton, add);
    return row;
  }

  function playlistRow(playlist, source, removable = false) {
    const row = document.createElement("li");
    row.className = "playlist-item";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "track-pick";
    const description = document.createElement("span");
    description.className = "online-description";
    const title = document.createElement("strong");
    title.textContent = playlist.title;
    const info = document.createElement("small");
    info.textContent = [playlist.creator, Number.isSafeInteger(playlist.count) ? `${playlist.count} 首` : ""].filter(Boolean).join(" · ");
    description.append(title, info);
    button.append(artwork("online", playlist.cover, playlist.id), description);
    button.setAttribute("aria-label", `打开歌单《${playlist.title}》`);
    button.addEventListener("click", () => void openPlaylist(playlist, source));
    row.append(button);
    if (removable) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "icon-button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `移除导入歌单《${playlist.title}》`);
      remove.addEventListener("click", () => {
        imported = imported.filter((entry) => entry.id !== playlist.id);
        importStatus.textContent = saveImports() ? "已移除导入的歌单。" : "已从当前窗口移除，保存失败。";
        renderLibrary();
      });
      row.append(remove);
    }
    return row;
  }

  function saveImports() {
    try {
      if (!uid) return false;
      localStorage.setItem(`nod-radio.imports.${uid}`, JSON.stringify(imported));
      return true;
    } catch {
      return false;
    }
  }

  function renderLibrary() {
    byId("created-playlists").replaceChildren(...accountPlaylists.filter((entry) => entry.owned).map((entry) => playlistRow(entry, "playlists")));
    byId("subscribed-playlists").replaceChildren(...accountPlaylists.filter((entry) => !entry.owned).map((entry) => playlistRow(entry, "playlists")));
    byId("imported-playlists").replaceChildren(...imported.map((entry) => playlistRow(entry, "playlists", true)));
    morePlaylists.hidden = libraryOffset === null;
    byId("playlist-groups").hidden = !account;
  }

  async function loadMyPlaylists(offset = 0) {
    if (!requireAccount(() => void loadMyPlaylists())) return;
    const request = ++libraryRequest;
    const status = byId("playlists-status");
    status.textContent = "正在加载账号歌单…";
    morePlaylists.disabled = true;
    renderLibrary();
    const result = await service.myPlaylists(offset).catch(() => ({ error: "unavailable" }));
    if (request !== libraryRequest) return;
    morePlaylists.disabled = false;
    if (result.error === "login-required") {
      signedOut();
      requireAccount(() => void loadMyPlaylists());
      return;
    }
    if (result.error) {
      status.textContent = "暂时无法加载账号歌单，可重新打开「我的歌单」重试。";
      return;
    }
    useAccountId(result.uid);
    const combined = new Map((offset ? accountPlaylists : []).map((entry) => [entry.id, entry]));
    for (const entry of result.playlists) combined.set(entry.id, entry);
    accountPlaylists = [...combined.values()];
    libraryOffset = result.nextOffset;
    renderLibrary();
    status.textContent = accountPlaylists.length ? `已加载 ${accountPlaylists.length} 个账号歌单` : "这个账号暂无创建或收藏的歌单。";
  }

  function renderPlaylistHeader(playlist) {
    byId("playlist-title").textContent = playlist?.title ?? "歌单详情";
    playlistByline.textContent = [
      playlist?.creator,
      Number.isSafeInteger(playlist?.count) ? `${playlist.count} 首` : "",
    ].filter(Boolean).join(" · ");
    setCover(playlistCover, playlist?.cover, playlist?.id);
  }

  function showPlaylistLoading(message, playlist) {
    renderPlaylistHeader(playlist);
    playlistStatus.textContent = message;
    playlistTracks.replaceChildren();
    playlistColumns.hidden = true;
    moreTracks.hidden = true;
    playPlaylist.hidden = true;
    subscribe.hidden = true;
  }

  function renderPlaylist(message) {
    const { playlist, tracks, nextOffset } = opened;
    renderPlaylistHeader(playlist);
    playlistStatus.textContent = message ?? (tracks.length ? `已加载 ${tracks.length} 首` : (nextOffset === null ? "这个歌单没有可显示的歌曲。" : "这批歌曲不可用，可继续加载。"));
    playlistColumns.hidden = !tracks.length;
    playlistTracks.replaceChildren(...tracks.map((_, index) => resultRow(tracks, index, true)));
    moreTracks.hidden = nextOffset === null;
    moreTracks.disabled = Boolean(opened.loadingMore);
    playPlaylist.hidden = !tracks.length;
    playPlaylist.textContent = nextOffset === null ? "播放歌单" : "播放已加载歌曲";
    subscribe.hidden = playlist.owned;
    subscribe.disabled = Boolean(opened.updatingSubscription);
    subscribe.textContent = playlist.subscribed ? "取消收藏" : "收藏歌单";
    subscribe.setAttribute("aria-pressed", String(playlist.subscribed));
  }

  async function openPlaylist(playlist, source) {
    if (!requireAccount(() => void openPlaylist(playlist, source))) return;
    const request = ++playlistRequest;
    opened = null;
    returnView = source;
    showView("playlist");
    showPlaylistLoading("正在读取歌单…", playlist);
    const result = await service.playlist(playlist.id, 0).catch(() => ({ error: "unavailable" }));
    if (request !== playlistRequest) return;
    if (result.error === "login-required") {
      signedOut();
      requireAccount(() => void openPlaylist(playlist, source));
    } else if (result.error) {
      playlistStatus.textContent = "暂时无法读取该歌单，请返回后重试。";
    } else {
      opened = result;
      renderPlaylist();
    }
  }

  accountButton.hidden = false;
  form.hidden = false;
  byId("open-playlists").hidden = false;
  void service.status().then(({ account: name, uid: userId }) => updateAccount(name, userId)).catch(() => {});
  accountButton.addEventListener("click", openAccount);
  refresh.addEventListener("click", () => void beginLogin());
  dialog.addEventListener("close", () => { stopPoll(); afterLogin = null; });
  logout.addEventListener("click", async () => {
    try {
      await service.logout();
      signedOut();
      dialog.close();
    } catch {
      loginStatus.textContent = "无法退出登录，请重试。";
    }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireAccount(() => form.requestSubmit())) return;
    const keywords = new FormData(form).get("keywords");
    const kind = searchKind.value;
    const request = ++searchRequest;
    showView("search");
    results.replaceChildren();
    byId("search-columns").hidden = kind === "playlist";
    resultStatus.textContent = "正在搜索…";
    const response = await service.search(keywords, kind).catch(() => ({ error: "unavailable" }));
    if (request !== searchRequest) return;
    if (response.error === "login-required") {
      signedOut();
      requireAccount(() => form.requestSubmit());
    } else if (response.error) {
      resultStatus.textContent = "搜索未成功，请检查网络或输入后重试。";
    } else if (kind === "playlist") {
      results.replaceChildren(...response.playlists.map((playlist) => playlistRow(playlist, "search")));
      resultStatus.textContent = response.playlists.length ? `找到 ${response.playlists.length} 个歌单` : "没有找到匹配的歌单。";
    } else {
      const list = response.tracks;
      results.replaceChildren(...list.map((_, index) => resultRow(list, index)));
      resultStatus.textContent = list.length ? `${list.length} 首歌曲` : "没有找到匹配的歌曲。";
    }
  });
  searchKind.addEventListener("change", () => {
    form.elements.keywords.placeholder = searchKind.value === "playlist" ? "搜索网易云歌单" : "搜索网易云歌曲";
  });
  byId("open-playlists").addEventListener("click", () => void loadMyPlaylists());
  byId("mobile-open-playlists").hidden = false;
  byId("mobile-open-playlists").addEventListener("click", () => void loadMyPlaylists());
  morePlaylists.addEventListener("click", () => void loadMyPlaylists(libraryOffset));
  byId("playlist-back").addEventListener("click", () => {
    playlistRequest += 1;
    showView(returnView);
    if (returnView === "playlists" && account) renderLibrary();
  });
  playPlaylist.addEventListener("click", () => { if (opened?.tracks.length) void play(opened.tracks, 0); });
  moreTracks.addEventListener("click", async () => {
    const current = opened;
    if (!current || current.nextOffset === null || current.loadingMore) return;
    current.loadingMore = true;
    moreTracks.disabled = true;
    const result = await service.playlist(current.playlist.id, current.nextOffset).catch(() => ({ error: "unavailable" }));
    current.loadingMore = false;
    if (opened !== current) return;
    if (result.error === "login-required") return signedOut();
    if (result.error) {
      moreTracks.disabled = false;
      playlistStatus.textContent = "下一批歌曲加载失败，可重试。";
      return;
    }
    current.tracks.push(...result.tracks);
    current.nextOffset = result.nextOffset;
    renderPlaylist();
  });
  subscribe.addEventListener("click", async () => {
    const current = opened;
    if (!current || current.playlist.owned || current.updatingSubscription) return;
    const currentUser = uid;
    current.updatingSubscription = true;
    subscribe.disabled = true;
    const result = await service.subscribePlaylist(current.playlist.id, !current.playlist.subscribed).catch(() => ({ error: "unavailable" }));
    current.updatingSubscription = false;
    if (currentUser !== uid || !account) return;
    if (result.error === "login-required") return signedOut();
    if (result.error) {
      if (opened === current) {
        subscribe.disabled = false;
        playlistStatus.textContent = "收藏操作失败，请稍后重试。";
      }
      return;
    }
    current.playlist.subscribed = result.subscribed;
    accountPlaylists = accountPlaylists.filter((entry) => entry.id !== current.playlist.id);
    if (result.subscribed) accountPlaylists.push(current.playlist);
    if (opened === current) renderPlaylist(result.subscribed ? "已收藏到网易云账号。" : "已取消网易云歌单收藏。");
    renderLibrary();
  });
  importForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireAccount(() => importForm.requestSubmit())) return;
    const request = ++importRequest;
    const value = new FormData(importForm).get("link");
    importStatus.textContent = "正在导入…";
    const result = await service.importPlaylist(value).catch(() => ({ error: "unavailable" }));
    if (request !== importRequest) return;
    if (result.error === "login-required") {
      signedOut();
      requireAccount(() => importForm.requestSubmit());
      return;
    }
    if (result.error) {
      importStatus.textContent = result.error === "invalid" ? "请输入有效的网易云歌单链接或 ID。" : "暂时无法导入此歌单，请确认歌单可访问。";
      return;
    }
    useAccountId(result.uid);
    if (!imported.some((entry) => entry.id === result.playlist.id)) imported.push(result.playlist);
    const message = saveImports() ? "歌单已导入。" : "歌单已打开，本机未能保存导入记录。";
    renderLibrary();
    importForm.reset();
    importStatus.textContent = message;
    if (!byId("playlists-view").hidden) {
      playlistRequest += 1;
      returnView = "playlists";
      opened = result;
      showView("playlist");
      renderPlaylist(message);
    }
  });
  return { signedOut };
}
