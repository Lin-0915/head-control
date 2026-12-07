const { statSync } = require("node:fs");
const path = require("node:path");

const project = path.resolve(__dirname, "..");
const files = [
  "node_modules/electron/dist/electron.exe",
  "desktop/Apache-2.0.txt",
  "media/track-1.wav",
  "media/track-2.wav",
  "media/track-3.wav",
  "media/local-covers.png",
  "vendor/vision_bundle.mjs",
  "vendor/face_landmarker.task",
  "vendor/gesture_recognizer.task",
  "vendor/wasm/vision_wasm_internal.js",
  "vendor/wasm/vision_wasm_internal.wasm",
  "vendor/wasm/vision_wasm_nosimd_internal.js",
  "vendor/wasm/vision_wasm_nosimd_internal.wasm",
  "vendor/vosk.js",
  "vendor/voice-cn.tar.gz",
];
const missing = files.filter((file) => !statSync(path.join(project, file), { throwIfNoEntry: false })?.size);
if (missing.length) {
  console.error(`Windows 打包缺少文件：\n${missing.join("\n")}`);
  console.error("先执行 python .\\prepare_inputs.py 和 pnpm exec electron --version，再重新打包。");
  process.exitCode = 1;
}
