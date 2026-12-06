const fs = require("node:fs");
const path = require("node:path");

const mediaHost = /(^|\.)(music\.126\.net|music\.163\.com)$/i;
const invalid = { error: "invalid" };
const unavailable = { error: "unavailable" };
const signedOut = { error: "login-required" };

function mediaUrl(value) {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (!mediaHost.test(url.hostname) || !["http:", "https:"].includes(url.protocol) ||
      url.username || url.password || url.port) return null;
  url.protocol = "https:";
  return url.href;
}

function accountCookie(raw) {
  if (typeof raw !== "string") return null;
  const fields = {};
  for (const part of raw.split(/[;,]/)) {
    const match = /^\s*(MUSIC_U|__csrf)=([^\s;]+)\s*$/.exec(part);
    if (match) fields[match[1]] = match[2];
  }
  return fields.MUSIC_U ? fields : null;
}

function createSessionStore(directory, safeStorage) {
  const file = path.join(directory, "netease-session.bin");
  return {
    read() {
      try {
        if (!safeStorage.isEncryptionAvailable()) return null;
        const session = JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
        return typeof session?.account === "string" && typeof session.cookie?.MUSIC_U === "string" ? session : null;
      } catch {
        return null;
      }
    },
    save(session) {
      if (!safeStorage.isEncryptionAvailable()) return;
      const temporary = `${file}.pending`;
      fs.writeFileSync(temporary, safeStorage.encryptString(JSON.stringify(session)), { mode: 0o600 });
      fs.renameSync(temporary, file);
    },
    clear() {
      fs.rmSync(file, { force: true });
      fs.rmSync(`${file}.pending`, { force: true });
    },
  };
}

function createNetease({ getApi, store }) {
  let session = store.read();
  let attempt;

  async function call(method, args) {
    return (await getApi()[method]({ cookie: { os: "pc" }, ...args, randomCNIP: false, timeout: 8000 })).body;
  }

  function clearSession() {
    session = null;
    store.clear();
  }

  async function authenticated(method, args, parse) {
    const current = session;
    if (!current) return signedOut;
    let body;
    try {
      body = await call(method, { ...args, cookie: current.cookie });
    } catch (error) {
      body = error?.body;
    }
    if (session !== current) return signedOut;
    if (Number(body?.code) === 301) {
      clearSession();
      return signedOut;
    }
    return Number(body?.code) === 200 ? parse(body) : unavailable;
  }

  return {
    status: () => ({ account: session?.account ?? null }),
    async begin() {
      const pending = { until: Date.now() + 300_000 };
      attempt = pending;
      try {
        const body = await call("login_qr_key", {});
        const key = body?.data?.unikey;
        if (typeof key !== "string" || !key) return unavailable;
        const image = (await call("login_qr_create", { key, qrimg: true }))?.data?.qrimg;
        if (attempt !== pending || !/^data:image\/png;base64,[a-z0-9+/=]+$/i.test(image ?? "")) return unavailable;
        pending.key = key;
        return { image };
      } catch {
        return unavailable;
      }
    },
    async poll() {
      const pending = attempt;
      if (!pending?.key || Date.now() >= pending.until) return { state: "expired" };
      if (pending.polling) return { state: "waiting" };
      pending.polling = true;
      try {
        const body = await call("login_qr_check", { key: pending.key });
        if (attempt !== pending) return { state: "expired" };
        switch (Number(body?.code)) {
          case 800: return { state: "expired" };
          case 801: return { state: "waiting" };
          case 802: return { state: "confirm" };
          case 803: {
            const cookie = accountCookie(body.cookie);
            if (!cookie) return unavailable;
            const identity = await call("user_account", { cookie });
            if (attempt !== pending) return { state: "expired" };
            const account = identity?.profile?.nickname;
            if (typeof account !== "string" || !account.trim()) return unavailable;
            session = { account, cookie };
            attempt = null;
            try { store.save(session); } catch { /* Keep the current session in memory. */ }
            return { state: "signed-in", account };
          }
          default: return unavailable;
        }
      } catch {
        return unavailable;
      } finally {
        pending.polling = false;
      }
    },
    cancel() { attempt = null; },
    logout() { attempt = null; clearSession(); },
    search(keywords) {
      const search = typeof keywords === "string" ? keywords.trim() : "";
      if (!search || search.length > 80) return invalid;
      return authenticated("cloudsearch", { keywords: search, type: 1, limit: 25 }, (body) => ({
        tracks: (Array.isArray(body.result?.songs) ? body.result.songs : []).flatMap((song) => {
          const id = String(song?.id ?? "");
          if (!/^\d{1,20}$/.test(id) || typeof song.name !== "string" || !song.name.trim()) return [];
          const artists = (Array.isArray(song.ar) ? song.ar : []).map((artist) => artist?.name).filter(Boolean).join(" / ");
          return [{ id, title: song.name, style: artists || "网易云音乐", album: String(song.al?.name ?? "") }];
        }),
      }));
    },
    resolve(id) {
      if (typeof id !== "string" || !/^\d{1,20}$/.test(id)) return invalid;
      return authenticated("song_url", { id, br: 128000 }, (body) => {
        const row = Array.isArray(body.data) ? body.data.find((entry) => String(entry?.id) === id) : null;
        const url = mediaUrl(row?.url);
        return url ? { url, trial: Boolean(row.freeTrialInfo) } : { error: "unplayable" };
      });
    },
  };
}

module.exports = { createNetease, createSessionStore };
