const ENGINE = new URL("./vendor/vosk.js", import.meta.url);
const MODEL = new URL("./vendor/voice-cn.tar.gz", import.meta.url);
const PROCESSOR = new URL("./voice-capture.js", import.meta.url);
const COMMANDS = {
  下一首: "next",
  上一首: "previous",
  下一曲: "next",
  上一曲: "previous",
};
const GRAMMAR = JSON.stringify([
  "下一首", "下 一首", "下一 首", "下 一 首",
  "上一首", "上 一首", "上一 首", "上 一 首",
  "下一曲", "下 一 曲", "上一曲", "上 一 曲", "[unk]",
]);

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
        throw new Error("当前浏览器无法使用麦克风，请用 Edge 或 Chrome 打开本地页面。");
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

      const recognizer = new session.model.KaldiRecognizer(context.sampleRate, GRAMMAR);
      recognizer.on("error", () => this.fail(session, "语音识别已中断，请重新开启。"));
      recognizer.on("partialresult", ({ result }) => {
        if (this.session === session) {
          this.onState({ phase: "listening", heard: result?.partial || "" });
        }
      });
      recognizer.on("result", ({ result }) => {
        if (this.session !== session) return;
        const heard = result?.text || "";
        const phrase = heard.replace(/[\s，。！、,.!？?]/g, "");
        const action = Object.hasOwn(COMMANDS, phrase) ? COMMANDS[phrase] : null;
        this.onState({ phase: "listening", heard });
        const now = performance.now();
        if (action && now - session.lastCommandAt >= 850) {
          session.lastCommandAt = now;
          this.onCommand(action, phrase);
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

  fail(session, message) {
    if (this.session !== session) return;
    this.stop();
    this.onState({ phase: "error", message });
  }

  stop() {
    const session = this.session;
    if (!session) return;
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
