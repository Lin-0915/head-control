import { HeadControl } from "./head.js";
import { PlaylistPlayer, tracks } from "./player.js";
import { VoiceControl } from "./voice.js";
import { setQueueOpen, showView } from "./views.js";
import { setupNetease } from "./netease-view.js";
import { setupSmartVoice } from "./smart-voice-view.js";
import { artwork, setCover } from "./artwork.js";

const byId = (id) => document.getElementById(id);
const audio = byId("audio");
const player = new PlaylistPlayer(audio, (id) => window.netease.resolve(id));
const playButton = byId("play");
const playerFeedback = byId("player-feedback");
const trackList = byId("track-list");
const progress = byId("progress");
const volume = byId("volume");
const playMode = byId("play-mode");
const favoriteButton = byId("favorite");
const favoriteList = byId("favorite-list");
const queueList = byId("queue-list");
const cameraVideo = byId("camera-video");
const cameraToggle = byId("camera-toggle");
const cameraStatus = byId("camera-status");
const cameraHint = byId("camera-hint");
const lastGesture = byId("last-gesture");
const cameraPlaceholder = byId("camera-placeholder");
const cameraGuide = byId("camera-guide");
const calibrateButton = byId("calibrate");
const deltaReadout = byId("gesture-delta");
const yawReadout = byId("gesture-yaw");
const skipReadout = byId("skip-count");

let playerOperation = 0;
let recognizedSkips = 0;
let audioStarted = false;
let controlPhase = "idle";
let mode = "head";
const modeNames = { head: "头势", hand: "手势", voice: "语音" };

const cameraCopy = {
  idle: ["未开启", "摄像头画面在本机识别。"],
  requesting: ["请求权限", "请允许使用摄像头。"],
  loading: ["加载模型", "摄像头已开启，正在加载识别模型。"],
  "video-stalled": ["画面未更新", "摄像头暂时没有新画面。若持续出现，请关闭摄像头再重新开启。"],
  neutral: ["校准 · 1/2", "按照平常的坐姿，把脸放在中央并保持约 1 秒。"],
  direction: ["校准 · 2/2", "缓慢低一点头，再回到原位。这一次只用来校准。"],
  "calibration-no-face": ["等待人脸", "请把脸放回画面中央，再继续校准。"],
  centering: ["等待回正", "让头回到刚才校准的位置。"],
  ready: ["识别中", "左右摇一次头切下一首，轻点一下头切上一首。"],
  "nod-return": ["点头", "回到原位，切上一首。"],
  "shake-across": ["已检测到一侧", "轻轻转到另一侧，就会切下一首。"],
  "hand-ready": ["识别中", "拇指向上切下一首，向下切上一首。保持约半秒。"],
  "hand-hold": ["保持手势", "保持拇指姿势，直到听到歌曲切换。"],
  "hand-release": ["手势已确认", "先放下手，再做下一次手势。"],
  cooldown: ["稍等片刻", "识别将自动恢复。"],
  "no-face": ["未检测到人脸", "请让摄像头看见你的脸，再回到校准位置。"],
  uncalibrated: ["需要校准", "点击「重新校准」后开始。"],
  error: ["识别不可用", "可以继续用按钮切歌。"],
};

const idleCopy = {
  head: "摇头切下一首，点头切上一首。开启摄像头后先校准。",
  hand: "拇指向上切下一首，拇指向下切上一首。",
  voice: "麦克风音频在本机识别。说完口令后停顿一下。",
};

const voiceCopy = {
  idle: ["未开启", idleCopy.voice],
  requesting: ["请求权限", "请允许使用麦克风。"],
  loading: ["加载模型", "首次加载本地中文模型可能需要十几秒。"],
  listening: ["正在聆听", "说出一条口令，然后停顿一下。"],
  error: ["语音不可用", "可以继续用按钮切歌。"],
};

function showPlayerFeedback(message, error = false) {
  playerFeedback.textContent = message;
  playerFeedback.dataset.error = String(error);
}

function formatTime(seconds) {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function renderProgress() {
  byId("elapsed").textContent = formatTime(audio.currentTime);
  byId("duration").textContent = formatTime(audio.duration);
  const canSeek = Number.isFinite(audio.duration) && audio.duration > 0;
  progress.disabled = !canSeek;
  progress.max = canSeek ? audio.duration : 1;
  progress.value = audio.currentTime;
  progress.style.setProperty("--fill", `${canSeek ? 100 * audio.currentTime / audio.duration : 0}%`);
  const playLabel = audio.paused ? "播放" : "暂停";
  playButton.dataset.playing = String(!audio.paused);
  playButton.setAttribute("aria-label", playLabel);
  playButton.title = playLabel;
}

function renderSettings() {
  playMode.value = player.playMode;
  byId("queue-mode").textContent = player.playMode === "repeat-one" ? "单曲循环" : "列表循环";
  volume.value = Math.round(audio.volume * 100);
  volume.style.setProperty("--fill", `${volume.value}%`);
  byId("volume-level").textContent = `${volume.value}%`;
}

function renderTrack() {
  const online = player.list !== tracks;
  for (const id of ["cover", "dock-cover"]) {
    const cover = byId(id);
    cover.dataset.track = online ? "online" : String(player.index);
    setCover(cover, player.track.cover, player.track.id);
  }
  byId("track-name").textContent = player.track.title;
  const description = player.trial ? `${player.track.style} · 试听` : player.track.style;
  byId("track-style").textContent = description;
  byId("playing-title").textContent = player.track.title;
  byId("playing-style").textContent = description;
  byId("track-index").textContent = `${online ? "网易云 · " : ""}${String(player.index + 1).padStart(2, "0")} / ${String(player.list.length).padStart(2, "0")}`;
  for (const button of document.querySelectorAll("[data-track-index]")) {
    button.setAttribute("aria-current", String(!online && player.index === Number(button.dataset.trackIndex)));
  }
  for (const button of favoriteList.querySelectorAll("[data-online-track-id]")) {
    button.setAttribute("aria-current", String(online && player.track.id === button.dataset.onlineTrackId));
  }
  renderFavoriteButton();
  renderProgress();
}

function renderFavoriteButton() {
  const favorite = player.isFavorite;
  favoriteButton.disabled = !player.track.path && !player.onlineFavoritesKey;
  const label = favorite ? "取消收藏当前歌曲" : "收藏当前歌曲";
  favoriteButton.setAttribute("aria-pressed", String(favorite));
  favoriteButton.setAttribute("aria-label", label);
  favoriteButton.textContent = favorite ? "♥" : "♡";
  favoriteButton.title = favoriteButton.disabled ? "请重新登录网易云后收藏歌曲" : label;
}

function trackItem(index, { list = tracks, numbered = false } = {}) {
  const track = list[index];
  const { title, style } = track;
  const online = list !== tracks;
  const item = document.createElement("li");
  item.className = "track-row";
  item.dataset.numbered = String(numbered);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "track-pick";
  if (online) button.dataset.onlineTrackId = track.id;
  else button.dataset.trackIndex = index;
  if (numbered) {
    const number = document.createElement("span");
    number.className = "track-number";
    number.textContent = String(index + 1).padStart(2, "0");
    item.append(number);
  }
  const name = document.createElement("strong");
  name.textContent = title;
  const titleBlock = document.createElement("span");
  titleBlock.className = "track-title-block";
  const subtitle = document.createElement("small");
  subtitle.className = "mobile-only track-subtitle";
  subtitle.textContent = style;
  titleBlock.append(name, subtitle);
  button.append(artwork(online ? "online" : index, track.cover, track.id), titleBlock);
  const current = online ? player.track.id === track.id : player.track.path === track.path;
  button.setAttribute("aria-current", String(current));
  button.addEventListener("click", () => {
    if (online) void playOnlineTrack(list, index);
    else void runPlayerCommand("select", "选曲", { value: index });
  });
  const genre = document.createElement("span");
  genre.className = "track-genre";
  genre.textContent = online ? `网易云 · ${style}` : style;
  const add = document.createElement("button");
  add.type = "button";
  add.className = "icon-button";
  add.textContent = "＋";
  add.title = `加入待播《${title}》`;
  add.setAttribute("aria-label", add.title);
  add.addEventListener("click", () => enqueueTrack(index, list));
  item.append(button, genre, add);
  return item;
}

function renderFavorites() {
  const items = [];
  tracks.forEach((track, index) => {
    if (player.favorites.has(track.path)) items.push(trackItem(index));
  });
  const onlineFavorites = [...player.onlineFavorites.values()];
  onlineFavorites.forEach((_, index) => items.push(trackItem(index, { list: onlineFavorites })));
  favoriteList.replaceChildren(...items);
  byId("favorite-count").textContent = items.length;
  byId("mobile-favorite-count").textContent = items.length;
  byId("favorite-empty").hidden = items.length > 0;
}

function renderQueue() {
  const items = player.queue.map((entry) => {
    const item = document.createElement("li");
    const title = entry.track.title;
    item.className = "queue-item";
    const label = document.createElement("button");
    label.type = "button";
    label.className = "track-pick";
    label.setAttribute("aria-label", `播放待播《${title}》`);
    const name = document.createElement("strong");
    name.textContent = title;
    label.append(artwork(entry.track.path ? entry.index : "online", entry.track.cover, entry.track.id), name);
    label.addEventListener("click", () => void runPlayerCommand("select-queued", "待播列表", { value: entry }));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "icon-button";
    remove.textContent = "×";
    remove.title = "移出待播";
    remove.setAttribute("aria-label", `从待播列表移除《${title}》`);
    remove.addEventListener("click", () => {
      player.execute("dequeue", entry);
      renderQueue();
      (queueList.querySelector("button") ?? byId("close-queue")).focus();
      showPlayerFeedback(`已将《${title}》移出待播列表。`);
    });
    item.append(label, remove);
    return item;
  });
  queueList.replaceChildren(...items);
  byId("queue-count").textContent = items.length;
  byId("queue-empty").hidden = items.length > 0;
  renderQueueSelection();
}

function renderQueueSelection() {
  const active = player.queue.indexOf(player.queueEntry);
  queueList.querySelectorAll(".track-pick").forEach((button, index) => {
    button.setAttribute("aria-current", String(index === active));
  });
}

function enqueueTrack(index, list = tracks) {
  const title = list[index].title;
  const queueLength = player.queue.length;
  player.execute("enqueue", { index, list });
  renderQueue();
  setQueueOpen(true);
  showPlayerFeedback(queueLength === player.queue.length ? `《${title}》已在待播列表中。` : `已将《${title}》加入待播列表。`);
}

function setFavorite(saved) {
  if (!player.track.path && !player.onlineFavoritesKey) {
    showPlayerFeedback("请重新登录网易云后收藏歌曲。", true);
    return;
  }
  const persisted = player.execute(saved ? "favorite" : "unfavorite");
  renderFavorites();
  renderFavoriteButton();
  const message = saved ? `已收藏《${player.track.title}》` : `已取消收藏《${player.track.title}》`;
  showPlayerFeedback(persisted ? `${message}。` : `${message}，但写入本机失败。`, !persisted);
}

function setVolume(value) {
  player.execute("volume", value);
  renderSettings();
}

function setPlayMode(value) {
  player.execute("play-mode", value);
  renderSettings();
}

function playLibrary(source) {
  if (player.list === tracks && player.index === 0) player.execute("seek", 0);
  void runPlayerCommand("select", source, { value: 0 });
}

function playOnlineTrack(list, index) {
  return runPlayerCommand("select-online", "网易云", { value: { list, index } });
}

async function runPlayerCommand(command, source, { value, fromRecognition = false } = {}) {
  const operation = ++playerOperation;
  const queue = player.queue;
  const queueEntry = player.queueEntry;
  try {
    const pending = player.execute(command, value);
    renderTrack();
    const completed = await pending;
    if (operation !== playerOperation || completed === false) return false;
    renderTrack();

    if (fromRecognition) {
      recognizedSkips += 1;
      skipReadout.textContent = String(recognizedSkips);
    }
    showPlayerFeedback(audio.paused ? "播放已暂停。" : `${source} · 正在播放《${player.track.title}》`);
    return true;
  } catch (error) {
    if (operation !== playerOperation) return false;
    if (error.catalogError) {
      if (error.catalogError === "login-required") neteaseView?.signedOut();
      const messages = { "login-required": "请重新登录网易云账号。", unplayable: "当前账号无法播放这首网易云歌曲。" };
      showPlayerFeedback(messages[error.catalogError] ?? "获取网易云音源失败，请稍后重试。", true);
    } else if (error.name === "NotAllowedError") {
      showPlayerFeedback("浏览器暂停了播放，请点击「播放」继续。", true);
    } else {
      showPlayerFeedback("无法播放当前音频，请检查音频文件或手动选择其他曲目。", true);
    }
    return false;
  } finally {
    if (queue !== player.queue) renderQueue();
    else if (queueEntry !== player.queueEntry) renderQueueSelection();
    if (operation === playerOperation) renderProgress();
  }
}

function updateControl({ phase, preview = false, pitch, yaw, handLabel, confidence, heard, message }) {
  const isVoice = mode === "voice";
  const isHead = mode === "head";
  const copy = isVoice ? voiceCopy : cameraCopy;
  const [label, help] = copy[phase] ?? copy.idle;
  const shownMessage = message || (phase === "idle" ? idleCopy[mode] : help);
  if (cameraStatus.textContent !== label) cameraStatus.textContent = label;
  if (cameraHint.textContent !== shownMessage) cameraHint.textContent = shownMessage;
  cameraStatus.dataset.active = String(preview || phase === "listening");
  const summary = `${modeNames[mode]} · ${label}`;
  if (byId("input-summary").textContent !== summary) {
    byId("input-summary").textContent = summary;
    byId("playing-input-status").textContent = summary;
  }
  byId("input-shortcut").dataset.active = cameraStatus.dataset.active;
  cameraHint.dataset.error = String(phase === "error");
  cameraVideo.hidden = !preview;
  cameraGuide.hidden = !preview || !isHead;
  cameraPlaceholder.hidden = preview;
  controlPhase = phase;

  const isStarting = phase === "requesting" || phase === "loading";
  const isRunning = phase !== "idle" && phase !== "error";
  const inputName = isVoice ? "麦克风" : "摄像头";
  cameraToggle.disabled = phase === "requesting";
  cameraToggle.textContent = phase === "requesting" ? "等待权限…" : `${isRunning ? "关闭" : "开启"}${inputName}`;
  calibrateButton.hidden = !isHead;
  calibrateButton.disabled = !isHead || !preview || isStarting;
  deltaReadout.textContent = isHead ? (Number.isFinite(pitch) ? pitch.toFixed(3) : "—") : (handLabel || "—");
  yawReadout.textContent = isHead ? (Number.isFinite(yaw) ? yaw.toFixed(3) : "—") :
    (Number.isFinite(confidence) ? `${Math.round(confidence * 100)}%` : "—");
  if (isVoice) {
    byId("voice-stage").dataset.active = String(phase === "listening");
    if (heard?.trim()) byId("voice-transcript").textContent = `听到：${heard}`;
    else if (phase === "idle") byId("voice-transcript").textContent = "听到的话会显示在这里";
  }
  smartVoice?.update({ visible: isVoice, ready: phase === "listening" });
}

function showRecognition(message) {
  lastGesture.textContent = message;
  byId("playing-last-gesture").textContent = message;
}

function runRecognizedCommand(action, input) {
  const next = action === "next";
  const direction = next ? "下一首" : "上一首";
  showRecognition(`最近识别：${input} → ${direction}`);
  if (!audioStarted) {
    showPlayerFeedback("请先点击「播放」，再使用识别切歌。");
    return;
  }
  void runPlayerCommand(action, `${input}切${direction}`, { fromRecognition: true });
}

function runVoiceCommand({ command, value, label }, phrase) {
  const source = `语音「${phrase}」`;
  if (command === "next" || command === "previous") {
    runRecognizedCommand(command, source);
    return;
  }

  showRecognition(`最近识别：${source} → ${label}`);
  switch (command) {
    case "smart-wake":
      void smartVoice?.start();
      break;
    case "play":
    case "pause":
      void runPlayerCommand(command, source);
      break;
    case "volume-change":
    case "volume":
      setVolume(command === "volume-change" ? audio.volume + value : value);
      showPlayerFeedback(`${source} · 音量 ${volume.value}%`);
      break;
    case "seek-relative":
      if (progress.disabled) {
        showPlayerFeedback("音频还在加载，暂时无法调整进度。");
        break;
      }
      player.execute("seek", audio.currentTime + value);
      renderProgress();
      showPlayerFeedback(`${source} · 播放位置 ${formatTime(audio.currentTime)}`);
      break;
    case "play-mode":
      setPlayMode(value);
      showPlayerFeedback(`${source} · 已切换为${label}`);
      break;
    case "favorite":
    case "unfavorite":
      setFavorite(command === "favorite");
      break;
    case "enqueue":
      enqueueTrack(player.index, player.list);
      break;
    case "queue-open":
    case "queue-close":
      setQueueOpen(command === "queue-open");
      showPlayerFeedback(label);
      break;
    case "view":
      showView(value);
      showPlayerFeedback(label);
      break;
    case "play-library":
      playLibrary(source);
      break;
    case "play-title": {
      const index = tracks.findIndex((track) => track.title === value);
      if (index !== -1) void runPlayerCommand("select", source, { value: index });
      break;
    }
  }
}

const camera = new HeadControl(cameraVideo, {
  onState: updateControl,
  onGesture: (action) => {
    const next = action === "next";
    const signal = mode === "head" ? (next ? "摇头" : "点头") : (next ? "拇指向上" : "拇指向下");
    runRecognizedCommand(action, signal);
  },
});
const voice = new VoiceControl({
  onState: updateControl,
  onCommand: runVoiceCommand,
});

const smartVoice = setupSmartVoice({
  voice,
  audio,
  play: (list, signal) => runPlayerCommand("play-selection", "智能点歌", { value: { list, signal } }),
  onResult: showRecognition,
});

function selectMode(nextMode) {
  if (nextMode === mode) return;
  if (mode === "voice") voice.stop();
  else camera.stop();
  mode = nextMode;
  const usingVoice = mode === "voice";
  byId("camera-stage").hidden = usingVoice;
  byId("voice-stage").hidden = !usingVoice;
  byId("voice-help").hidden = !usingVoice;
  byId("camera-placeholder-copy").textContent = mode === "head" ? "把脸放在画面中央" : "把手放在画面中央";
  byId("motion-value-a").hidden = usingVoice;
  byId("motion-value-b").hidden = usingVoice;
  byId("measurements").dataset.mode = mode;
  byId("motion-label-a").textContent = mode === "head" ? "点头偏差" : "手势";
  byId("motion-label-b").textContent = mode === "head" ? "摇头偏差" : "识别置信度";
  showRecognition("最近识别：—");
  updateControl({ phase: "idle" });
}

tracks.forEach((_, index) => trackList.append(trackItem(index, { numbered: true })));
byId("library-count").textContent = `${tracks.length} 首歌曲`;
byId("mobile-library-count").textContent = `${tracks.length} 首原创音轨`;

for (const event of ["loadedmetadata", "durationchange", "timeupdate", "play", "pause", "emptied"]) {
  audio.addEventListener(event, renderProgress);
}
audio.addEventListener("playing", () => { audioStarted = true; });
audio.addEventListener("ended", () => void runPlayerCommand("ended", "自动播放"));
audio.addEventListener("volumechange", renderSettings);

playButton.addEventListener("click", () => void runPlayerCommand("toggle", "手动播放"));
byId("play-library").addEventListener("click", () => playLibrary("播放全部"));
byId("previous").addEventListener("click", () => void runPlayerCommand("previous", "手动切上一首"));
byId("next").addEventListener("click", () => void runPlayerCommand("next", "手动切下一首"));
progress.addEventListener("input", () => {
  player.execute("seek", progress.valueAsNumber);
  renderProgress();
});
volume.addEventListener("input", () => setVolume(volume.valueAsNumber / 100));
playMode.addEventListener("change", () => setPlayMode(playMode.value));
favoriteButton.addEventListener("click", () => {
  setFavorite(!player.isFavorite);
});
cameraToggle.addEventListener("click", () => {
  if (controlPhase === "idle" || controlPhase === "error") {
    if (mode === "voice") void voice.start();
    else void camera.start(mode);
  } else if (mode === "voice") {
    voice.stop();
    updateControl({ phase: "idle" });
  } else {
    camera.stop();
  }
});
for (const option of document.querySelectorAll('input[name="control-mode"]')) {
  option.addEventListener("change", () => {
    if (option.checked) selectMode(option.value);
  });
}
calibrateButton.addEventListener("click", () => camera.recalibrate());
function stopInputs() {
  if (mode === "voice") {
    smartVoice?.cancel();
    voice.stop();
    updateControl({ phase: "idle" });
  } else {
    camera.stop();
  }
}

window.addEventListener("pagehide", stopInputs);
if (document.documentElement.hasAttribute("data-mobile")) {
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopInputs(); });
  window.addEventListener("nodradio-app-stopped", stopInputs);
}

renderTrack();
renderSettings();
renderFavorites();
renderQueue();
updateControl({ phase: "idle" });

const neteaseView = setupNetease({
  play: playOnlineTrack,
  enqueue: (list, index) => enqueueTrack(index, list),
  onAccountIdChange: (uid) => {
    player.setOnlineAccount(uid);
    renderFavorites();
    renderFavoriteButton();
  },
  onSignedOut: () => {
    smartVoice?.cancel();
    playerOperation += 1;
    player.execute("disconnect-online");
    renderTrack();
    renderQueue();
  },
});
