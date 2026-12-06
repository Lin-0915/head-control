const ACTIONS = {
  Thumb_Up: "next",
  Thumb_Down: "previous",
};

const CONFIDENCE = 0.64;
const HOLD_MS = 420;
const RELEASE_MS = 220;

export class HandGestureDetector {
  constructor() {
    this.reset();
  }

  reset() {
    this.candidate = null;
    this.heldSince = null;
    this.lastFrame = null;
    this.neutralSince = null;
    this.latched = false;
  }

  update(category, now) {
    const action = category?.score >= CONFIDENCE && ACTIONS[category.categoryName];
    const info = {
      handLabel: action ? (action === "next" ? "拇指向上" : "拇指向下") : "—",
      confidence: action ? category.score : null,
    };
    if (this.lastFrame !== null && now - this.lastFrame > 450) {
      this.candidate = null;
      this.neutralSince = null;
    }
    this.lastFrame = now;
    if (this.latched) {
      if (action) {
        this.neutralSince = null;
      } else {
        this.neutralSince ??= now;
        if (now - this.neutralSince >= RELEASE_MS) this.reset();
      }
      return { ...info, phase: this.latched ? "hand-release" : "hand-ready" };
    }
    if (!action) {
      this.candidate = null;
      return { ...info, phase: "hand-ready" };
    }
    if (action !== this.candidate) {
      this.candidate = action;
      this.heldSince = now;
    }
    if (now - this.heldSince < HOLD_MS) return { ...info, phase: "hand-hold" };

    this.latched = true;
    return { ...info, phase: "hand-release", action };
  }
}
