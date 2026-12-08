// A single mono request, bounded to ten seconds. Keep a little leading audio
// so quiet consonants immediately before the first loud block are retained.
export class VoiceClip {
  constructor(sampleRate, done) {
    this.sampleRate = sampleRate;
    this.done = done;
    this.samples = 0;
    this.speech = 0;
    this.silence = 0;
    this.frames = [];
  }

  push(frame) {
    this.samples += frame.length;
    const power = frame.reduce((sum, sample) => sum + sample * sample, 0) / frame.length;
    const active = power > 0.000081;
    if (active) this.speech += frame.length;
    this.silence = active ? 0 : this.silence + frame.length;
    this.frames.push(frame);
    if (!this.speech) {
      if (this.frames.length > 3) this.frames.shift();
      if (this.samples >= this.sampleRate * 3) this.done(null);
      return;
    }
    if (this.silence >= this.sampleRate * 0.5 || this.samples >= this.sampleRate * 10) {
      this.finish();
    }
  }

  finish() {
    this.done(this.speech >= this.sampleRate * 0.24 ? this.toWav() : null);
  }

  toWav() {
    const tailToTrim = Math.max(0, this.silence - Math.round(this.sampleRate * 0.2));
    const samples = this.frames.reduce((sum, frame) => sum + frame.length, 0) - tailToTrim;
    const count = Math.min(samples, this.sampleRate * 10);
    const bytes = new Uint8Array(44 + count * 2);
    const view = new DataView(bytes.buffer);
    const write = (offset, value) => { bytes.set(new TextEncoder().encode(value), offset); };
    write(0, "RIFF");
    view.setUint32(4, bytes.length - 8, true);
    write(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, this.sampleRate, true);
    view.setUint32(28, this.sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    write(36, "data");
    view.setUint32(40, count * 2, true);
    let index = 0;
    for (const frame of this.frames) {
      for (const sample of frame) {
        if (index === count) return bytes;
        view.setInt16(44 + index * 2, Math.max(-1, Math.min(1, sample)) * 32767, true);
        index += 1;
      }
    }
    return bytes;
  }
}
