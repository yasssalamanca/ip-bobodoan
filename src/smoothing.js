/**
 * One Euro Filter for low-latency, jitter-free hand landmark smoothing.
 * Based on Casiez et al. (CHI 2012).
 */

function smoothingFactor(te, cutoff) {
  const r = 2 * Math.PI * cutoff * te;
  return r / (r + 1);
}

function exponentialSmoothing(a, x, prevX) {
  return a * x + (1 - a) * prevX;
}

export class OneEuroFilter {
  constructor({ minCutoff = 1.6, beta = 0.015, dCutoff = 1.0 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  filter(x, tSec) {
    if (this.tPrev === null || this.xPrev === null) {
      this.xPrev = x;
      this.dxPrev = 0;
      this.tPrev = tSec;
      return x;
    }

    const te = Math.max(tSec - this.tPrev, 1 / 240);
    this.tPrev = tSec;

    const aD = smoothingFactor(te, this.dCutoff);
    const dx = (x - this.xPrev) / te;
    const dxHat = exponentialSmoothing(aD, dx, this.dxPrev);

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = smoothingFactor(te, cutoff);
    const xHat = exponentialSmoothing(a, x, this.xPrev);

    this.xPrev = xHat;
    this.dxPrev = dxHat;
    return xHat;
  }

  reset() {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }
}

export class HandLandmarkSmoother {
  constructor(options = {}) {
    this.options = options;
    this.handFilters = [];
    this.lastHandCount = 0;
  }

  _ensureHand(index) {
    if (!this.handFilters[index]) {
      const filters = [];
      for (let i = 0; i < 21; i++) {
        filters.push({
          x: new OneEuroFilter(this.options),
          y: new OneEuroFilter(this.options),
        });
      }
      this.handFilters[index] = filters;
    }
    return this.handFilters[index];
  }

  smooth(hands, nowMs) {
    if (!hands || hands.length === 0) {
      if (this.lastHandCount > 0) {
        this.reset();
      }
      return [];
    }

    const tSec = nowMs * 0.001;
    const smoothed = [];

    for (let h = 0; h < hands.length; h++) {
      const landmarks = hands[h];
      const filters = this._ensureHand(h);

      // Reset slot if wrist jumped discontinuously (e.g. hand order swapped)
      const prevWristX = filters[0].x.xPrev;
      const prevWristY = filters[0].y.yPrev;
      if (
        prevWristX !== null &&
        prevWristY !== null &&
        Math.hypot(landmarks[0].x - prevWristX, landmarks[0].y - prevWristY) > 260
      ) {
        for (const f of filters) {
          f.x.reset();
          f.y.reset();
        }
      }

      const out = new Array(landmarks.length);
      for (let i = 0; i < landmarks.length; i++) {
        const lm = landmarks[i];
        out[i] = {
          x: filters[i].x.filter(lm.x, tSec),
          y: filters[i].y.filter(lm.y, tSec),
          z: lm.z || 0,
        };
      }
      smoothed.push(out);
    }

    // Clear unused hand slots
    for (let h = hands.length; h < this.handFilters.length; h++) {
      for (const f of this.handFilters[h]) {
        f.x.reset();
        f.y.reset();
      }
    }

    this.lastHandCount = hands.length;
    return smoothed;
  }

  reset() {
    for (const filters of this.handFilters) {
      for (const f of filters) {
        f.x.reset();
        f.y.reset();
      }
    }
    this.lastHandCount = 0;
  }
}
