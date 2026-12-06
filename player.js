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
    } catch {
      // Playback stays available when the browser disables local storage.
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
      case "unfavorite":
        if (isTrackIndex(value)) {
          const { path } = tracks[value];
          if (command === "favorite") this.favorites.add(path);
          else this.favorites.delete(path);
          this.saveSettings();
        }
        return;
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

  async playTrack(index, { list = this.list, restart = false, remember = true } = {}) {
    const request = ++this.playbackRequest;
    const track = list[index];
    if (this.list !== list || this.index !== index) {
      const source = track.path ? { url: track.path } : await this.resolveOnlineTrack(track.id);
      if (request !== this.playbackRequest) return false;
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
