import { matchVoiceCommand, voiceGrammar } from "./voice-commands.js";
import { VoiceClip } from "./voice-clip.js";

const ENGINE = new URL("./vendor/vosk.js", import.meta.url);
const modelFile = document.documentElement.hasAttribute("data-mobile") ? "voice-cn.tgz" : "voice-cn.tar.gz";
const MODEL = new URL(`./vendor/${modelFile}`, import.meta.url);
const PROCESSOR = new URL("./voice-capture.js", import.meta.url);

let library;

function loadLibrary() {
  library ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = ENGINE.href;
    script.onload = () => {
      if (window.Vosk?.Model) resolve(window.Vosk);
      else reject(new Error("本地语音引擎不完整，请重新运行 prepare_inputs.py。"));
    };
    script.onerror = () => {
      script.remove();
      reject(new Error("本地语音依赖未准备。请先运行 prepare_inputs.py。"));
    };
    document.head.append(script);
  }).catch((error) => {
    library = null;
    throw error;
  });
  return library;
}

function waitForModel(model, signal) {
  return new Promise((resolve, reject) => {
    const finish = (error) => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      if (error) reject(error);
      else resolve();
    };
    const cancel = () => finish(new DOMException("Cancelled", "AbortError"));
    const failed = () => finish(new Error("中文语音模型无法加载，请检查本地依赖。"));
    const timeout = setTimeout(failed, 45000);
    signal.addEventListener("abort", cancel, { once: true });
    model.on("load", ({ result }) => result ? finish() : failed());
    model.on("error", failed);
  });
}

export class VoiceControl {
  constructor({ onState, onCommand }) {
    this.onState = onState;
    this.onCommand = onCommand;
    this.session = null;
  }

  async start() {
    this.stop();
    const session = { abort: new AbortController(), lastCommandAt: -Infinity };
    this.session = session;
    this.onState({ phase: "requesting" });
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
        throw new Error("当前环境无法使用麦克风，请检查设备和应用权限。");
      }
      const context = new AudioContext({ sampleRate: 16000 });
      session.context = context;
      await context.resume();
      if (this.session !== session) return;

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
        video: false,
      });
      if (this.session !== session) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      session.stream = stream;
      for (const track of stream.getAudioTracks()) {
        track.addEventListener("ended", () => this.fail(session, "麦克风已断开，请重新开启。"), { once: true });
      }

      this.onState({ phase: "loading" });
      const vosk = await loadLibrary();
      if (this.session !== session) return;
      session.model = new vosk.Model(MODEL.href, -2);
      await waitForModel(session.model, session.abort.signal);
      await context.audioWorklet.addModule(PROCESSOR.href);
      if (this.session !== session) return;

      const recognizer = new session.model.KaldiRecognizer(context.sampleRate, voiceGrammar);
      recognizer.on("error", () => this.fail(session, "语音识别已中断，请重新开启。"));
      recognizer.on("partialresult", ({ result }) => {
        if (this.session === session && !session.clip) {
          this.onState({ phase: "listening", heard: result?.partial || "" });
        }
      });
      recognizer.on("result", ({ result }) => {
        if (this.session !== session || session.clip) return;
        const heard = result?.text || "";
        const action = matchVoiceCommand(heard);
        this.onState({ phase: "listening", heard });
        const now = performance.now();
        if (action && now - session.lastCommandAt >= 850) {
          session.lastCommandAt = now;
          this.onCommand(action, heard.replace(/\s/g, ""));
        }
      });

      const processor = new AudioWorkletNode(context, "radio-voice-capture", {
        channelCount: 1,
        numberOfInputs: 1,
        numberOfOutputs: 1,
      });
      session.processor = processor;
      session.source = context.createMediaStreamSource(stream);
      processor.port.onmessage = ({ data }) => {
        if (this.session !== session) return;
        if (session.clip) {
          if (context.currentTime >= session.recordAt) {
            try {
              session.preview?.acceptWaveformFloat(data, context.sampleRate);
            } catch {
              session.preview?.remove();
              session.preview = null;
            }
            session.clip.push(data);
          }
          return;
        }
        try {
          recognizer.acceptWaveformFloat(data, context.sampleRate);
        } catch (error) {
          console.error("Could not read recognition audio:", error);
          this.fail(session, "无法读取麦克风音频，请重新开启。");
        }
      };
      // The processor emits silence, so the local microphone is not played back.
      session.source.connect(processor).connect(context.destination);
      this.onState({ phase: "listening", heard: "" });
    } catch (error) {
      const message = error?.name === "NotAllowedError"
        ? "麦克风权限未开启。请允许麦克风访问后重试。"
        : (error?.message || "语音模式无法启动。");
      this.fail(session, message);
    }
  }

  recordRequest(onPreview) {
    const session = this.session;
    if (!session?.processor || session.clip) return Promise.resolve(null);
    const context = session.context;
    const start = context.currentTime;
    const cue = context.createOscillator();
    const level = context.createGain();
    cue.frequency.value = 880;
    level.gain.setValueAtTime(0.04, start);
    level.gain.exponentialRampToValueAtTime(0.001, start + 0.12);
    cue.connect(level).connect(context.destination);
    cue.start(start);
    cue.stop(start + 0.12);
    session.recordAt = start + 0.16;
    return new Promise((resolve) => {
      const finish = (bytes) => {
        clearTimeout(timeout);
        session.clip = null;
        const preview = session.preview;
        session.preview = null;
        preview?.remove();
        resolve(bytes);
      };
      const timeout = setTimeout(() => finish(null), 11000);
      session.clip = new VoiceClip(context.sampleRate, finish);
      try {
        const preview = new session.model.KaldiRecognizer(context.sampleRate);
        session.preview = preview;
        let prefix = "";
        preview.on("partialresult", ({ result }) => {
          if (session.preview === preview && result?.partial) onPreview(prefix + result.partial);
        });
        preview.on("result", ({ result }) => {
          if (session.preview !== preview || !result?.text) return;
          prefix += result.text + " ";
          onPreview(prefix);
        });
      } catch { /* The cloud transcript is still available. */ }
    });
  }

  finishRequest() {
    this.session?.clip?.finish();
  }

  cancelRequest() {
    this.session?.clip?.done(null);
  }

  fail(session, message) {
    if (this.session !== session) return;
    this.stop();
    this.onState({ phase: "error", message });
  }

  stop() {
    const session = this.session;
    if (!session) return;
    this.cancelRequest();
    this.session = null;
    session.abort.abort();
    session.stream?.getTracks().forEach((track) => track.stop());
    session.source?.disconnect();
    if (session.processor) {
      session.processor.port.onmessage = null;
      session.processor.disconnect();
    }
    if (session.context?.state !== "closed") {
      session.context?.close().catch(() => {});
    }
    session.model?.terminate();
  }
}
