// A classic worker lets the pinned MediaPipe bundle load its WASM with importScripts.
let recognizer;

self.onmessage = async ({ data }) => {
  if (data.type === "init") {
    try {
      const { createTracker } = await import("./vision.js");
      recognizer = await createTracker("hand", new OffscreenCanvas(1, 1));
      self.postMessage({ type: "ready" });
    } catch (error) {
      self.postMessage({ type: "error", message: error.message });
    }
    return;
  }

  const { frame, time } = data;
  try {
    const category = recognizer.recognizeForVideo(frame, time).gestures[0]?.[0] ?? null;
    self.postMessage({ type: "result", category });
  } catch (error) {
    self.postMessage({ type: "error", message: error.message });
  } finally {
    frame.close();
  }
};
