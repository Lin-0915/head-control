import { HeadGestureDetector } from "./gestures.js";
import { HandGestureDetector } from "./hand.js";
import { createHandTracker } from "./hand-tracker.js";
import { createTracker } from "./vision.js";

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
    this.handDetector = new HandGestureDetector();
    this.runId = 0;
    this.frameId = null;
    this.tracker = null;
    this.abort = null;
    this.calibration = null;
    this.stream = null;
  }

  async start(mode = "head") {
    const runId = ++this.runId;
    const abort = new AbortController();
    this.abort = abort;
    this.onState({ phase: "requesting" });
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("请从本机 localhost 或 HTTPS 页面开启摄像头。");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          width: { ideal: mode === "hand" ? 480 : 640 },
          height: { ideal: mode === "hand" ? 360 : 480 },
          facingMode: "user",
        },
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
      this.onState({ phase: "loading", preview: true });
      await this.video.play();
      if (runId !== this.runId) return;
      const tracker = mode === "hand" ? await createHandTracker(abort.signal) : await createTracker("head");
      if (runId !== this.runId) {
        tracker.close();
        return;
      }
      this.tracker = tracker;
      if (mode === "head") {
        this.recalibrate();
      } else {
        this.handDetector.reset();
        this.onState({ phase: "hand-ready", preview: true });
      }
      this.readFrames(runId, mode);
    } catch (error) {
      if (runId !== this.runId) return;
      this.release();
      this.onState({ phase: "error", message: cameraError(error) });
    }
  }

  readFrames(runId, mode) {
    const isHand = mode === "hand";
    const interval = isHand ? (this.tracker.slow ? 140 : 80) : 60;
    let lastVideoTime = -1;
    let lastSampleTime = -1;
    let lastFrameAt = null;
    let lastSampleAt = -Infinity;
    let handBusy = false;
    const fail = (error) => {
      if (runId !== this.runId) return;
      console.error("Camera tracking failed:", error);
      this.release();
      this.onState({ phase: "error", message: "识别已中断，请重新开启摄像头。" });
    };
    const step = (now) => {
      if (runId !== this.runId) return;
      try {
        const { currentTime, readyState, videoWidth } = this.video;
        const ready = readyState >= 2 && videoWidth > 0;
        lastFrameAt ??= now;
        if (ready && currentTime !== lastVideoTime) {
          lastVideoTime = currentTime;
          lastFrameAt = now;
        }
        if (now - lastSampleAt >= interval) {
          if (now - lastFrameAt > 2500) {
            lastSampleAt = now;
            this.detector.update(null, now);
            this.handDetector.update(null, now);
            this.onState({ phase: "video-stalled", preview: true });
          } else if (ready && currentTime !== lastSampleTime && !handBusy) {
            lastSampleTime = currentTime;
            lastSampleAt = now;
            if (isHand) {
              handBusy = true;
              Promise.resolve(this.tracker.recognize(this.video, now))
                .then((category) => {
                  if (runId === this.runId) this.handleHand(category, now);
                })
                .catch(fail)
                .finally(() => { handBusy = false; });
            } else {
              const result = this.tracker.detectForVideo(this.video, now);
              this.handlePose(getPose(result.faceLandmarks[0]), now);
            }
          }
        }
        this.frameId = requestAnimationFrame(step);
      } catch (error) {
        fail(error);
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

  handleHand(category, now) {
    const event = this.handDetector.update(category, now);
    this.onState({ ...event, preview: true });
    if (event.action) this.onGesture(event.action);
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
    this.abort?.abort();
    this.abort = null;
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
