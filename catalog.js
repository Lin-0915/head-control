const mediaHost = /(^|\.)(music\.126\.net|music\.163\.com)$/i;
const invalid = { error: "invalid" };
const unavailable = { error: "unavailable" };
const signedOut = { error: "login-required" };
const pageSize = 100;
export const cloudId = (value) => /^\d{1,20}$/.test(String(value ?? "")) ? String(value) : null;
const asArray = (value) => Array.isArray(value) ? value : [];
const normalizeName = (text) => String(text ?? "").normalize("NFKC").toLowerCase().replace(/[\s\p{P}]/gu, "");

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

function parseUrl(value, base) {
  try { return new URL(value, base); } catch { return null; }
}

function sharedLink(value) {
  if (typeof value !== "string" || value.length > 1000) return null;
  const raw = value.match(/https?:\/\/[^\s，。！？、）】]+/i)?.[0];
  const url = raw && parseUrl(raw);
  if (!url) return null;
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
    const next = destination && parseUrl(destination, url);
    if (response.status < 300 || response.status >= 400 || !next) return null;
    url = sharedLink(next.href);
  }
  return null;
}

function mediaUrl(value) {
  const url = typeof value === "string" && parseUrl(value);
  if (!url) return null;
  if (!mediaHost.test(url.hostname) || !["http:", "https:"].includes(url.protocol) ||
      url.username || url.password || url.port) return null;
  url.protocol = "https:";
  return url.href;
}

export function createCatalog({ authenticated, identity, sessionVersion, accountId, request }) {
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

  async function findVoiceAlbum(query, artist, signal) {
    if (query) {
      const result = await authenticated("cloudsearch", { keywords: [artist, query].filter(Boolean).join(" "), type: 10, limit: 12 },
        (body) => ({ albums: asArray(body.result?.albums) }));
      if (result.error) return result;
      const match = result.albums.find((album) => normalizeName(album.name) === normalizeName(query) &&
        (!artist || [album.artist, ...asArray(album.artists)].some((entry) => normalizeName(entry?.name) === normalizeName(artist))));
      return match ? { album: match } : { error: "no-result" };
    }
    const result = await authenticated("cloudsearch", { keywords: artist, type: 100, limit: 10 },
      (body) => ({ artists: asArray(body.result?.artists) }));
    if (result.error) return result;
    const id = cloudId(result.artists.find((entry) => normalizeName(entry.name) === normalizeName(artist))?.id);
    if (!id) return { error: "no-result" };
    signal.throwIfAborted();
    return authenticated("artist_album", { id, limit: 15 }, (body) => {
      const albums = asArray(body.hotAlbums).filter((album) => cloudId(album?.id));
      const album = albums.find((entry) => !/single|\bep\b|单曲/i.test(`${entry.type} ${entry.subType}`) && entry.size > 2) ?? albums[0];
      return album ? { album } : { error: "no-result" };
    });
  }

  return {
    search(keywords, kind = "song") {
      const search = typeof keywords === "string" ? keywords.trim() : "";
      if (!search || search.length > 80 || !["song", "playlist"].includes(kind)) return invalid;
      if (kind === "playlist") {
        return authenticated("cloudsearch", { keywords: search, type: 1000, limit: 25 }, (body) => ({
          playlists: asArray(body.result?.playlists).map((entry) => playlistInfo(entry, accountId())).filter(Boolean),
        }));
      }
      return authenticated("cloudsearch", { keywords: search, type: 1, limit: 25 }, (body) => ({
        tracks: asArray(body.result?.songs).map(songInfo).filter(Boolean),
      }));
    },
    async voiceSelection({ kind, query, artist }, signal) {
      if (kind === "album") {
        const result = await findVoiceAlbum(query, artist, signal);
        if (result.error) return result;
        const id = cloudId(result.album.id);
        if (!id) return { error: "no-result" };
        signal.throwIfAborted();
        return authenticated("album", { id }, (body) => {
          const tracks = asArray(body.songs).map(songInfo).filter(Boolean);
          return tracks.length ? { title: body.album?.name ?? result.album.name, tracks } : { error: "no-result" };
        });
      }
      if (kind === "playlist") {
        const { uid, error } = await identity();
        if (error) return { error };
        signal.throwIfAborted();
        const result = await authenticated("cloudsearch", { keywords: query, type: 1000, limit: 6 }, (body) => ({
          playlists: asArray(body.result?.playlists).map((entry) => playlistInfo(entry, uid)).filter(Boolean),
        }));
        if (result.error) return result;
        for (const playlist of result.playlists.slice(0, 2)) {
          signal.throwIfAborted();
          const detail = await readPlaylist(playlist.id, 0, uid);
          if (detail.error === "login-required") return detail;
          if (detail.tracks?.length) return { title: playlist.title, tracks: detail.tracks };
        }
        return { error: "no-result" };
      }
      const keywords = [artist, query].filter(Boolean).join(" ");
      return authenticated("cloudsearch", { keywords, type: 1, limit: 20 }, (body) => {
        let tracks = asArray(body.result?.songs).map(songInfo).filter(Boolean);
        if (artist) tracks = tracks.filter((track) => track.style.split(" / ").some((name) => normalizeName(name) === normalizeName(artist)));
        const exact = query ? tracks.filter((track) => normalizeName(track.title) === normalizeName(query)) : [];
        if (exact.length) return { title: exact[0].title, tracks: exact };
        return tracks.length ? { title: keywords, tracks } : { error: "no-result" };
      });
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
      const current = sessionVersion();
      const account = await identity();
      if (account.error) return account;
      try {
        const id = await playlistIdFromInput(input, request);
        if (sessionVersion() !== current) return signedOut;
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
