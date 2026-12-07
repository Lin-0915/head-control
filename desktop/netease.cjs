const fs = require("node:fs");
const path = require("node:path");

const mediaHost = /(^|\.)(music\.126\.net|music\.163\.com)$/i;
const invalid = { error: "invalid" };
const unavailable = { error: "unavailable" };
const signedOut = { error: "login-required" };
const pageSize = 100;
const cloudId = (value) => /^\d{1,20}$/.test(String(value ?? "")) ? String(value) : null;
const asArray = (value) => Array.isArray(value) ? value : [];

function songInfo(song) {
  const id = cloudId(song?.id);
  if (!id || typeof song.name !== "string" || !song.name.trim()) return null;
  const artists = asArray(song.ar ?? song.artists).map((artist) => artist?.name).filter(Boolean).join(" / ");
  const album = song.al ?? song.album;
  const duration = song.dt ?? song.duration;
  return {
    id, title: song.name, style: artists || "网易云音乐",
    album: String(album?.name ?? ""),
    cover: mediaUrl(album?.picUrl),
    duration: Number.isSafeInteger(duration) && duration > 0 ? duration : null,
  };
}

function playlistInfo(value, uid) {
  const id = cloudId(value?.id);
  if (!id || typeof value.name !== "string" || !value.name.trim()) return null;
  return {
    id,
    title: value.name,
    creator: String(value.creator?.nickname ?? ""),
    cover: mediaUrl(value.coverImgUrl),
    count: Number.isSafeInteger(value.trackCount) ? value.trackCount : null,
    owned: Boolean(uid && cloudId(value.userId ?? value.creator?.userId) === uid),
    subscribed: value.subscribed === true,
  };
}

function sharedLink(value) {
  if (typeof value !== "string" || value.length > 1000) return null;
  const raw = value.match(/https?:\/\/[^\s，。！？、）】]+/i)?.[0];
  if (!raw || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port ||
      !["music.163.com", "y.music.163.com", "163cn.tv"].includes(url.hostname)) return null;
  url.protocol = "https:";
  return url;
}

async function playlistIdFromInput(input, request) {
  if (typeof input !== "string") return null;
  const id = cloudId(input.trim());
  if (id) return id;
  let url = sharedLink(input);
  for (let hop = 0; url && hop <= 4; hop += 1) {
    const route = url.hash.startsWith("#/") ? new URL(url.hash.slice(1), url.origin) : url;
    if (/\/playlist\/?$/.test(route.pathname)) return cloudId(route.searchParams.get("id"));
    if (hop === 4 || !["163cn.tv", "y.music.163.com"].includes(url.hostname)) return null;
    const response = await request(url, { redirect: "manual", signal: AbortSignal.timeout(4000) });
    const destination = response.headers.get("location");
    await response.body?.cancel();
    if (response.status < 300 || response.status >= 400 || !destination || !URL.canParse(destination, url)) return null;
    url = sharedLink(new URL(destination, url).href);
  }
  return null;
}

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

function createNetease({ getApi, store, request = fetch }) {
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

  async function identity() {
    const current = session;
    if (!current) return signedOut;
    if (cloudId(current.uid)) return { uid: cloudId(current.uid) };
    const result = await authenticated("user_account", {}, (body) => {
      const uid = cloudId(body.profile?.userId ?? body.account?.id);
      return uid ? { uid } : signedOut;
    });
    if (result.uid && current === session) {
      session.uid = result.uid;
      try { store.save(session); } catch { /* Keep the current session in memory. */ }
    }
    return result;
  }

  async function readPlaylist(id, offset, uid) {
    const detail = await authenticated("playlist_detail", { id }, (body) => {
      const playlist = playlistInfo(body.playlist, uid);
      if (!playlist) return unavailable;
      const preview = asArray(body.playlist.tracks).map(songInfo).filter(Boolean);
      const ids = asArray(body.playlist.trackIds).map((track) => cloudId(track?.id)).filter(Boolean);
      return { playlist, preview, ids };
    });
    if (detail.error) return detail;
    const { playlist, preview, ids } = detail;
    const page = ids.slice(offset, offset + pageSize);
    const nextOffset = offset + page.length < ids.length ? offset + page.length : null;
    if (!ids.length) return { playlist, tracks: preview.slice(offset, offset + pageSize), nextOffset: offset + pageSize < preview.length ? offset + pageSize : null };
    const byId = new Map(preview.map((track) => [track.id, track]));
    const missing = page.filter((trackId) => !byId.has(trackId));
    if (missing.length) {
      const result = await authenticated("song_detail", { ids: missing.join(",") }, (body) => ({
        tracks: asArray(body.songs).map(songInfo).filter(Boolean),
      }));
      if (result.error) return result;
      for (const track of result.tracks) byId.set(track.id, track);
    }
    return { playlist, tracks: page.map((trackId) => byId.get(trackId)).filter(Boolean), nextOffset };
  }

  return {
    async status() {
      if (session && !cloudId(session.uid)) await identity();
      return { account: session?.account ?? null, uid: session?.uid ?? null };
    },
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
            const uid = cloudId(identity.profile?.userId ?? identity.account?.id);
            session = { account, cookie, uid };
            attempt = null;
            try { store.save(session); } catch { /* Keep the current session in memory. */ }
            return { state: "signed-in", account, uid };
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
    search(keywords, kind = "song") {
      const search = typeof keywords === "string" ? keywords.trim() : "";
      if (!search || search.length > 80 || !["song", "playlist"].includes(kind)) return invalid;
      if (kind === "playlist") {
        return authenticated("cloudsearch", { keywords: search, type: 1000, limit: 25 }, (body) => ({
          playlists: asArray(body.result?.playlists).map((entry) => playlistInfo(entry, session.uid)).filter(Boolean),
        }));
      }
      return authenticated("cloudsearch", { keywords: search, type: 1, limit: 25 }, (body) => ({
        tracks: asArray(body.result?.songs).map(songInfo).filter(Boolean),
      }));
    },
    async myPlaylists(offset = 0) {
      if (!Number.isSafeInteger(offset) || offset < 0) return invalid;
      const account = await identity();
      if (account.error) return account;
      const { uid } = account;
      return authenticated("user_playlist", { uid, limit: pageSize, offset }, (body) => {
        const rows = asArray(body.playlist);
        return {
          uid,
          playlists: rows.map((row) => playlistInfo(row, uid)).filter(Boolean),
          nextOffset: body.more && rows.length ? offset + rows.length : null,
        };
      });
    },
    async playlist({ id, offset = 0 } = {}) {
      if (!cloudId(id) || !Number.isSafeInteger(offset) || offset < 0) return invalid;
      const account = await identity();
      return account.error ? account : readPlaylist(cloudId(id), offset, account.uid);
    },
    async importPlaylist(input) {
      const current = session;
      const account = await identity();
      if (account.error) return account;
      try {
        const id = await playlistIdFromInput(input, request);
        if (session !== current) return signedOut;
        if (!id) return invalid;
        const result = await readPlaylist(id, 0, account.uid);
        return result.error ? result : { ...result, uid: account.uid };
      } catch {
        return unavailable;
      }
    },
    async subscribePlaylist({ id, subscribe } = {}) {
      if (!cloudId(id) || typeof subscribe !== "boolean") return invalid;
      return authenticated("playlist_subscribe", { id: cloudId(id), t: subscribe ? 1 : 2 }, () => ({ subscribed: subscribe }));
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
