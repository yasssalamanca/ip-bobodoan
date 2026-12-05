/**
 * High-FPS 2D Canvas FX engine & clean iOS-inspired hand skeleton renderer.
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
  idle: { line: "rgba(100, 210, 255, 0.72)", glow: "rgba(100, 210, 255, 0.22)", accent: "#64D2FF" },
  rain: { line: "rgba(90, 200, 250, 0.84)", glow: "rgba(90, 200, 250, 0.30)", accent: "#5AC8FA" },
  love: { line: "rgba(255, 90, 130, 0.86)", glow: "rgba(255, 55, 95, 0.32)", accent: "#FF375F" },
  rock: { line: "rgba(191, 90, 242, 0.88)", glow: "rgba(191, 90, 242, 0.36)", accent: "#BF5AF2" },
};

const SPARK_COLORS = ["#64D2FF", "#BF5AF2", "#FFD60A", "#FF375F", "#FFFFFF"];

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

    // Effect intensities (0..1)
    this.rainLevel = 0;
    this.loveLevel = 0;
    this.rockLevel = 0;

    // Particle pools
    this.raindrops = [];
    this.splashes = [];
    this.clouds = [];
    this.hearts = [];
    this.sparks = [];
    this.bolts = [];

    // Timers
    this.wasLoveActive = false;
    this.loveSpawnAcc = 0;
    this.rockSparkAcc = 0;
    this.lastBoltRefresh = 0;
    this.elapsed = 0;

    this.resize(this.width, this.height);
  }

  resize(width, height) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this._initRainScene();
  }

  _initRainScene() {
    // Cloud puffs across the top of the screen
    this.clouds = [];
    const puffCount = Math.max(10, Math.ceil(this.width / 44));
    for (let i = 0; i < puffCount; i++) {
      const t = i / Math.max(1, puffCount - 1);
      const baseX = t * (this.width + 120) - 60;
      const radius = rand(52, 92);
      this.clouds.push({
        baseX,
        x: baseX,
        y: rand(12, 58),
        radius,
        driftAmp: rand(10, 26),
        driftSpeed: rand(0.35, 0.7),
        phase: rand(0, Math.PI * 2),
        shade: rand(0.84, 1.0),
      });
    }

    // Raindrops distributed across screen
    const dropCount = clamp(Math.round((this.width * this.height) / 3600), 110, 220);
    this.raindrops = [];
    for (let i = 0; i < dropCount; i++) {
      const layer = Math.random(); // 0 = far, 1 = near
      this.raindrops.push({
        x: rand(-40, this.width + 40),
        y: rand(0, this.height),
        len: lerp(14, 34, layer),
        speed: lerp(620, 1220, layer),
        wind: lerp(-28, -56, layer),
        alpha: lerp(0.22, 0.62, layer),
        width: lerp(0.9, 1.85, layer),
      });
    }
  }

  _spawnHeart(x, y, burst = false) {
    if (this.hearts.length >= 95) {
      this.hearts.shift();
    }
    const speedBoost = burst ? rand(1.15, 1.6) : 1;
    this.hearts.push({
      x: x + rand(-18, 18),
      y: y + rand(-10, 10),
      vx: rand(-52, 52) * speedBoost,
      vy: rand(-155, -95) * speedBoost,
      size: rand(13, 27),
      alpha: 1,
      age: 0,
      maxAge: rand(2.1, 3.1),
      swayAmp: rand(14, 34),
      swayFreq: rand(2.0, 3.6),
      phase: rand(0, Math.PI * 2),
      tilt: rand(-0.22, 0.22),
      hueShift: rand(-10, 12),
    });
  }

  _spawnSpark(x, y, isStar = false) {
    if (this.sparks.length >= 120) {
      this.sparks.shift();
    }
    const angle = rand(-Math.PI * 0.95, -Math.PI * 0.05) + rand(-0.5, 0.5);
    const speed = isStar ? rand(65, 170) : rand(90, 250);
    this.sparks.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - rand(20, 60),
      size: isStar ? rand(4.5, 9) : rand(1.8, 3.6),
      age: 0,
      maxAge: rand(0.45, 0.95),
      color: SPARK_COLORS[Math.floor(Math.random() * SPARK_COLORS.length)],
      isStar,
      rotation: rand(0, Math.PI),
      spin: rand(-5, 5),
    });
  }

  _rebuildLightningBolts(rockHands) {
    this.bolts = [];
    if (!rockHands || rockHands.length === 0) return;

    for (const hand of rockHands) {
      const { indexTip, pinkyTip, palmSize } = hand;
      // Arc between index and pinky horns
      this.bolts.push({
        pts: buildLightningPoints(
          indexTip.x,
          indexTip.y,
          pinkyTip.x,
          pinkyTip.y,
          Math.max(22, palmSize * 0.26),
          3
        ),
        width: 2.0,
        color: "#8BE9FD",
        glow: "#BF5AF2",
      });

      // Short crackling corona bolts radiating from each horn tip
      for (const tip of [indexTip, pinkyTip]) {
        const forks = 2;
        for (let f = 0; f < forks; f++) {
          const ang = -Math.PI * 0.5 + rand(-1.05, 1.05);
          const len = rand(palmSize * 0.35, palmSize * 0.78);
          const ex = tip.x + Math.cos(ang) * len;
          const ey = tip.y + Math.sin(ang) * len;
          this.bolts.push({
            pts: buildLightningPoints(tip.x, tip.y, ex, ey, len * 0.28, 3),
            width: 1.5,
            color: "#FFFFFF",
            glow: "#64D2FF",
          });
        }
      }
    }

    // Two hands doing rock sign -> lightning bridge between them!
    if (rockHands.length >= 2) {
      const a = rockHands[0];
      const b = rockHands[1];
      const p1 = a.indexTip;
      const p2 = b.indexTip;
      const d = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      this.bolts.push({
        pts: buildLightningPoints(
          p1.x,
          p1.y,
          p2.x,
          p2.y,
          clamp(d * 0.18, 22, 72),
          4
        ),
        width: 2.4,
        color: "#FFFFFF",
        glow: "#BF5AF2",
      });
    }
  }

  update(dt, now, gestures) {
    const safeDt = Math.min(dt, 0.05);
    this.elapsed += safeDt;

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
    this.rockLevel = clamp(
      this.rockLevel + (gestures.rock ? safeDt * 4.8 : -safeDt * 2.2),
      0,
      1
    );

    // Update rain drops & clouds
    if (this.rainLevel > 0.01) {
      for (const cloud of this.clouds) {
        cloud.x =
          cloud.baseX +
          Math.sin(this.elapsed * cloud.driftSpeed + cloud.phase) * cloud.driftAmp;
      }

      for (const drop of this.raindrops) {
        drop.x += drop.wind * safeDt;
        drop.y += drop.speed * safeDt;
        if (drop.y > this.height + drop.len) {
          if (Math.random() < 0.28 && this.splashes.length < 40) {
            this.splashes.push({
              x: clamp(drop.x, 12, this.width - 12),
              y: this.height - rand(6, 18),
              r: rand(1.5, 3),
              maxR: rand(8, 16),
              alpha: 0.45,
            });
          }
          drop.y = rand(-40, 28);
          drop.x = rand(-30, this.width + 50);
        }
        if (drop.x < -60) drop.x = this.width + 40;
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

    // Spawn floating hearts from hand origin(s)
    if (gestures.love) {
      const origins =
        gestures.loveOrigins && gestures.loveOrigins.length
          ? gestures.loveOrigins
          : [{ origin: { x: this.width * 0.5, y: this.height * 0.56 } }];

      if (!this.wasLoveActive) {
        for (const item of origins) {
          for (let k = 0; k < 6; k++) {
            this._spawnHeart(item.origin.x, item.origin.y, true);
          }
        }
      }

      this.loveSpawnAcc += safeDt * 16;
      while (this.loveSpawnAcc >= 1) {
        this.loveSpawnAcc -= 1;
        const target = origins[Math.floor(Math.random() * origins.length)];
        this._spawnHeart(target.origin.x, target.origin.y, false);
      }
    } else {
      this.loveSpawnAcc = 0;
    }
    this.wasLoveActive = gestures.love;

    // Update hearts (floating upward with gentle sway)
    for (let i = this.hearts.length - 1; i >= 0; i--) {
      const h = this.hearts[i];
      h.age += safeDt;
      if (h.age >= h.maxAge || h.y < -60) {
        this.hearts.splice(i, 1);
        continue;
      }
      // Dampen initial burst horizontal spread into smooth float
      h.vx *= Math.pow(0.18, safeDt);
      h.vy = lerp(h.vy, -135, safeDt * 1.6);
      const sway = Math.sin(h.age * h.swayFreq + h.phase) * h.swayAmp;
      h.x += (h.vx + sway) * safeDt;
      h.y += h.vy * safeDt;

      const fadeProgress = h.age / h.maxAge;
      h.alpha = fadeProgress > 0.65 ? clamp(1 - (fadeProgress - 0.65) / 0.35, 0, 1) : 1;
    }

    // Rock electric arcs & sparks
    if (gestures.rock) {
      const rockHands =
        gestures.rockHands && gestures.rockHands.length
          ? gestures.rockHands
          : [
              {
                indexTip: { x: this.width * 0.42, y: this.height * 0.46 },
                pinkyTip: { x: this.width * 0.58, y: this.height * 0.48 },
                palmCenter: { x: this.width * 0.5, y: this.height * 0.58 },
                palmSize: 110,
              },
            ];

      if (now - this.lastBoltRefresh > 48) {
        this.lastBoltRefresh = now;
        this._rebuildLightningBolts(rockHands);
      }

      this.rockSparkAcc += safeDt * 38;
      while (this.rockSparkAcc >= 1) {
        this.rockSparkAcc -= 1;
        const hand = rockHands[Math.floor(Math.random() * rockHands.length)];
        const tip = Math.random() < 0.5 ? hand.indexTip : hand.pinkyTip;
        this._spawnSpark(tip.x + rand(-4, 4), tip.y + rand(-4, 4), Math.random() < 0.42);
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
      sp.vy += 90 * safeDt; // subtle gravity / arc
      sp.x += sp.vx * safeDt;
      sp.y += sp.vy * safeDt;
      sp.rotation += sp.spin * safeDt;
    }
  }

  render(hands, gestures, showSkeleton) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // 1. Atmospheric camera tints (under skeleton & particles)
    this._drawAtmosphericOverlays(ctx);

    // 2. Hand Poly / Skeleton overlay
    if (showSkeleton && hands && hands.length > 0) {
      const themeKey = gestures.primaryGesture || "idle";
      const theme = SKELETON_THEMES[themeKey] || SKELETON_THEMES.idle;
      for (const pts of hands) {
        this._drawHandSkeleton(ctx, pts, theme);
      }
    }

    // 3. Rain clouds & rain streaks
    if (this.rainLevel > 0.01) {
      this._drawRain(ctx);
    }

    // 4. Electric lightning & neon sparks
    if (this.rockLevel > 0.01 || this.sparks.length > 0) {
      this._drawRockFX(ctx, gestures);
    }

    // 5. Floating glossy hearts
    if (this.hearts.length > 0) {
      this._drawHearts(ctx);
    }
  }

  _drawAtmosphericOverlays(ctx) {
    if (this.rainLevel > 0.01) {
      ctx.fillStyle = `rgba(14, 28, 48, ${(0.28 * this.rainLevel).toFixed(3)})`;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    if (this.rockLevel > 0.01) {
      const cx = this.width * 0.5;
      const cy = this.height * 0.5;
      const r = Math.hypot(cx, cy);
      const grad = ctx.createRadialGradient(cx, cy, r * 0.25, cx, cy, r);
      grad.addColorStop(0, "rgba(24, 10, 48, 0.04)");
      grad.addColorStop(1, `rgba(10, 4, 24, ${(0.38 * this.rockLevel).toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, this.width, this.height);
    }
  }

  _drawHandSkeleton(ctx, pts, theme) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Soft outer glow pass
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

    // Crisp vector bone lines
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    for (const { start, end } of this.connections) {
      const a = pts[start];
      const b = pts[end];
      if (!a || !b) continue;
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();

    // Joint nodes
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const isMajor = FINGERTIP_INDICES.has(i);
      const radius = isMajor ? 4.4 : 2.6;

      if (isMajor) {
        ctx.fillStyle = theme.glow;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius + 3.5, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = isMajor ? 1.5 : 1.1;
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawRain(ctx) {
    ctx.save();

    // Rain streaks
    ctx.lineCap = "round";
    for (const drop of this.raindrops) {
      const alpha = drop.alpha * this.rainLevel;
      if (alpha <= 0.01) continue;

      const tailX = drop.x - drop.wind * 0.025;
      const tailY = drop.y - drop.len;

      const grad = ctx.createLinearGradient(tailX, tailY, drop.x, drop.y);
      grad.addColorStop(0, "rgba(210, 234, 255, 0)");
      grad.addColorStop(1, `rgba(224, 240, 255, ${alpha.toFixed(3)})`);

      ctx.strokeStyle = grad;
      ctx.lineWidth = drop.width;
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(drop.x, drop.y);
      ctx.stroke();
    }

    // Bottom mist splashes
    for (const s of this.splashes) {
      ctx.strokeStyle = `rgba(210, 236, 255, ${(s.alpha * this.rainLevel).toFixed(3)})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(s.x, s.y, s.r, s.r * 0.36, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Soft layered storm clouds across top
    ctx.globalAlpha = this.rainLevel * 0.92;
    for (const cloud of this.clouds) {
      const grad = ctx.createRadialGradient(
        cloud.x,
        cloud.y - cloud.radius * 0.22,
        cloud.radius * 0.12,
        cloud.x,
        cloud.y,
        cloud.radius
      );
      const topTone = Math.round(230 * cloud.shade);
      const midTone = Math.round(176 * cloud.shade);
      grad.addColorStop(0, `rgba(${topTone}, ${topTone + 4}, ${Math.min(255, topTone + 10)}, 0.88)`);
      grad.addColorStop(0.55, `rgba(${midTone}, ${midTone + 6}, ${midTone + 14}, 0.62)`);
      grad.addColorStop(1, "rgba(120, 130, 145, 0)");

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cloud.x, cloud.y, cloud.radius, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  _drawHearts(ctx) {
    ctx.save();
    for (const h of this.hearts) {
      const pop = clamp(h.age / 0.22, 0, 1);
      // Slight overshoot ease for Apple-like spring pop
      const scale = pop < 1 ? 0.25 + 0.75 * (1 - Math.pow(1 - pop, 3)) : 1;
      const wobble = Math.sin(h.age * 3.2 + h.phase) * 0.1;

      ctx.save();
      ctx.translate(h.x, h.y);
      ctx.rotate(h.tilt + wobble);
      ctx.scale(scale, scale);
      ctx.globalAlpha = h.alpha;

      const s = h.size;
      // Soft rose glow behind heart
      const glow = ctx.createRadialGradient(0, -s * 0.1, s * 0.1, 0, 0, s * 1.45);
      glow.addColorStop(0, "rgba(255, 55, 95, 0.35)");
      glow.addColorStop(1, "rgba(255, 55, 95, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, s * 1.45, 0, Math.PI * 2);
      ctx.fill();

      // Smooth heart path centered around (0, 0)
      ctx.beginPath();
      ctx.moveTo(0, s * 0.42);
      ctx.bezierCurveTo(-s * 0.95, -s * 0.18, -s * 0.88, -s * 0.95, 0, -s * 0.42);
      ctx.bezierCurveTo(s * 0.88, -s * 0.95, s * 0.95, -s * 0.18, 0, s * 0.42);
      ctx.closePath();

      const grad = ctx.createRadialGradient(-s * 0.24, -s * 0.35, s * 0.08, 0, 0, s * 1.05);
      grad.addColorStop(0, "#FF85A1");
      grad.addColorStop(0.45, "#FF2D55");
      grad.addColorStop(1, "#B5002B");
      ctx.fillStyle = grad;
      ctx.fill();

      // Glossy top-left specular highlight
      ctx.fillStyle = "rgba(255, 255, 255, 0.38)";
      ctx.beginPath();
      ctx.ellipse(-s * 0.28, -s * 0.36, s * 0.16, s * 0.09, -0.55, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
    ctx.restore();
  }

  _drawRockFX(ctx, gestures) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    // Fingertip glowing energy orbs while active
    if (gestures.rock && this.rockLevel > 0.05) {
      const rockHands =
        gestures.rockHands && gestures.rockHands.length
          ? gestures.rockHands
          : [
              {
                indexTip: { x: this.width * 0.42, y: this.height * 0.46 },
                pinkyTip: { x: this.width * 0.58, y: this.height * 0.48 },
              },
            ];

      for (const hand of rockHands) {
        for (const tip of [hand.indexTip, hand.pinkyTip]) {
          const orbR = 32;
          const grad = ctx.createRadialGradient(tip.x, tip.y, 1, tip.x, tip.y, orbR);
          grad.addColorStop(0, `rgba(255, 255, 255, ${(0.9 * this.rockLevel).toFixed(3)})`);
          grad.addColorStop(0.3, `rgba(100, 210, 255, ${(0.65 * this.rockLevel).toFixed(3)})`);
          grad.addColorStop(0.7, `rgba(191, 90, 242, ${(0.3 * this.rockLevel).toFixed(3)})`);
          grad.addColorStop(1, "rgba(191, 90, 242, 0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(tip.x, tip.y, orbR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Lightning bolts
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

        // Outer neon aura stroke
        ctx.globalAlpha = 0.55 * this.rockLevel;
        ctx.strokeStyle = bolt.glow;
        ctx.lineWidth = bolt.width * 3.4;
        ctx.stroke();

        // Inner crisp white/cyan lightning core
        ctx.globalAlpha = 0.96 * this.rockLevel;
        ctx.strokeStyle = bolt.color;
        ctx.lineWidth = bolt.width;
        ctx.stroke();
      }
    }

    // Neon stars & sparks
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
