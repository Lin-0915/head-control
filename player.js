export const tracks = [
  { title: "云层", style: "环境音与铃声", path: "./media/track-1.wav" },
  { title: "晨光", style: "明快琶音", path: "./media/track-2.wav" },
  { title: "夜行", style: "小调旋律与鼓点", path: "./media/track-3.wav" },
];

const settingsKey = "nod-radio.player";
const playModes = ["sequential", "repeat-one", "shuffle"];
const isTrackIndex = (index) => Number.isInteger(index) && index >= 0 && index < tracks.length;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export class PlaylistPlayer {
  constructor(audio) {
    this.audio = audio;
    this.index = 0;
    this.queue = [];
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
    return tracks[this.index];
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
        return this.audio.play();
      case "pause":
        this.playbackRequest += 1;
        this.audio.pause();
        return;
      case "select":
        if (isTrackIndex(value)) return this.playTrack(value);
        return;
      case "previous": {
        const previous = this.playMode === "shuffle" ? this.history.pop() : undefined;
        const index = previous ?? (this.index - 1 + tracks.length) % tracks.length;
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
      case "enqueue":
        if (isTrackIndex(value) && !this.queue.some((entry) => entry.index === value)) {
          this.queue.push({ index: value });
        }
        return;
      case "dequeue":
        this.queue = this.queue.filter((entry) => entry.index !== value);
        return;
      default:
        throw new Error(`Unknown player command: ${command}`);
    }
  }

  async playTrack(index, { restart = false, remember = true, queued } = {}) {
    const request = ++this.playbackRequest;
    if (this.index !== index) {
      if (remember && this.playMode === "shuffle") this.history.push(this.index);
      this.index = index;
      this.audio.src = this.track.path;
    } else if (restart || this.audio.ended) {
      this.audio.currentTime = 0;
    }

    await this.audio.play();
    if (queued && request === this.playbackRequest) {
      this.queue = this.queue.filter((entry) => entry !== queued);
    }
  }

  advance() {
    const queued = this.queue[0];
    if (queued) return this.playTrack(queued.index, { restart: true, queued });

    let offset = 1;
    if (this.playMode === "shuffle" && tracks.length > 1) {
      offset += Math.floor(Math.random() * (tracks.length - 1));
    }
    const index = (this.index + offset) % tracks.length;
    return this.playTrack(index, { restart: true });
  }
}
