import { createTracker } from "./vision.js";

const MAX_WIDTH = 384;

function workerConnection(signal) {
  const worker = new Worker(new URL("./hand-worker.js", import.meta.url));
  let pending = null;
  let closed = false;

  function settle(error, result) {
    if (!pending) return;
    const { resolve, reject, timer } = pending;
    pending = null;
    clearTimeout(timer);
    if (error) reject(error);
    else resolve(result);
  }

  function close() {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", close);
    worker.terminate();
    settle(new DOMException("识别已关闭。", "AbortError"));
  }

  function send(message, transfer, timeout) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => settle(new Error("手势识别响应超时。")), timeout);
      pending = { resolve, reject, timer };
      try {
        worker.postMessage(message, transfer);
      } catch (error) {
        message.frame?.close();
        settle(error);
      }
    });
  }

  worker.onmessage = ({ data }) => {
    if (data.type === "error") settle(new Error(data.message));
    else settle(null, data.category);
  };
  worker.onerror = () => settle(new Error("手势识别后台无法运行。"));
  signal.addEventListener("abort", close, { once: true });

  return {
    ready: () => send({ type: "init" }, [], 35000),
    async recognize(video, time) {
      const width = Math.min(MAX_WIDTH, video.videoWidth);
      const height = Math.max(1, Math.round(video.videoHeight * width / video.videoWidth));
      const frame = await createImageBitmap(video, { resizeWidth: width, resizeHeight: height });
      if (closed) {
        frame.close();
        return null;
      }
      return send({ type: "frame", frame, time }, [frame], 5000);
    },
    close,
  };
}

export async function createHandTracker(signal) {
  if (typeof Worker === "function" && typeof OffscreenCanvas === "function" && typeof createImageBitmap === "function") {
    let worker;
    try {
      worker = workerConnection(signal);
      await worker.ready();
      return worker;
    } catch (error) {
      worker?.close();
      signal.throwIfAborted();
      console.warn("Hand worker unavailable; using slower camera sampling.", error);
    }
  }

  const recognizer = await createTracker("hand");
  const frame = document.createElement("canvas");
  const context = frame.getContext("2d");
  return {
    slow: true,
    recognize(video, time) {
      const width = Math.min(320, video.videoWidth);
      const height = Math.max(1, Math.round(video.videoHeight * width / video.videoWidth));
      if (frame.width !== width || frame.height !== height) {
        frame.width = width;
        frame.height = height;
      }
      context.drawImage(video, 0, 0, width, height);
      return recognizer.recognizeForVideo(frame, time).gestures[0]?.[0] ?? null;
    },
    close: () => recognizer.close(),
  };
}
