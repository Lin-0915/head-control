import { createCatalog } from "./catalog.js";
import { parseIntent, routineIntent, voiceRequestPayload } from "./voice-intent.js";

const capacitor = window.Capacitor;
const native = capacitor.Plugins?.NodRadioOnline ?? capacitor.registerPlugin("NodRadioOnline");
let account = {};
let pending;
let onProgress = () => {};

function updateAccount(result) {
  if (result.uid !== account.uid) account = result.uid ? { account: result.account, uid: result.uid } : {};
  return result;
}

async function status() {
  return updateAccount(await native.status());
}

const catalog = createCatalog({
  async authenticated(method, args, parse) {
    const result = await native.catalog({ method, args });
    if (result.error === "login-required") await status();
    return result.error ? result : parse(result.body);
  },
  async identity() {
    const result = await status();
    return result.uid ? result : { error: "login-required" };
  },
  sessionVersion: () => account,
  accountId: () => account.uid,
  async request(url) {
    const { status: code, location } = await native.expandLink({ url: url.href });
    return { status: code, headers: new Headers(location ? { location } : {}) };
  },
});

window.netease = {
  ...catalog,
  status,
  begin: () => native.begin(),
  async poll() {
    const result = await native.poll();
    if (result.state === "signed-in") updateAccount(result);
    return result;
  },
  cancel: () => native.cancelLogin(),
  async logout() {
    const result = await native.logout();
    if (!result.error) updateAccount({});
    else throw new Error(result.error);
  },
  playlist: (id, offset) => catalog.playlist({ id, offset }),
  subscribePlaylist: (id, subscribe) => catalog.subscribePlaylist({ id, subscribe }),
};

function encodeAudio(bytes) {
  let encoded = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    encoded += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(encoded);
}

function abort(attempt, reason) {
  attempt.controller.abort(reason);
  return native.cancelVoice({ id: attempt.id });
}

async function listen(bytes, id) {
  if (pending) return { error: "busy" };
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 8044 || bytes.byteLength > 320044) return { error: "invalid-audio" };
  const attempt = { id, controller: new AbortController() };
  const { signal } = attempt.controller;
  pending = attempt;
  let heard;

  function progress(phase) {
    signal.throwIfAborted();
    onProgress({ id, phase, heard });
  }

  async function requestSelection() {
    const current = await status();
    if (!current.uid) return { error: "login-required" };
    progress("transcribing");
    const speech = await native.transcribe({ id, audio: encodeAudio(bytes) });
    signal.throwIfAborted();
    if (speech.error) return speech;
    heard = typeof speech.text === "string" ? speech.text.replace(/<\|[^|]{1,32}\|>/g, "").trim().slice(0, 160) : "";
    if (!heard) return { error: "no-speech" };
    let intent = routineIntent(heard);
    if (!intent) {
      progress("understanding");
      const reply = await native.interpret({ id, payload: voiceRequestPayload(heard) });
      if (reply.error) return { error: reply.error, heard };
      intent = parseIntent(reply.content);
    }
    if (!intent) return { error: "unknown-intent", heard };
    if ((await status()).uid !== current.uid) return { error: "login-required", heard };
    progress("searching");
    const result = await catalog.voiceSelection(intent, signal);
    signal.throwIfAborted();
    return { ...result, heard };
  }

  const abortResult = new Promise((resolve) => {
    signal.addEventListener("abort", () => resolve({ error: signal.reason, heard }), { once: true });
  });
  const timer = setTimeout(() => void abort(attempt, "timeout").catch(() => {}), 25000);
  try {
    return await Promise.race([requestSelection(), abortResult]);
  } catch {
    return { error: "provider", heard };
  } finally {
    clearTimeout(timer);
    if (pending === attempt) pending = null;
  }
}

window.smartVoice = {
  status: () => native.keyStatus(),
  saveKey: (key) => native.saveKey({ key }),
  clearKey: () => native.clearKey(),
  listen,
  async cancel() {
    if (pending) await abort(pending, "cancelled");
  },
  onProgress(callback) { onProgress = callback; },
};
