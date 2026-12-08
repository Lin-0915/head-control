const fs = require("node:fs");
const path = require("node:path");

const project = path.resolve(__dirname, "..");
const target = path.join(__dirname, "www");
const assets = [
  "styles.css", "main.js", "views.js", "player.js", "netease-view.js", "artwork.js", "catalog.js", "voice-intent.js",
  "gestures.js", "head.js", "hand.js", "hand-tracker.js", "hand-worker.js", "vision.js",
  "voice.js", "voice-commands.js", "voice-capture.js", "voice-clip.js", "smart-voice-view.js",
  "media/local-covers.png", "media/track-1.wav", "media/track-2.wav", "media/track-3.wav",
  "vendor/vision_bundle.mjs", "vendor/wasm", "vendor/face_landmarker.task",
  "vendor/gesture_recognizer.task", "vendor/vosk.js",
];
const voiceModel = "vendor/voice-cn.tar.gz";

const missing = [...assets, voiceModel].filter((entry) => !fs.existsSync(path.join(project, entry)));
if (missing.length) {
  throw new Error(`Android 离线资源缺失，请先在项目根目录运行 python prepare_inputs.py：\n${missing.join("\n")}`);
}

for (const entry of assets) {
  const destination = path.join(target, entry);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(path.join(project, entry), destination, { recursive: true });
}

// Android's resource packager expands assets ending in .gz.
fs.copyFileSync(path.join(project, voiceModel), path.join(target, "vendor/voice-cn.tgz"));
fs.rmSync(path.join(target, voiceModel), { force: true });

const html = fs.readFileSync(path.join(project, "index.html"), "utf8")
  .replace('<html lang="zh-CN">', '<html lang="zh-CN" data-mobile>')
  .replace('content="width=device-width, initial-scale=1"', 'content="width=device-width, initial-scale=1, viewport-fit=cover"')
  .replace('  <link rel="stylesheet" href="./styles.css">', '  <link rel="stylesheet" href="./styles.css">\n  <link rel="stylesheet" href="./mobile.css">')
  .replace('  <script type="module" src="./main.js">', '  <script type="module" src="./mobile-bridge.js"></script>\n  <script type="module" src="./main.js">');
fs.writeFileSync(path.join(target, "index.html"), html);
fs.copyFileSync(path.join(__dirname, "mobile.css"), path.join(target, "mobile.css"));
fs.copyFileSync(path.join(__dirname, "mobile-bridge.js"), path.join(target, "mobile-bridge.js"));
fs.copyFileSync(path.join(__dirname, "THIRD-PARTY.txt"), path.join(target, "THIRD-PARTY.txt"));
fs.copyFileSync(path.join(project, "desktop/Apache-2.0.txt"), path.join(target, "Apache-2.0.txt"));
fs.copyFileSync(path.join(__dirname, "node_modules/@capacitor/core/LICENSE"), path.join(target, "Capacitor-LICENSE.txt"));
