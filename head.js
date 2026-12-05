import { HeadGestureDetector } from "./gestures.js";

const TASKS_VERSION = "0.10.32";
const LOCAL_BUNDLE = new URL("./vendor/", import.meta.url).href;
const MODEL_URLS = [
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  "https://huggingface.co/litert-community/MediaPipe-FaceLandmarker/resolve/main/face_landmarker.task",
];

async function downloadModel() {
  for (const url of MODEL_URLS) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (response.ok) {
        return new Uint8Array(await response.arrayBuffer());
      }
    } catch (error) {
      console.warn("Face model download failed:", error);
    }
  }
  throw new Error("无法下载人脸模型。请检查网络，或用本地依赖启动。");
}

async function createTracker() {
  const localModel = new URL("face_landmarker.task", LOCAL_BUNDLE).href;
  const local = await fetch(localModel, { method: "HEAD" }).then(
    (response) => response.ok,
    () => false,
  );
  const model = local ? { modelAssetPath: localModel } : { modelAssetBuffer: await downloadModel() };
  const bundles = local ? [LOCAL_BUNDLE] : [
    `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VERSION}/`,
    `https://unpkg.com/@mediapipe/tasks-vision@${TASKS_VERSION}/`,
  ];
  for (const base of bundles) {
    try {
      const { FaceLandmarker, FilesetResolver } = await import(`${base}vision_bundle.mjs`);
      const files = await FilesetResolver.forVisionTasks(`${base}wasm`);
      return await FaceLandmarker.createFromOptions(files, {
        baseOptions: model,
        runningMode: "VIDEO",
        numFaces: 1,
      });
    } catch (error) {
      console.warn("MediaPipe did not initialize:", error);
    }
  }
  throw new Error("无法启动人脸识别。请根据说明下载本地依赖后重试。");
}

// Normalize nose position by face size so the signals depend less on camera distance.
function getPose(landmarks) {
  if (!landmarks) return null;
  const forehead = landmarks[10].y;
  const nose = landmarks[1];
  const chin = landmarks[152].y;
  const left = landmarks[234].x;
  const right = landmarks[454].x;
  const height = chin - forehead;
  const width = Math.abs(right - left);
  if (![height, width, nose.x, nose.y].every(Number.isFinite) || height < 0.06 || width < 0.06) {
    return null;
  }
  return {
    pitch: (nose.y - forehead) / height,
    yaw: (nose.x - (left + right) / 2) / width,
  };
}

function cameraError(error) {
  if (error?.name === "NotAllowedError") {
    return "浏览器未允许摄像头。请在地址栏放行后重试。";
  }
  if (error?.name === "NotFoundError" || error?.name === "NotReadableError") {
    return "摄像头不可用。请连接摄像头，或关闭正在使用它的其他应用。";
  }
  return error?.message || "摄像头启动失败。";
}

export class HeadControl {
  constructor(video, { onState, onGesture }) {
    this.video = video;
    this.onState = onState;
    this.onGesture = onGesture;
    this.detector = new HeadGestureDetector();
    this.runId = 0;
    this.frameId = null;
    this.tracker = null;
    this.calibration = null;
    this.stream = null;
  }

  async start() {
    const runId = ++this.runId;
    this.onState({ phase: "requesting" });
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("请从本机 localhost 或 HTTPS 页面开启摄像头。");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
      });
      if (runId !== this.runId) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;
      for (const track of stream.getVideoTracks()) {
        track.addEventListener("ended", () => {
          if (runId !== this.runId) return;
          this.release();
          this.onState({ phase: "error", message: "摄像头已断开，可以重新开启。" });
        }, { once: true });
      }
      this.video.srcObject = stream;
      await this.video.play();
      if (runId !== this.runId) return;
      this.onState({ phase: "loading", preview: true });
      const tracker = await createTracker();
      if (runId !== this.runId) {
        tracker.close();
        return;
      }
      this.tracker = tracker;
      this.recalibrate();
      this.readFrames(runId);
    } catch (error) {
      if (runId !== this.runId) return;
      this.release();
      this.onState({ phase: "error", message: cameraError(error) });
    }
  }

  readFrames(runId) {
    let lastVideoTime = -1;
    const step = (now) => {
      if (runId !== this.runId) return;
      try {
        const { currentTime, readyState } = this.video;
        if (readyState >= 2 && currentTime !== lastVideoTime) {
          lastVideoTime = currentTime;
          const result = this.tracker.detectForVideo(this.video, now);
          this.handlePose(getPose(result.faceLandmarks[0]), now);
        } else if (readyState < 2) {
          this.handlePose(null, now);
        }
        this.frameId = requestAnimationFrame(step);
      } catch (error) {
        console.error("Face tracking failed:", error);
        this.release();
        this.onState({ phase: "error", message: "识别已中断，请重新开启摄像头。" });
      }
    };
    this.frameId = requestAnimationFrame(step);
  }

  recalibrate() {
    if (!this.tracker) return;
    this.detector.reset();
    this.calibration = { stage: "neutral", samples: [], since: null, baseline: null, startedDown: null };
    this.onState({ phase: "neutral", preview: true });
  }

  handlePose(pose, now) {
    if (this.calibration) {
      this.collectCalibration(pose, now);
      return;
    }
    const event = this.detector.update(pose, now);
    this.onState({ ...event, preview: true });
    if (event.action) {
      this.onGesture(event.action);
    }
  }

  collectCalibration(pose, now) {
    const data = this.calibration;
    if (pose === null) {
      data.samples = [];
      data.since = null;
      data.startedDown = null;
      this.onState({ phase: "calibration-no-face", preview: true });
      return;
    }
    if (data.stage === "neutral") {
      data.since ??= now;
      data.samples.push(pose);
      this.onState({ phase: "neutral", preview: true });
      if (now - data.since < 900 || data.samples.length < 6) return;

      const pitch = data.samples.map((sample) => sample.pitch).sort((a, b) => a - b);
      const yaw = data.samples.map((sample) => sample.yaw).sort((a, b) => a - b);
      const low = Math.floor(data.samples.length * 0.1);
      const high = Math.floor(data.samples.length * 0.9);
      if (pitch[high] - pitch[low] > 0.025 || yaw[high] - yaw[low] > 0.035) {
        data.samples = [];
        data.since = null;
        return;
      }
      const mid = Math.floor(data.samples.length / 2);
      data.baseline = { pitch: pitch[mid], yaw: yaw[mid] };
      data.stage = "direction";
      this.onState({ phase: "direction", preview: true });
      return;
    }

    this.onState({ phase: "direction", preview: true });
    const delta = pose.pitch - data.baseline.pitch;
    if (Math.abs(delta) < 0.035 || Math.abs(pose.yaw - data.baseline.yaw) > 0.05) {
      data.startedDown = null;
      return;
    }
    const sign = Math.sign(delta);
    if (data.startedDown?.sign !== sign) {
      data.startedDown = { at: now, sign };
      return;
    }
    if (now - data.startedDown.at < 60) return;

    this.detector.calibrate(data.baseline, sign);
    this.calibration = null;
    this.onState({ phase: "centering", preview: true });
  }

  release() {
    this.runId += 1;
    if (this.frameId !== null) {
      cancelAnimationFrame(this.frameId);
      this.frameId = null;
    }
    this.stream?.getTracks().forEach((track) => track.stop());
    this.video.srcObject = null;
    this.stream = null;
    this.tracker?.close();
    this.tracker = null;
    this.calibration = null;
    this.detector.reset();
  }

  stop() {
    this.release();
    this.onState({ phase: "idle" });
  }
}
