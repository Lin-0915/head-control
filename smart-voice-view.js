const errors = {
  "invalid-key": "请输入有效的硅基流动 API Key。",
  storage: "无法加密保存密钥，请检查设备设置。",
  "key-rejected": "硅基流动拒绝了密钥，请检查后重新保存。",
  quota: "语音服务额度不足或请求过多，请稍后重试。",
  "login-required": "请先在右上角登录网易云，再试智能点歌。",
  "no-result": "没有找到匹配的曲目，试试具体歌手、专辑或风格。",
  "no-speech": "没有听清，请再说一次。",
  "unknown-intent": "没有识别出点歌需求，可以说「播放适合跑步的音乐」。",
  timeout: "联网点歌超时，请稍后重试。",
};

const phaseText = {
  transcribing: "硅基流动正在转写…",
  understanding: "正在理解点歌需求…",
  searching: "正在网易云查找曲目…",
};

export function setupSmartVoice({ voice, audio, play, onResult }) {
  const service = window.smartVoice;
  if (!service) return null;
  const byId = (id) => document.getElementById(id);
  const panel = byId("smart-voice");
  const enabled = byId("smart-enable");
  const button = byId("smart-listen");
  const output = byId("smart-output");
  const feedback = byId("smart-feedback");
  const transcript = byId("smart-transcript");
  const send = byId("smart-send");
  const keyFeedback = byId("smart-key-feedback");
  const form = byId("smart-key-form");
  const key = byId("smart-key");
  const clear = byId("smart-key-clear");
  let configured = false;
  let listening = false;
  let pending;
  let recording = false;
  let saving = true;
  let visible = false;

  function show(text, error = false) {
    output.hidden = !visible;
    feedback.textContent = text;
    feedback.dataset.error = String(error);
  }

  function showTranscript(label, value) {
    transcript.hidden = !value;
    transcript.textContent = value ? `${label}：${value}` : "";
  }

  function showKeyStatus(text, error = false) {
    keyFeedback.textContent = text;
    keyFeedback.dataset.error = String(error);
  }

  function sync() {
    enabled.disabled = !configured || saving;
    button.disabled = !listening || !enabled.checked || saving;
    button.textContent = pending ? "取消点歌" : "说一句";
    send.hidden = !recording;
    clear.disabled = !configured || saving;
    form.querySelector('button[type="submit"]').disabled = saving;
  }

  function cancel() {
    if (!pending) return;
    pending.controller.abort();
    pending = null;
    recording = false;
    voice.cancelRequest();
    void service.cancel().catch(() => {});
    sync();
    show("已取消点歌。");
  }

  async function start() {
    if (pending || !listening || saving) return;
    if (!enabled.checked || !configured) {
      show("先保存密钥并勾选「开启智能点歌」。", true);
      return;
    }
    const attempt = { controller: new AbortController(), id: crypto.randomUUID() };
    pending = attempt;
    recording = true;
    sync();
    showTranscript("", "");
    show("提示音后说想听的音乐，说完停顿一下。");
    try {
      const muted = audio.muted;
      audio.muted = true;
      let clip;
      try {
        clip = await voice.recordRequest((partial) => {
          if (pending !== attempt || !recording) return;
          const text = partial.trim().replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, "");
          showTranscript("本机实时预览", text);
        });
      } finally {
        audio.muted = muted;
      }
      if (pending !== attempt) return;
      recording = false;
      sync();
      if (!clip) {
        show(errors["no-speech"], true);
        return;
      }
      const sentAt = performance.now();
      show(phaseText.transcribing);
      const result = await service.listen(clip, attempt.id);
      if (pending !== attempt) return;
      if (result.heard) showTranscript("硅基流动转写", result.heard);
      if (result.error) {
        show(errors[result.error] ?? "语音服务暂不可用，离线口令仍可使用。", true);
        return;
      }
      show("曲目已找到，正在打开音源…");
      const played = await play(result.tracks, attempt.controller.signal);
      if (pending !== attempt) return;
      if (!played) {
        show("这次选中的曲目播放失败，请换个说法重试。", true);
        return;
      }
      const label = `智能点歌 · ${result.title}`;
      show(`${label} · 提交后 ${((performance.now() - sentAt) / 1000).toFixed(1)} 秒开始播放`);
      onResult(label);
    } catch {
      if (pending === attempt) show("语音服务暂不可用，离线口令仍可使用。", true);
    } finally {
      if (pending === attempt) {
        recording = false;
        pending = null;
        sync();
      }
    }
  }

  async function changeKey(operation) {
    cancel();
    saving = true;
    sync();
    try {
      const result = await operation();
      if (result.error) showKeyStatus(errors[result.error] ?? "无法保存设置。", true);
      else {
        configured = result.configured;
        if (!configured) enabled.checked = false;
        showKeyStatus(configured ? "密钥已保存。开启智能点歌后，可以说「智能点歌」唤醒。" : "密钥已清除。");
      }
    } catch {
      showKeyStatus("无法更新密钥设置。", true);
    } finally {
      saving = false;
      sync();
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = key.value;
    key.value = "";
    void changeKey(() => service.saveKey(value));
  });
  clear.addEventListener("click", () => void changeKey(() => service.clearKey()));
  enabled.addEventListener("change", () => {
    if (!enabled.checked) cancel();
    sync();
  });
  button.addEventListener("click", () => { if (pending) cancel(); else void start(); });
  send.addEventListener("click", () => voice.finishRequest());
  service.onProgress(({ id, phase, heard }) => {
    if (pending?.id !== id || !Object.hasOwn(phaseText, phase)) return;
    if (heard) showTranscript("硅基流动转写", heard);
    show(phaseText[phase]);
  });
  void service.status().then((result) => { configured = result.configured; }).catch(() => {}).finally(() => {
    saving = false;
    sync();
  });
  sync();
  return {
    update({ visible: showPanel, ready }) {
      if (visible === showPanel && listening === (showPanel && ready)) return;
      visible = showPanel;
      panel.hidden = !visible;
      output.hidden = !visible || !feedback.textContent;
      listening = visible && ready;
      if (!listening) cancel();
      sync();
    },
    start,
    cancel,
  };
}
