const PITCH_NEUTRAL = 0.02;
const YAW_NEUTRAL = 0.032;
const NOD_THRESHOLD = 0.05;
const SHAKE_THRESHOLD = 0.065;
const SHAKE_OPPOSITE_THRESHOLD = 0.05;
const NEUTRAL_HOLD_MS = 80;
const GESTURE_RETURN_MS = 55;
const COOLDOWN_MS = 850;

export class HeadGestureDetector {
  constructor() {
    this.baseline = null;
    this.reset();
  }

  calibrate(baseline, downDirection) {
    this.baseline = baseline;
    this.downDirection = Math.sign(downDirection);
    this.reset();
  }

  reset() {
    this.cooldownUntil = -Infinity;
    this.clearTracking();
  }

  clearTracking() {
    this.filtered = null;
    this.lastFrameAt = null;
    this.disarm();
  }

  disarm() {
    this.armed = false;
    this.neutralSince = null;
    this.motion = null;
  }

  update(pose, now) {
    if (!this.baseline) return { phase: "uncalibrated" };
    if (!pose) {
      this.clearTracking();
      return { phase: "no-face" };
    }

    const elapsed = now - (this.lastFrameAt ?? now);
    if (elapsed > 400) this.clearTracking();
    const pitch = (pose.pitch - this.baseline.pitch) * this.downDirection;
    const yaw = pose.yaw - this.baseline.yaw;
    if (this.filtered) {
      const weight = 1 - Math.exp(-elapsed / 35);
      this.filtered.pitch += (pitch - this.filtered.pitch) * weight;
      this.filtered.yaw += (yaw - this.filtered.yaw) * weight;
    } else {
      this.filtered = { pitch, yaw };
    }
    this.lastFrameAt = now;
    const { pitch: upDown, yaw: leftRight } = this.filtered;
    const neutral = Math.abs(upDown) <= PITCH_NEUTRAL && Math.abs(leftRight) <= YAW_NEUTRAL;
    const result = (phase, action) => ({ phase, action, pitch: upDown, yaw: leftRight });

    if (now < this.cooldownUntil) return result("cooldown");

    if (!this.armed) {
      if (!neutral) {
        this.neutralSince = null;
        return result("centering");
      }
      this.neutralSince ??= now;
      this.armed = now - this.neutralSince >= NEUTRAL_HOLD_MS;
      return result(this.armed ? "ready" : "centering");
    }

    if (!this.motion) {
      if (Math.abs(leftRight) >= SHAKE_THRESHOLD && Math.abs(upDown) < 0.07) {
        this.motion = { kind: "shake", startedAt: now, side: Math.sign(leftRight) };
      } else if (upDown >= NOD_THRESHOLD && Math.abs(leftRight) <= YAW_NEUTRAL) {
        this.motion = { kind: "nod", startedAt: now };
      } else {
        return result("ready");
      }
    }

    const motion = this.motion;
    const isNod = motion.kind === "nod";
    const tooSlow = now - motion.startedAt > (isNod ? 700 : 1500);
    const mixedMotion = isNod && Math.abs(leftRight) >= 0.065;
    if (tooSlow || mixedMotion) {
      this.disarm();
      return result("centering");
    }

    if (!isNod) {
      // A shake is complete at the opposite side. Returning to neutral rearms it.
      if (leftRight * motion.side > -SHAKE_OPPOSITE_THRESHOLD) {
        return result("shake-across");
      }
      this.disarm();
      this.cooldownUntil = now + COOLDOWN_MS;
      return result("cooldown", "next");
    }

    if (neutral) {
      motion.centeredSince ??= now;
      if (now - motion.centeredSince >= GESTURE_RETURN_MS) {
        this.disarm();
        this.cooldownUntil = now + COOLDOWN_MS;
        return result("cooldown", "previous");
      }
    } else {
      motion.centeredSince = null;
    }
    return result("nod-return");
  }
}
