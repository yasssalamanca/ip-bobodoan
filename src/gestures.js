/**
 * Geometric hand gesture detection on MediaPipe 21-point hand landmarks.
 * Expects aspect-ratio-correct screen coordinates ({ x, y, z }).
 */

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a, b) {
  return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
}

function cosAngle(a, b, c) {
  const v1x = b.x - a.x;
  const v1y = b.y - a.y;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const len1 = Math.hypot(v1x, v1y);
  const len2 = Math.hypot(v2x, v2y);
  if (len1 < 1e-4 || len2 < 1e-4) return 0;
  return (v1x * v2x + v1y * v2y) / (len1 * len2);
}

function getPalmMetrics(pts) {
  const center = {
    x: (pts[0].x + pts[5].x + pts[9].x + pts[13].x + pts[17].x) / 5,
    y: (pts[0].y + pts[5].y + pts[9].y + pts[13].y + pts[17].y) / 5,
  };
  const palm = Math.max(
    dist(pts[0], pts[9]),
    dist(pts[5], pts[17]) * 1.15,
    24
  );
  return { center, palm };
}

function isFingerExtended(pts, mcp, pip, tip, palm) {
  const wristToTip = dist(pts[0], pts[tip]);
  const wristToPip = dist(pts[0], pts[pip]);
  const mcpToTip = dist(pts[mcp], pts[tip]);
  const mcpToPip = dist(pts[mcp], pts[pip]);
  const straightness = cosAngle(pts[mcp], pts[pip], pts[tip]);

  return (
    wristToTip > wristToPip * 1.12 &&
    mcpToTip > mcpToPip * 1.18 &&
    mcpToTip > palm * 0.52 &&
    straightness > 0.22
  );
}

function isFingerCurled(pts, mcp, pip, tip, palm, center) {
  const wristToTip = dist(pts[0], pts[tip]);
  const wristToPip = dist(pts[0], pts[pip]);
  const mcpToTip = dist(pts[mcp], pts[tip]);
  const tipToCenter = dist(pts[tip], center);
  const straightness = cosAngle(pts[mcp], pts[pip], pts[tip]);

  return (
    wristToTip < wristToPip * 1.08 ||
    mcpToTip < palm * 0.58 ||
    tipToCenter < palm * 0.72 ||
    straightness < 0.15
  );
}

function isThumbsDown(pts) {
  const { center, palm } = getPalmMetrics(pts);

  const indexCurled = isFingerCurled(pts, 5, 6, 8, palm, center);
  const middleCurled = isFingerCurled(pts, 9, 10, 12, palm, center);
  const ringCurled = isFingerCurled(pts, 13, 14, 16, palm, center);
  const pinkyCurled = isFingerCurled(pts, 17, 18, 20, palm, center);

  // Require main fingers tucked in (tolerate slight pinky slack)
  if (!indexCurled || !middleCurled || !ringCurled) return false;
  if (!pinkyCurled && isFingerExtended(pts, 17, 18, 20, palm)) return false;

  // Require fingers tucked near palm (avoids false match with open curved C-hands)
  if (dist(pts[8], center) > palm * 0.85 || dist(pts[12], center) > palm * 0.85) {
    return false;
  }

  const dx = pts[4].x - pts[2].x;
  const dy = pts[4].y - pts[2].y;
  const thumbLen = Math.hypot(dx, dy);

  if (thumbLen < palm * 0.4) return false;
  if (dist(pts[4], pts[6]) < palm * 0.34) return false;
  if (dist(pts[4], center) < palm * 0.6) return false;

  // Thumb pointing predominantly downward (+Y in screen space)
  const downwardRatio = dy / thumbLen;
  return (
    dy > 0 &&
    downwardRatio > 0.58 &&
    pts[4].y > pts[3].y &&
    pts[4].y > pts[5].y
  );
}

function detectTwoHandHeart(hands) {
  if (hands.length < 2) return null;

  for (let i = 0; i < hands.length; i++) {
    for (let j = i + 1; j < hands.length; j++) {
      const a = hands[i];
      const b = hands[j];
      const mA = getPalmMetrics(a);
      const mB = getPalmMetrics(b);
      const avgPalm = (mA.palm + mB.palm) * 0.5;

      // Top arch: index/middle fingertips close together
      const topCandidates = [
        { p1: a[8], p2: b[8], d: dist(a[8], b[8]) },
        { p1: a[12], p2: b[12], d: dist(a[12], b[12]) },
        { p1: a[8], p2: b[12], d: dist(a[8], b[12]) },
        { p1: a[12], p2: b[8], d: dist(a[12], b[8]) },
      ];
      topCandidates.sort((u, v) => u.d - v.d);
      const bestTop = topCandidates[0];

      // Bottom vertex: thumbs meet below the top arch
      const thumbDist = dist(a[4], b[4]);
      if (bestTop.d > avgPalm * 1.1 || thumbDist > avgPalm * 0.95) {
        continue;
      }

      const topMid = midpoint(bestTop.p1, bestTop.p2);
      const thumbMid = midpoint(a[4], b[4]);
      const verticalSpan = thumbMid.y - topMid.y;

      if (verticalSpan < avgPalm * 0.24) continue;

      // Wrists sit on opposite sides framing the heart
      const wristSpan = dist(a[0], b[0]);
      if (wristSpan < thumbDist * 0.85 || wristSpan < avgPalm * 0.9) continue;

      // Fingers shouldn't be collapsed completely into closed fists
      if (
        dist(a[8], mA.center) < mA.palm * 0.42 &&
        dist(b[8], mB.center) < mB.palm * 0.42
      ) {
        continue;
      }

      return {
        origin: midpoint(topMid, thumbMid),
        scale: avgPalm,
      };
    }
  }
  return null;
}

function detectFingerHeart(pts) {
  const { center, palm } = getPalmMetrics(pts);

  // Thumb tip and index tip pinched/crossed closely
  const pinchDist = dist(pts[4], pts[8]);
  if (pinchDist > palm * 0.34) return null;

  // Remaining 3 fingers curled
  const middleCurled = isFingerCurled(pts, 9, 10, 12, palm, center);
  const ringCurled = isFingerCurled(pts, 13, 14, 16, palm, center);
  const pinkyCurled = isFingerCurled(pts, 17, 18, 20, palm, center);
  if (!middleCurled || !ringCurled || !pinkyCurled) return null;

  // Upright hand: pinch is clearly above wrist and above middle knuckle
  if (
    pts[8].y > pts[0].y - palm * 0.55 ||
    pts[4].y > pts[0].y - palm * 0.5 ||
    pts[8].y > pts[10].y - palm * 0.05
  ) {
    return null;
  }

  // Distinguish from a collapsed tight fist
  if (dist(pts[8], center) < palm * 0.65) return null;

  return {
    origin: midpoint(pts[4], pts[8]),
    scale: palm,
  };
}

function detectRockSign(pts) {
  const { center, palm } = getPalmMetrics(pts);

  const indexUp = isFingerExtended(pts, 5, 6, 8, palm);
  const pinkyUp = isFingerExtended(pts, 17, 18, 20, palm);
  const middleCurled = isFingerCurled(pts, 9, 10, 12, palm, center);
  const ringCurled = isFingerCurled(pts, 13, 14, 16, palm, center);

  if (!indexUp || !pinkyUp || !middleCurled || !ringCurled) return null;

  // Horns clearly separated and hand held predominantly upright
  if (dist(pts[8], pts[20]) < palm * 0.52) return null;
  const avgTipY = (pts[8].y + pts[20].y) * 0.5;
  if (avgTipY > pts[0].y - palm * 0.28) return null;

  return {
    indexTip: pts[8],
    pinkyTip: pts[20],
    palmCenter: center,
    palmSize: palm,
  };
}

/**
 * Classifies active gestures from an array of hands (each 21 {x, y, z} landmarks).
 */
export function analyzeHands(hands) {
  const result = {
    rain: false,
    rainOrigins: [],
    love: false,
    loveOrigins: [],
    rock: false,
    rockHands: [],
    primaryGesture: null,
  };

  if (!hands || hands.length === 0) return result;

  // 1. Check two-hand heart first so touching thumbs don't misread as thumbs-down
  const twoHandHeart = detectTwoHandHeart(hands);
  if (twoHandHeart) {
    result.love = true;
    result.loveOrigins.push(twoHandHeart);
  }

  // 2. Check per-hand poses
  for (const pts of hands) {
    if (!twoHandHeart) {
      const fingerHeart = detectFingerHeart(pts);
      if (fingerHeart) {
        result.love = true;
        result.loveOrigins.push(fingerHeart);
      }
    }

    const rock = detectRockSign(pts);
    if (rock) {
      result.rock = true;
      result.rockHands.push(rock);
    }

    if (!twoHandHeart && isThumbsDown(pts)) {
      result.rain = true;
      result.rainOrigins.push({ x: pts[4].x, y: pts[4].y });
    }
  }

  // Priority when multiple hands show different poses: love > rock > rain
  if (result.love) result.primaryGesture = "love";
  else if (result.rock) result.primaryGesture = "rock";
  else if (result.rain) result.primaryGesture = "rain";

  return result;
}

/**
 * Debounces and holds gestures briefly across frames to prevent flickering.
 */
export class GestureStabilizer {
  constructor({ confirmFrames = 3, holdMs = 340 } = {}) {
    this.confirmFrames = confirmFrames;
    this.holdMs = holdMs;
    this.state = {
      rain: { count: 0, lastActiveAt: -Infinity, active: false, origins: [] },
      love: { count: 0, lastActiveAt: -Infinity, active: false, origins: [] },
      rock: { count: 0, lastActiveAt: -Infinity, active: false, hands: [] },
    };
  }

  update(raw, now) {
    this._step("rain", raw.rain, now, "origins", raw.rainOrigins);
    this._step("love", raw.love, now, "origins", raw.loveOrigins);
    this._step("rock", raw.rock, now, "hands", raw.rockHands);

    let primary = null;
    if (this.state.love.active) primary = "love";
    else if (this.state.rock.active) primary = "rock";
    else if (this.state.rain.active) primary = "rain";

    return {
      rain: this.state.rain.active,
      rainOrigins: this.state.rain.origins,
      love: this.state.love.active,
      loveOrigins: this.state.love.origins,
      rock: this.state.rock.active,
      rockHands: this.state.rock.hands,
      primaryGesture: primary,
    };
  }

  _step(key, detected, now, payloadKey, payload) {
    const entry = this.state[key];
    if (detected) {
      entry.count = Math.min(entry.count + 1, this.confirmFrames + 2);
      if (entry.count >= this.confirmFrames) {
        entry.active = true;
        entry.lastActiveAt = now;
        entry[payloadKey] = payload;
      }
    } else {
      entry.count = 0;
      if (entry.active && now - entry.lastActiveAt > this.holdMs) {
        entry.active = false;
        entry[payloadKey] = [];
      }
    }
  }

  reset() {
    for (const key of Object.keys(this.state)) {
      this.state[key].count = 0;
      this.state[key].lastActiveAt = -Infinity;
      this.state[key].active = false;
    }
    this.state.rain.origins = [];
    this.state.love.origins = [];
    this.state.rock.hands = [];
  }
}
