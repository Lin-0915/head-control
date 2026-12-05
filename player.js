export const tracks = [
  { title: "云层", style: "环境音与铃声", path: "./media/track-1.wav" },
  { title: "晨光", style: "明快琶音", path: "./media/track-2.wav" },
  { title: "夜行", style: "小调旋律与鼓点", path: "./media/track-3.wav" },
];

export class PlaylistPlayer {
  constructor(audio) {
    this.audio = audio;
    this.index = 0;
    this.audio.src = tracks[0].path;
  }

  get track() {
    return tracks[this.index];
  }

  toggle() {
    if (!this.audio.paused) {
      this.audio.pause();
      return Promise.resolve();
    }
    return this.audio.play();
  }

  select(index) {
    if (this.index !== index) {
      this.index = index;
      this.audio.src = this.track.path;
    }
    return this.audio.play();
  }

  nextTrack() {
    return this.select((this.index + 1) % tracks.length);
  }

  previousTrack() {
    return this.select((this.index - 1 + tracks.length) % tracks.length);
  }
}
