const TASKS_VERSION = "0.10.32";
const LOCAL_BUNDLE = new URL("./vendor/", import.meta.url).href;
const MODEL_NAMES = {
  head: ["face_landmarker", "MediaPipe-FaceLandmarker"],
  hand: ["gesture_recognizer", "MediaPipe-GestureRecognizer"],
};

async function downloadModel(name, mirror) {
  const urls = [
    `https://storage.googleapis.com/mediapipe-models/${name}/${name}/float16/1/${name}.task`,
    `https://huggingface.co/litert-community/${mirror}/resolve/main/${name}.task`,
  ];
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      console.warn("Vision model download failed:", error);
    }
  }
  throw new Error("无法下载识别模型。请运行 prepare_inputs.py 准备本地依赖。");
}

export async function createTracker(mode, canvas) {
  const [name, mirror] = MODEL_NAMES[mode];
  const localModel = new URL(`${name}.task`, LOCAL_BUNDLE).href;
  const local = await fetch(localModel, { method: "HEAD" }).then(
    (response) => response.ok,
    () => false,
  );
  const model = local ? { modelAssetPath: localModel } : { modelAssetBuffer: await downloadModel(name, mirror) };
  const bundles = local ? [LOCAL_BUNDLE] : [
    `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VERSION}/`,
    `https://unpkg.com/@mediapipe/tasks-vision@${TASKS_VERSION}/`,
  ];
  for (const base of bundles) {
    try {
      const { FaceLandmarker, GestureRecognizer, FilesetResolver } = await import(`${base}vision_bundle.mjs`);
      const files = await FilesetResolver.forVisionTasks(`${base}wasm`);
      const options = { baseOptions: model, runningMode: "VIDEO" };
      if (canvas) options.canvas = canvas;
      if (mode === "hand") {
        return await GestureRecognizer.createFromOptions(files, { ...options, numHands: 1 });
      }
      return await FaceLandmarker.createFromOptions(files, { ...options, numFaces: 1 });
    } catch (error) {
      console.warn("MediaPipe did not initialize:", error);
    }
  }
  throw new Error("无法启动摄像头识别。请重新开启摄像头，或重新准备本地模型。");
}
