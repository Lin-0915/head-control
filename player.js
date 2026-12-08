export const tracks = [
  { title: "云层", style: "环境音与铃声", path: "./media/track-1.wav" },
  { title: "晨光", style: "明快琶音", path: "./media/track-2.wav" },
  { title: "夜行", style: "小调旋律与鼓点", path: "./media/track-3.wav" },
];

const settingsKey = "nod-radio.player";
const playModes = ["sequential", "repeat-one", "shuffle"];
const isTrackIndex = (index) => Number.isInteger(index) && index >= 0 && index < tracks.length;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const trackKey = (track) => track.path ?? track.id;

export class PlaylistPlayer {
  constructor(audio, resolveOnlineTrack) {
    this.audio = audio;
    this.resolveOnlineTrack = resolveOnlineTrack;
    this.list = tracks;
    this.trial = false;
    this.index = 0;
    this.queue = [];
    this.onlineFavorites = new Map();
    this.onlineFavoritesKey = null;
    this.queueEntry = null;
    this.history = [];
    this.playbackRequest = 0;

    const saved = this.readSettings();
    this.playMode = playModes.includes(saved.playMode) ? saved.playMode : "sequential";
    this.favorites = new Set(
      tracks.filter(({ path }) => Array.isArray(saved.favorites) && saved.favorites.includes(path))
        .map(({ path }) => path),
    );
    this.audio.volume = Number.isFinite(saved.volume) ? clamp(saved.volume, 0, 1) : 1;
    this.audio.src = tracks[0].path;
  }

  get track() {
    return this.list[this.index];
  }

  get isFavorite() {
    return this.track.path ? this.favorites.has(this.track.path) : this.onlineFavorites.has(this.track.id);
  }

  setOnlineAccount(uid) {
    this.onlineFavorites.clear();
    this.onlineFavoritesKey = /^\d{1,20}$/.test(uid ?? "") ? `nod-radio.favorites.netease.${uid}` : null;
    if (!this.onlineFavoritesKey) return;
    try {
      const saved = JSON.parse(globalThis.localStorage.getItem(this.onlineFavoritesKey));
      if (!Array.isArray(saved)) return;
      for (const track of saved) {
        if (/^\d{1,20}$/.test(track?.id ?? "") && typeof track.title === "string" && typeof track.style === "string") {
          const { id, title, style, cover } = track;
          this.onlineFavorites.set(id, { id, title, style, cover });
        }
      }
    } catch {
      // A missing or unreadable list starts empty.
    }
  }

  saveOnlineFavorite(saved) {
    if (!this.onlineFavoritesKey) return false;
    const { id, title, style, cover } = this.track;
    if (saved) this.onlineFavorites.set(id, { id, title, style, cover });
    else this.onlineFavorites.delete(id);
    try {
      globalThis.localStorage.setItem(this.onlineFavoritesKey, JSON.stringify([...this.onlineFavorites.values()]));
      return true;
    } catch {
      return false;
    }
  }

  readSettings() {
    try {
      return JSON.parse(globalThis.localStorage.getItem(settingsKey)) ?? {};
    } catch {
      return {};
    }
  }

  saveSettings() {
    try {
      globalThis.localStorage.setItem(settingsKey, JSON.stringify({
        playMode: this.playMode,
        volume: this.audio.volume,
        favorites: [...this.favorites],
      }));
      return true;
    } catch {
      // Playback stays available when the browser disables local storage.
      return false;
    }
  }

  execute(command, value) {
    switch (command) {
      case "toggle":
        return this.execute(this.audio.paused ? "play" : "pause");
      case "play":
        this.playbackRequest += 1;
        return this.audio.play();
      case "pause":
        this.playbackRequest += 1;
        this.audio.pause();
        return;
      case "select":
        if (isTrackIndex(value)) return this.selectTrack(tracks, value);
        return;
      case "select-online":
        return this.selectTrack(value.list, value.index);
      case "play-selection":
        return this.playSelection(value.list, value.signal);
      case "select-queued":
        if (this.queue.includes(value)) return this.playQueued(value);
        return false;
      case "previous": {
        if (this.queue.length) return this.stepQueue(-1);
        const previous = this.playMode === "shuffle" ? this.history.pop() : undefined;
        const index = previous ?? (this.index - 1 + this.list.length) % this.list.length;
        return this.playTrack(index, { remember: false });
      }
      case "ended":
        if (this.playMode === "repeat-one") return this.playTrack(this.index, { restart: true });
        return this.advance();
      case "next":
        return this.advance();
      case "seek":
        if (Number.isFinite(value) && Number.isFinite(this.audio.duration)) {
          this.audio.currentTime = clamp(value, 0, this.audio.duration);
        }
        return;
      case "volume":
        if (Number.isFinite(value)) {
          this.audio.volume = clamp(value, 0, 1);
          this.saveSettings();
        }
        return;
      case "play-mode":
        if (playModes.includes(value) && this.playMode !== value) {
          this.playMode = value;
          this.history.length = 0;
          this.saveSettings();
        }
        return;
      case "favorite":
      case "unfavorite": {
        const saved = command === "favorite";
        if (value !== undefined && !isTrackIndex(value)) return false;
        if (value === undefined && !this.track.path) return this.saveOnlineFavorite(saved);
        const track = value === undefined ? this.track : tracks[value];
        if (saved) this.favorites.add(track.path);
        else this.favorites.delete(track.path);
        return this.saveSettings();
      }
      case "enqueue": {
        const track = value.list[value.index];
        if (track && !this.queue.some((entry) => trackKey(entry.track) === trackKey(track))) {
          this.queue.push({ ...value, track });
        }
        return;
      }
      case "dequeue":
        this.queue = this.queue.filter((entry) => entry !== value);
        if (this.queueEntry === value) this.queueEntry = null;
        return;
      case "disconnect-online":
        this.queue = this.queue.filter(({ track }) => Boolean(track.path));
        if (!this.queueEntry?.track.path) this.queueEntry = null;
        if (this.list !== tracks) {
          this.execute("pause");
          this.list = tracks;
          this.index = 0;
          this.history.length = 0;
          this.trial = false;
          this.audio.src = this.track.path;
        } else {
          this.playbackRequest += 1;
        }
        return;
      default:
        throw new Error(`Unknown player command: ${command}`);
    }
  }

  async selectTrack(list, index) {
    const played = await this.playTrack(index, { list });
    if (played) this.queueEntry = this.queue.find((entry) => trackKey(entry.track) === trackKey(this.track)) ?? null;
    return played;
  }

  async playTrack(index, { list = this.list, restart = false, remember = true, signal } = {}) {
    if (signal?.aborted) return false;
    const request = ++this.playbackRequest;
    const track = list[index];
    if (this.list !== list || this.index !== index) {
      const source = track.path ? { url: track.path } : await this.resolveOnlineTrack(track.id);
      if (request !== this.playbackRequest || signal?.aborted) return false;
      if (!source.url) {
        const error = new Error("Online audio is unavailable");
        error.catalogError = source.error;
        throw error;
      }
      if (this.list !== list) this.history.length = 0;
      else if (remember && this.playMode === "shuffle") this.history.push(this.index);
      this.list = list;
      this.index = index;
      this.trial = Boolean(source.trial);
      this.audio.src = source.url;
    } else if (restart || this.audio.ended) {
      this.audio.currentTime = 0;
    }

    await this.audio.play();
    return request === this.playbackRequest;
  }

  async playSelection(tracks, signal) {
    const list = [...new Map(tracks.map((track) => [trackKey(track), track])).values()];
    for (let index = 0; index < Math.min(list.length, 5); index += 1) {
      try {
        if (!await this.playTrack(index, { list, signal })) return false;
        this.queue = list.slice(index).map((track, offset) => ({ list, track, index: index + offset }));
        this.queueEntry = this.queue[0];
        return true;
      } catch (error) {
        if (error.catalogError !== "unplayable") throw error;
      }
    }
    throw Object.assign(new Error("No playable track in selection"), { catalogError: "unplayable" });
  }

  stepQueue(direction) {
    const length = this.queue.length;
    const currentIndex = this.queue.indexOf(this.queueEntry);
    const nextIndex = currentIndex === -1 ? (direction > 0 ? 0 : length - 1) : (currentIndex + direction + length) % length;
    return this.playQueued(this.queue[nextIndex]);
  }

  async playQueued(entry) {
    const played = await this.playTrack(entry.index, { list: entry.list, restart: true, remember: false });
    if (played) this.queueEntry = this.queue.includes(entry) ? entry : null;
    return played;
  }

  advance() {
    if (this.queue.length) return this.stepQueue(1);

    let offset = 1;
    if (this.playMode === "shuffle" && this.list.length > 1) {
      offset += Math.floor(Math.random() * (this.list.length - 1));
    }
    const index = (this.index + offset) % this.list.length;
    return this.playTrack(index, { restart: true });
  }
}
