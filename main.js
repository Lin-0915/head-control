import { HeadControl } from "./head.js";
import { PlaylistPlayer, tracks } from "./player.js";

const byId = (id) => document.getElementById(id);
const audio = byId("audio");
const player = new PlaylistPlayer(audio);
const playButton = byId("play");
const playerFeedback = byId("player-feedback");
const trackList = byId("track-list");
const progress = byId("progress");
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
let gestureSkips = 0;
let audioStarted = false;
let cameraPhase = "idle";

const cameraCopy = {
  idle: ["未开启", "识别在浏览器中运行，画面不会保存。"],
  requesting: ["请求权限", "请允许浏览器使用摄像头。"],
  loading: ["加载模型", "摄像头已开启，正在加载识别模型。"],
  neutral: ["校准 · 1/2", "按照平常的坐姿，把脸放在中央并保持约 1 秒。"],
  direction: ["校准 · 2/2", "缓慢低一点头，再回到原位。这一次只用来校准。"],
  "calibration-no-face": ["等待人脸", "请把脸放回画面中央，再继续校准。"],
  centering: ["等待回正", "让头回到刚才校准的位置。"],
  ready: ["识别中", "左右摇一次头切下一首，轻点一下头切上一首。"],
  "nod-return": ["点头", "回到原位，切上一首。"],
  "shake-across": ["已检测到一侧", "轻轻转到另一侧，就会切下一首。"],
  cooldown: ["稍等片刻", "识别将自动恢复。"],
  "no-face": ["未检测到人脸", "请让摄像头看见你的脸，再回到校准位置。"],
  uncalibrated: ["需要校准", "点击「重新校准」后开始。"],
  error: ["识别不可用", "可以继续用按钮切歌。"],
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
  progress.max = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 1;
  progress.value = audio.currentTime;
  playButton.textContent = audio.paused ? "播放" : "暂停";
}

function renderTrack() {
  byId("cover").dataset.track = String(player.index);
  byId("track-name").textContent = player.track.title;
  byId("track-style").textContent = player.track.style;
  byId("track-index").textContent = `${String(player.index + 1).padStart(2, "0")} / ${String(tracks.length).padStart(2, "0")}`;
  Array.from(trackList.querySelectorAll("button")).forEach((button, index) => {
    button.setAttribute("aria-current", String(player.index === index));
  });
  renderProgress();
}

async function operatePlayer(action, source, fromGesture = false) {
  const operation = ++playerOperation;
  try {
    const pending = action();
    renderTrack();
    await pending;
    if (operation !== playerOperation) return;

    if (fromGesture) {
      gestureSkips += 1;
      skipReadout.textContent = String(gestureSkips);
    }
    showPlayerFeedback(audio.paused ? "播放已暂停。" : `${source} · 正在播放《${player.track.title}》`);
  } catch (error) {
    if (operation !== playerOperation) return;
    if (error.name === "NotAllowedError") {
      showPlayerFeedback("浏览器暂停了播放，请点击「播放」继续。", true);
    } else {
      showPlayerFeedback("无法播放当前音频，请检查音频文件或手动选择其他曲目。", true);
    }
  } finally {
    if (operation === playerOperation) renderProgress();
  }
}

function updateCamera({ phase, preview = false, pitch, yaw, message }) {
  const [label, help] = cameraCopy[phase] ?? cameraCopy.idle;
  const shownMessage = message || help;
  if (cameraStatus.textContent !== label) cameraStatus.textContent = label;
  if (cameraHint.textContent !== shownMessage) cameraHint.textContent = shownMessage;
  cameraStatus.dataset.active = String(preview);
  cameraHint.dataset.error = String(phase === "error");
  cameraVideo.hidden = !preview;
  cameraGuide.hidden = !preview;
  cameraPlaceholder.hidden = preview;
  cameraPhase = phase;

  const isStarting = phase === "requesting" || phase === "loading";
  cameraToggle.disabled = phase === "requesting";
  cameraToggle.textContent = phase === "requesting" ? "等待权限…" : preview ? "关闭摄像头" : "开启摄像头";
  calibrateButton.disabled = !preview || isStarting;
  deltaReadout.textContent = Number.isFinite(pitch) ? pitch.toFixed(3) : "—";
  yawReadout.textContent = Number.isFinite(yaw) ? yaw.toFixed(3) : "—";
}

const head = new HeadControl(cameraVideo, {
  onState: updateCamera,
  onGesture: (action) => {
    const next = action === "next";
    lastGesture.textContent = next ? "最近识别：摇头 → 下一首" : "最近识别：点头 → 上一首";
    if (!audioStarted) {
      showPlayerFeedback("请先点击「播放」，再用头势切歌。");
      return;
    }
    if (next) {
      void operatePlayer(() => player.nextTrack(), "摇头切下一首", true);
    } else {
      void operatePlayer(() => player.previousTrack(), "点头切上一首", true);
    }
  },
});

tracks.forEach((track, index) => {
  const li = document.createElement("li");
  const button = document.createElement("button");
  const number = document.createElement("span");
  button.type = "button";
  number.textContent = String(index + 1).padStart(2, "0");
  button.append(number, document.createTextNode(track.title));
  button.addEventListener("click", () => void operatePlayer(() => player.select(index), "选曲"));
  li.append(button);
  trackList.append(li);
});

for (const event of ["loadedmetadata", "durationchange", "timeupdate", "play", "pause", "emptied"]) {
  audio.addEventListener(event, renderProgress);
}
audio.addEventListener("playing", () => { audioStarted = true; });
audio.addEventListener("ended", () => {
  renderProgress();
  showPlayerFeedback("本曲已播完。摇头或点击「下一首」继续。");
});

playButton.addEventListener("click", () => void operatePlayer(() => player.toggle(), "手动播放"));
byId("previous").addEventListener("click", () => void operatePlayer(() => player.previousTrack(), "手动切上一首"));
byId("next").addEventListener("click", () => void operatePlayer(() => player.nextTrack(), "手动切下一首"));
cameraToggle.addEventListener("click", () => {
  if (cameraPhase === "idle" || cameraPhase === "error") {
    void head.start();
  } else {
    head.stop();
  }
});
calibrateButton.addEventListener("click", () => head.recalibrate());
window.addEventListener("pagehide", () => head.stop());

renderTrack();
