/**
 * Orientation-aware, pastel couple-friendly 2D Canvas FX engine & hand skeleton renderer.
 */

const FALLBACK_CONNECTIONS = [
  { start: 0, end: 1 }, { start: 1, end: 2 }, { start: 2, end: 3 }, { start: 3, end: 4 },
  { start: 0, end: 5 }, { start: 5, end: 6 }, { start: 6, end: 7 }, { start: 7, end: 8 },
  { start: 5, end: 9 }, { start: 9, end: 10 }, { start: 10, end: 11 }, { start: 11, end: 12 },
  { start: 9, end: 13 }, { start: 13, end: 14 }, { start: 14, end: 15 }, { start: 15, end: 16 },
  { start: 13, end: 17 }, { start: 0, end: 17 }, { start: 17, end: 18 }, { start: 18, end: 19 },
  { start: 19, end: 20 },
];

const FINGERTIP_INDICES = new Set([0, 4, 8, 12, 16, 20]);

const SKELETON_THEMES = {
  idle: { line: "rgba(255, 255, 255, 0.88)", glow: "rgba(255, 190, 212, 0.36)", accent: "#F28BA8" },
  rain: { line: "rgba(232, 246, 255, 0.90)", glow: "rgba(130, 198, 252, 0.38)", accent: "#7AC2FA" },
  love: { line: "rgba(255, 240, 246, 0.92)", glow: "rgba(244, 114, 152, 0.44)", accent: "#F2668B" },
  sakura: { line: "rgba(255, 245, 249, 0.92)", glow: "rgba(247, 154, 182, 0.42)", accent: "#F58CA8" },
  rock: { line: "rgba(246, 238, 255, 0.92)", glow: "rgba(184, 140, 248, 0.42)", accent: "#B484F5" },
};

const SPARK_COLORS = ["#FFFFFF", "#FFD1E3", "#C79BFF", "#9AD8FF", "#FFE49E"];

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function buildLightningPoints(ax, ay, bx, by, displace, depth = 3) {
  let pts = [
    { x: ax, y: ay },
    { x: bx, y: by },
  ];
  let curDisplace = displace;

  for (let d = 0; d < depth; d++) {
    const next = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const mx = (p1.x + p2.x) * 0.5;
      const my = (p1.y + p2.y) * 0.5;
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const offset = (Math.random() - 0.5) * curDisplace;
      next.push({ x: mx + nx * offset, y: my + ny * offset });
      next.push(p2);
    }
    pts = next;
    curDisplace *= 0.52;
  }
  return pts;
}

export class EffectsEngine {
  constructor(canvas, connections) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: true });
    this.connections = connections && connections.length ? connections : FALLBACK_CONNECTIONS;

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = 1;
    this.worldAngle = 0;
    this.spanW = this.width;
    this.spanH = this.height;

    // Effect intensities (0..1)
    this.rainLevel = 0;
    this.loveLevel = 0;
    this.sakuraLevel = 0;
    this.rockLevel = 0;

    // Particle pools (all stored in gravity-aligned FX world space centered at 0,0)
    this.raindrops = [];
    this.splashes = [];
    this.clouds = [];
    this.hearts = [];
    this.petals = [];
    this.sparks = [];
    this.bolts = [];

    // Timers
    this.wasLoveActive = false;
    this.loveSpawnAcc = 0;
    this.sakuraSparkAcc = 0;
    this.rockSparkAcc = 0;
    this.lastBoltRefresh = 0;
    this.elapsed = 0;

    this.resize(this.width, this.height);
  }

  _updateSpans() {
    const c = Math.abs(Math.cos(this.worldAngle));
    const s = Math.abs(Math.sin(this.worldAngle));
    this.spanW = this.width * c + this.height * s + 40;
    this.spanH = this.width * s + this.height * c + 40;
  }

  setWorldAngle(angle) {
    if (Math.abs(angle - this.worldAngle) < 0.002) return;
    this.worldAngle = angle;
    const prevSpanW = this.spanW;
    const prevSpanH = this.spanH;
    this._updateSpans();

    // Gently reposition cloud anchors if orientation span changed noticeably
    if (Math.abs(this.spanW - prevSpanW) > 60 || Math.abs(this.spanH - prevSpanH) > 60) {
      this._initClouds();
    }
  }

  screenToWorld(sx, sy) {
    const dx = sx - this.width * 0.5;
    const dy = sy - this.height * 0.5;
    const c = Math.cos(this.worldAngle);
    const s = Math.sin(this.worldAngle);
    return {
      x: dx * c + dy * s,
      y: -dx * s + dy * c,
    };
  }

  resize(width, height) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this._updateSpans();
    this._initClouds();
    this._initRaindrops();
    this._initPetals();
  }

  _initClouds() {
    this.clouds = [];
    const puffCount = Math.max(11, Math.ceil(this.spanW / 46));
    const halfW = this.spanW * 0.5;
    for (let i = 0; i < puffCount; i++) {
      const t = i / Math.max(1, puffCount - 1);
      const baseX = lerp(-halfW - 50, halfW + 50, t);
      this.clouds.push({
        baseX,
        x: baseX,
        yOffset: rand(14, 58),
        radius: rand(52, 90),
        driftAmp: rand(10, 24),
        driftSpeed: rand(0.35, 0.7),
        phase: rand(0, Math.PI * 2),
        shade: rand(0.88, 1.0),
      });
    }
  }

  _initRaindrops() {
    const dropCount = clamp(Math.round((this.spanW * this.spanH) / 3400), 115, 230);
    const halfW = this.spanW * 0.5;
    const halfH = this.spanH * 0.5;
    this.raindrops = [];
    for (let i = 0; i < dropCount; i++) {
      const layer = Math.random();
      this.raindrops.push({
        x: rand(-halfW - 30, halfW + 30),
        y: rand(-halfH, halfH),
        len: lerp(14, 34, layer),
        speed: lerp(620, 1200, layer),
        wind: lerp(-24, -52, layer),
        alpha: lerp(0.24, 0.64, layer),
        width: lerp(0.95, 1.85, layer),
      });
    }
  }

  _initPetals() {
    const petalCount = clamp(Math.round((this.spanW * this.spanH) / 14000), 34, 68);
    const halfW = this.spanW * 0.5;
    const halfH = this.spanH * 0.5;
    this.petals = [];
    for (let i = 0; i < petalCount; i++) {
      this.petals.push({
        x: rand(-halfW, halfW),
        y: rand(-halfH - 40, halfH),
        size: rand(7, 14),
        speedY: rand(78, 155),
        swayAmp: rand(26, 58),
        swayFreq: rand(1.3, 2.5),
        phase: rand(0, Math.PI * 2),
        rot: rand(0, Math.PI * 2),
        rotSpeed: rand(-2.2, 2.2),
        flipPhase: rand(0, Math.PI * 2),
        flipSpeed: rand(2.2, 4.2),
        variant: Math.random(),
      });
    }
  }

  _spawnHeart(fx, fy, burst = false) {
    if (this.hearts.length >= 100) {
      this.hearts.shift();
    }
    const speedBoost = burst ? rand(1.15, 1.55) : 1;
    this.hearts.push({
      x: fx + rand(-18, 18),
      y: fy + rand(-10, 10),
      vx: rand(-54, 54) * speedBoost,
      vy: rand(-160, -98) * speedBoost,
      size: rand(13, 26),
      alpha: 1,
      age: 0,
      maxAge: rand(2.1, 3.1),
      swayAmp: rand(14, 32),
      swayFreq: rand(2.0, 3.5),
      phase: rand(0, Math.PI * 2),
      tilt: rand(-0.22, 0.22),
      tone: Math.random(),
    });
  }

  _spawnSpark(fx, fy, options = {}) {
    if (this.sparks.length >= 130) {
      this.sparks.shift();
    }
    const {
      isStar = false,
      color = SPARK_COLORS[Math.floor(Math.random() * SPARK_COLORS.length)],
      gravity = 85,
      speedMin = 65,
      speedMax = 210,
      sizeMin = 2.0,
      sizeMax = 8.0,
    } = options;

    const angle = rand(-Math.PI * 0.95, -Math.PI * 0.05) + rand(-0.55, 0.55);
    const speed = rand(speedMin, speedMax);
    this.sparks.push({
      x: fx,
      y: fy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - rand(18, 55),
      gravity,
      size: rand(sizeMin, sizeMax),
      age: 0,
      maxAge: rand(0.48, 0.95),
      color,
      isStar,
      rotation: rand(0, Math.PI),
      spin: rand(-4.5, 4.5),
    });
  }

  _rebuildLightningBolts(worldRockHands) {
    this.bolts = [];
    if (!worldRockHands || worldRockHands.length === 0) return;

    for (const hand of worldRockHands) {
      const { indexTip, pinkyTip, palmSize } = hand;
      this.bolts.push({
        pts: buildLightningPoints(
          indexTip.x,
          indexTip.y,
          pinkyTip.x,
          pinkyTip.y,
          Math.max(20, palmSize * 0.25),
          3
        ),
        width: 2.0,
        color: "#FFFFFF",
        glow: "#C28CFF",
      });

      for (const tip of [indexTip, pinkyTip]) {
        for (let f = 0; f < 2; f++) {
          const ang = -Math.PI * 0.5 + rand(-1.05, 1.05);
          const len = rand(palmSize * 0.34, palmSize * 0.74);
          const ex = tip.x + Math.cos(ang) * len;
          const ey = tip.y + Math.sin(ang) * len;
          this.bolts.push({
            pts: buildLightningPoints(tip.x, tip.y, ex, ey, len * 0.28, 3),
            width: 1.5,
            color: "#FFFFFF",
            glow: f === 0 ? "#FF8CB8" : "#87D2FF",
          });
        }
      }
    }

    // Bridge lightning across 2..4 hands doing Rock sign (couple synergy!)
    if (worldRockHands.length >= 2) {
      const sorted = [...worldRockHands].sort((a, b) => a.indexTip.x - b.indexTip.x);
      for (let i = 0; i < sorted.length - 1; i++) {
        const p1 = sorted[i].indexTip;
        const p2 = sorted[i + 1].indexTip;
        const d = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        this.bolts.push({
          pts: buildLightningPoints(
            p1.x,
            p1.y,
            p2.x,
            p2.y,
            clamp(d * 0.18, 22, 68),
            4
          ),
          width: 2.3,
          color: "#FFFFFF",
          glow: "#F27BA5",
        });
      }
    }
  }

  update(dt, now, gestures) {
    const safeDt = Math.min(dt, 0.05);
    this.elapsed += safeDt;

    const halfW = this.spanW * 0.5;
    const halfH = this.spanH * 0.5;

    // Smooth intensity transitions
    this.rainLevel = clamp(
      this.rainLevel + (gestures.rain ? safeDt * 3.2 : -safeDt * 1.15),
      0,
      1
    );
    this.loveLevel = clamp(
      this.loveLevel + (gestures.love ? safeDt * 4.5 : -safeDt * 1.8),
      0,
      1
    );
    this.sakuraLevel = clamp(
      this.sakuraLevel + (gestures.sakura ? safeDt * 3.6 : -safeDt * 1.35),
      0,
      1
    );
    this.rockLevel = clamp(
      this.rockLevel + (gestures.rock ? safeDt * 4.8 : -safeDt * 2.2),
      0,
      1
    );

    // Rain clouds & falling raindrops in gravity-aligned FX world space
    if (this.rainLevel > 0.01) {
      for (const cloud of this.clouds) {
        cloud.x =
          cloud.baseX +
          Math.sin(this.elapsed * cloud.driftSpeed + cloud.phase) * cloud.driftAmp;
      }

      for (const drop of this.raindrops) {
        drop.x += drop.wind * safeDt;
        drop.y += drop.speed * safeDt;
        if (drop.y > halfH + drop.len) {
          if (Math.random() < 0.28 && this.splashes.length < 44) {
            this.splashes.push({
              x: clamp(drop.x, -halfW + 12, halfW - 12),
              y: halfH - rand(10, 24),
              r: rand(1.5, 3),
              maxR: rand(8, 16),
              alpha: 0.48,
            });
          }
          drop.y = -halfH + rand(-30, 32);
          drop.x = rand(-halfW - 20, halfW + 40);
        }
        if (drop.x < -halfW - 40) drop.x = halfW + 25;
      }
    }

    for (let i = this.splashes.length - 1; i >= 0; i--) {
      const s = this.splashes[i];
      s.r += safeDt * 38;
      s.alpha -= safeDt * 1.3;
      if (s.alpha <= 0 || s.r >= s.maxR) {
        this.splashes.splice(i, 1);
      }
    }

    // Floating Love hearts in world space
    if (gestures.love) {
      const worldOrigins =
        gestures.loveOrigins && gestures.loveOrigins.length
          ? gestures.loveOrigins.map((item) => this.screenToWorld(item.origin.x, item.origin.y))
          : [{ x: 0, y: halfH * 0.14 }];

      if (!this.wasLoveActive) {
        for (const origin of worldOrigins) {
          for (let k = 0; k < 6; k++) {
            this._spawnHeart(origin.x, origin.y, true);
          }
        }
      }

      this.loveSpawnAcc += safeDt * 17;
      while (this.loveSpawnAcc >= 1) {
        this.loveSpawnAcc -= 1;
        const target = worldOrigins[Math.floor(Math.random() * worldOrigins.length)];
        this._spawnHeart(target.x, target.y, false);
      }
    } else {
      this.loveSpawnAcc = 0;
    }
    this.wasLoveActive = gestures.love;

    for (let i = this.hearts.length - 1; i >= 0; i--) {
      const h = this.hearts[i];
      h.age += safeDt;
      if (h.age >= h.maxAge || h.y < -halfH - 55) {
        this.hearts.splice(i, 1);
        continue;
      }
      h.vx *= Math.pow(0.18, safeDt);
      h.vy = lerp(h.vy, -135, safeDt * 1.6);
      const sway = Math.sin(h.age * h.swayFreq + h.phase) * h.swayAmp;
      h.x += (h.vx + sway) * safeDt;
      h.y += h.vy * safeDt;

      const fadeProgress = h.age / h.maxAge;
      h.alpha = fadeProgress > 0.65 ? clamp(1 - (fadeProgress - 0.65) / 0.35, 0, 1) : 1;
    }

    // Sakura petals & fingertip sparkles (✌️)
    if (this.sakuraLevel > 0.01) {
      for (const p of this.petals) {
        p.y += p.speedY * safeDt;
        p.x += Math.sin(this.elapsed * p.swayFreq + p.phase) * p.swayAmp * safeDt;
        p.rot += p.rotSpeed * safeDt;
        p.flipPhase += p.flipSpeed * safeDt;
        if (p.y > halfH + 30) {
          p.y = -halfH - rand(12, 48);
          p.x = rand(-halfW, halfW);
        }
        if (p.x < -halfW - 25) p.x = halfW + 20;
        if (p.x > halfW + 25) p.x = -halfW - 20;
      }
    }

    if (gestures.sakura) {
      const sakuraHands =
        gestures.sakuraHands && gestures.sakuraHands.length
          ? gestures.sakuraHands.map((hand) => ({
              indexTip: this.screenToWorld(hand.indexTip.x, hand.indexTip.y),
              middleTip: this.screenToWorld(hand.middleTip.x, hand.middleTip.y),
            }))
          : [
              {
                indexTip: { x: -24, y: 0 },
                middleTip: { x: 24, y: 0 },
              },
            ];

      this.sakuraSparkAcc += safeDt * 18;
      while (this.sakuraSparkAcc >= 1) {
        this.sakuraSparkAcc -= 1;
        const h = sakuraHands[Math.floor(Math.random() * sakuraHands.length)];
        const tip = Math.random() < 0.5 ? h.indexTip : h.middleTip;
        this._spawnSpark(tip.x + rand(-8, 8), tip.y + rand(-8, 8), {
          isStar: true,
          color: Math.random() < 0.55 ? "#FFFFFF" : "#FFACC7",
          gravity: -25,
          speedMin: 25,
          speedMax: 80,
          sizeMin: 4,
          sizeMax: 8.5,
        });
      }
    } else {
      this.sakuraSparkAcc = 0;
    }

    // Rock electric arcs & pastel neon sparks (🤘)
    if (gestures.rock) {
      const worldRockHands =
        gestures.rockHands && gestures.rockHands.length
          ? gestures.rockHands.map((hand) => ({
              indexTip: this.screenToWorld(hand.indexTip.x, hand.indexTip.y),
              pinkyTip: this.screenToWorld(hand.pinkyTip.x, hand.pinkyTip.y),
              palmSize: hand.palmSize,
            }))
          : [
              {
                indexTip: { x: -45, y: -15 },
                pinkyTip: { x: 45, y: -10 },
                palmSize: 105,
              },
            ];

      if (now - this.lastBoltRefresh > 48) {
        this.lastBoltRefresh = now;
        this._rebuildLightningBolts(worldRockHands);
      }

      this.rockSparkAcc += safeDt * 34;
      while (this.rockSparkAcc >= 1) {
        this.rockSparkAcc -= 1;
        const hand = worldRockHands[Math.floor(Math.random() * worldRockHands.length)];
        const tip = Math.random() < 0.5 ? hand.indexTip : hand.pinkyTip;
        this._spawnSpark(tip.x + rand(-4, 4), tip.y + rand(-4, 4), {
          isStar: Math.random() < 0.45,
        });
      }
    } else {
      this.rockSparkAcc = 0;
      if (this.rockLevel <= 0.02) {
        this.bolts = [];
      }
    }

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.age += safeDt;
      if (sp.age >= sp.maxAge) {
        this.sparks.splice(i, 1);
        continue;
      }
      sp.vx *= Math.pow(0.25, safeDt);
      sp.vy += sp.gravity * safeDt;
      sp.x += sp.vx * safeDt;
      sp.y += sp.vy * safeDt;
      sp.rotation += sp.spin * safeDt;
    }
  }

  render(hands, gestures, showSkeleton) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // 1. Subtle screen-wide pastel mood tints
    this._drawAtmosphericOverlays(ctx);

    // 2. Hand Poly / Skeleton overlay directly on screen-space finger landmarks
    if (showSkeleton && hands && hands.length > 0) {
      const themeKey = gestures.primaryGesture || "idle";
      const theme = SKELETON_THEMES[themeKey] || SKELETON_THEMES.idle;
      for (const pts of hands) {
        this._drawHandSkeleton(ctx, pts, theme);
      }
    }

    // 3. All gravity-aligned effects rotated to follow camera/phone orientation!
    ctx.save();
    ctx.translate(this.width * 0.5, this.height * 0.5);
    ctx.rotate(this.worldAngle);

    if (this.rainLevel > 0.01) {
      this._drawRain(ctx);
    }

    if (this.sakuraLevel > 0.01) {
      this._drawSakuraPetals(ctx);
    }

    if (this.rockLevel > 0.01 || this.sparks.length > 0) {
      this._drawRockAndSparks(ctx, gestures);
    }

    if (this.hearts.length > 0) {
      this._drawHearts(ctx);
    }

    ctx.restore();
  }

  _drawAtmosphericOverlays(ctx) {
    if (this.rainLevel > 0.01) {
      ctx.fillStyle = `rgba(38, 66, 98, ${(0.24 * this.rainLevel).toFixed(3)})`;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    if (this.sakuraLevel > 0.01) {
      ctx.fillStyle = `rgba(255, 206, 224, ${(0.12 * this.sakuraLevel).toFixed(3)})`;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    if (this.rockLevel > 0.01) {
      const cx = this.width * 0.5;
      const cy = this.height * 0.5;
      const r = Math.hypot(cx, cy);
      const grad = ctx.createRadialGradient(cx, cy, r * 0.25, cx, cy, r);
      grad.addColorStop(0, "rgba(44, 18, 64, 0.04)");
      grad.addColorStop(1, `rgba(24, 10, 42, ${(0.34 * this.rockLevel).toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, this.width, this.height);
    }
  }

  _drawHandSkeleton(ctx, pts, theme) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    ctx.strokeStyle = theme.glow;
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (const { start, end } of this.connections) {
      const a = pts[start];
      const b = pts[end];
      if (!a || !b) continue;
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();

    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    for (const { start, end } of this.connections) {
      const a = pts[start];
      const b = pts[end];
      if (!a || !b) continue;
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const isMajor = FINGERTIP_INDICES.has(i);
      const radius = isMajor ? 4.2 : 2.5;

      if (isMajor) {
        ctx.fillStyle = theme.glow;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius + 3.4, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = isMajor ? 1.5 : 1.05;
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawRain(ctx) {
    ctx.save();
    const halfH = this.spanH * 0.5;

    ctx.lineCap = "round";
    for (const drop of this.raindrops) {
      const alpha = drop.alpha * this.rainLevel;
      if (alpha <= 0.01) continue;

      const tailX = drop.x - drop.wind * 0.025;
      const tailY = drop.y - drop.len;

      const grad = ctx.createLinearGradient(tailX, tailY, drop.x, drop.y);
      grad.addColorStop(0, "rgba(220, 240, 255, 0)");
      grad.addColorStop(1, `rgba(235, 246, 255, ${alpha.toFixed(3)})`);

      ctx.strokeStyle = grad;
      ctx.lineWidth = drop.width;
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(drop.x, drop.y);
      ctx.stroke();
    }

    for (const s of this.splashes) {
      ctx.strokeStyle = `rgba(225, 244, 255, ${(s.alpha * this.rainLevel).toFixed(3)})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(s.x, s.y, s.r, s.r * 0.36, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Soft pastel cloud puffs anchored along the physical top edge (-halfH)
    ctx.globalAlpha = this.rainLevel * 0.94;
    for (const cloud of this.clouds) {
      const cy = -halfH + cloud.yOffset;
      const grad = ctx.createRadialGradient(
        cloud.x,
        cy - cloud.radius * 0.2,
        cloud.radius * 0.12,
        cloud.x,
        cy,
        cloud.radius
      );
      const topTone = Math.round(244 * cloud.shade);
      const midTone = Math.round(202 * cloud.shade);
      grad.addColorStop(0, `rgba(${topTone}, ${Math.min(255, topTone + 3)}, 255, 0.9)`);
      grad.addColorStop(0.55, `rgba(${midTone}, ${midTone + 6}, ${midTone + 16}, 0.6)`);
      grad.addColorStop(1, "rgba(160, 175, 195, 0)");

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cloud.x, cy, cloud.radius, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  _drawSakuraPetals(ctx) {
    ctx.save();
    ctx.globalAlpha = this.sakuraLevel * 0.92;

    for (const p of this.petals) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      const flip = 0.45 + 0.55 * Math.abs(Math.cos(p.flipPhase));
      ctx.scale(1, flip);

      const r = p.size;
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.85);
      ctx.bezierCurveTo(r * 0.9, -r * 0.35, r * 0.75, r * 0.85, 0, r * 0.95);
      ctx.bezierCurveTo(-r * 0.75, r * 0.85, -r * 0.9, -r * 0.35, 0, -r * 0.85);
      ctx.closePath();

      const grad = ctx.createLinearGradient(0, -r, 0, r);
      if (p.variant < 0.45) {
        grad.addColorStop(0, "#FFFFFF");
        grad.addColorStop(1, "#FFBAD1");
      } else {
        grad.addColorStop(0, "#FFE5EE");
        grad.addColorStop(1, "#F78CAE");
      }
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  _drawHearts(ctx) {
    ctx.save();
    for (const h of this.hearts) {
      const pop = clamp(h.age / 0.22, 0, 1);
      const scale = pop < 1 ? 0.25 + 0.75 * (1 - Math.pow(1 - pop, 3)) : 1;
      const wobble = Math.sin(h.age * 3.2 + h.phase) * 0.1;

      ctx.save();
      ctx.translate(h.x, h.y);
      ctx.rotate(h.tilt + wobble);
      ctx.scale(scale, scale);
      ctx.globalAlpha = h.alpha;

      const s = h.size;
      const glow = ctx.createRadialGradient(0, -s * 0.1, s * 0.1, 0, 0, s * 1.45);
      glow.addColorStop(0, "rgba(255, 118, 156, 0.36)");
      glow.addColorStop(1, "rgba(255, 118, 156, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, s * 1.45, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(0, s * 0.42);
      ctx.bezierCurveTo(-s * 0.95, -s * 0.18, -s * 0.88, -s * 0.95, 0, -s * 0.42);
      ctx.bezierCurveTo(s * 0.88, -s * 0.95, s * 0.95, -s * 0.18, 0, s * 0.42);
      ctx.closePath();

      const grad = ctx.createRadialGradient(-s * 0.24, -s * 0.35, s * 0.08, 0, 0, s * 1.05);
      if (h.tone < 0.5) {
        grad.addColorStop(0, "#FFC2D4");
        grad.addColorStop(0.45, "#FF5D8F");
        grad.addColorStop(1, "#D6285E");
      } else {
        grad.addColorStop(0, "#FFA6C1");
        grad.addColorStop(0.45, "#FF386B");
        grad.addColorStop(1, "#C21448");
      }
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.fillStyle = "rgba(255, 255, 255, 0.44)";
      ctx.beginPath();
      ctx.ellipse(-s * 0.28, -s * 0.36, s * 0.16, s * 0.09, -0.55, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
    ctx.restore();
  }

  _drawRockAndSparks(ctx, gestures) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    if (gestures.rock && this.rockLevel > 0.05) {
      const worldRockHands =
        gestures.rockHands && gestures.rockHands.length
          ? gestures.rockHands.map((hand) => ({
              indexTip: this.screenToWorld(hand.indexTip.x, hand.indexTip.y),
              pinkyTip: this.screenToWorld(hand.pinkyTip.x, hand.pinkyTip.y),
            }))
          : [
              {
                indexTip: { x: -45, y: -15 },
                pinkyTip: { x: 45, y: -10 },
              },
            ];

      for (const hand of worldRockHands) {
        for (const tip of [hand.indexTip, hand.pinkyTip]) {
          const orbR = 30;
          const grad = ctx.createRadialGradient(tip.x, tip.y, 1, tip.x, tip.y, orbR);
          grad.addColorStop(0, `rgba(255, 255, 255, ${(0.9 * this.rockLevel).toFixed(3)})`);
          grad.addColorStop(0.32, `rgba(255, 166, 206, ${(0.64 * this.rockLevel).toFixed(3)})`);
          grad.addColorStop(0.72, `rgba(186, 134, 255, ${(0.32 * this.rockLevel).toFixed(3)})`);
          grad.addColorStop(1, "rgba(186, 134, 255, 0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(tip.x, tip.y, orbR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    if (this.rockLevel > 0.05 && this.bolts.length > 0) {
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      for (const bolt of this.bolts) {
        if (bolt.pts.length < 2) continue;

        ctx.beginPath();
        ctx.moveTo(bolt.pts[0].x, bolt.pts[0].y);
        for (let i = 1; i < bolt.pts.length; i++) {
          ctx.lineTo(bolt.pts[i].x, bolt.pts[i].y);
        }

        ctx.globalAlpha = 0.56 * this.rockLevel;
        ctx.strokeStyle = bolt.glow;
        ctx.lineWidth = bolt.width * 3.4;
        ctx.stroke();

        ctx.globalAlpha = 0.96 * this.rockLevel;
        ctx.strokeStyle = bolt.color;
        ctx.lineWidth = bolt.width;
        ctx.stroke();
      }
    }

    for (const sp of this.sparks) {
      const life = 1 - sp.age / sp.maxAge;
      ctx.globalAlpha = clamp(life, 0, 1);

      if (sp.isStar) {
        ctx.save();
        ctx.translate(sp.x, sp.y);
        ctx.rotate(sp.rotation);
        const r = sp.size;
        const inner = r * 0.28;
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const rad = k % 2 === 0 ? r : inner;
          const ang = (k * Math.PI) / 4;
          const px = Math.cos(ang) * rad;
          const py = Math.sin(ang) * rad;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else {
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }
}
