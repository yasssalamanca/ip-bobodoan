import {
  FilesetResolver,
  HandLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/vision_bundle.mjs";
import { analyzeHands, GestureStabilizer } from "./gestures.js";
import { EffectsEngine } from "./effects.js";
import { HandLandmarkSmoother } from "./smoothing.js";

const WASM_ROOT =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

const RING_CIRCUMFERENCE = 2 * Math.PI * 52; // ~326.73

const STATUS_LABELS = {
  rain: "Hujan",
  love: "Love",
  sakura: "Sakura",
  rock: "Spark",
};

const ORIENTATION_MODES = ["auto", "90", "-90", "0"];

const els = {
  stage: document.getElementById("stage"),
  video: document.getElementById("camera-video"),
  canvas: document.getElementById("fx-canvas"),
  bgmAudio: document.getElementById("bgm-audio"),
  topHud: document.getElementById("top-hud"),
  statusPill: document.getElementById("status-pill"),
  statusText: document.getElementById("status-text"),
  toggleMusicBtn: document.getElementById("toggle-music-btn"),
  orientationBtn: document.getElementById("orientation-btn"),
  orientationBadge: document.getElementById("orientation-badge"),
  toggleSkeletonBtn: document.getElementById("toggle-skeleton-btn"),
  flipCameraBtn: document.getElementById("flip-camera-btn"),
  countdownLayer: document.getElementById("countdown-layer"),
  countdownCard: document.getElementById("countdown-card"),
  countdownNumber: document.getElementById("countdown-number"),
  ringProgress: document.getElementById("ring-progress"),
  bottomDock: document.getElementById("bottom-dock"),
  runTimerBtn: document.getElementById("run-timer-btn"),
  gesturePills: Array.from(document.querySelectorAll(".gesture-pill")),
  setupTimerBtns: Array.from(document.querySelectorAll("#setup-timer-group .seg-btn")),
  hudTimerBtns: Array.from(document.querySelectorAll("#hud-timer-group .seg-btn")),
  setupMusicToggle: document.getElementById("setup-music-toggle"),
  setupMusicLabel: document.getElementById("setup-music-label"),
  setupOverlay: document.getElementById("setup-overlay"),
  setupError: document.getElementById("setup-error"),
  startBtn: document.getElementById("start-btn"),
  startBtnLabel: document.getElementById("start-btn-label"),
  btnSpinner: document.getElementById("btn-spinner"),
};

const state = {
  handLandmarker: null,
  effects: null,
  stabilizer: new GestureStabilizer({ confirmFrames: 3, holdMs: 360 }),
  landmarkSmoother: new HandLandmarkSmoother({ minCutoff: 1.6, beta: 0.015, dCutoff: 1.0 }),
  stream: null,
  facingMode: "user",
  showSkeleton: true,
  musicEnabled: true,
  audioUnlocked: false,
  audioCtx: null,
  timerSeconds: 0, // 0 = Off, 3, 4, 5
  countdownActive: false,
  countdownEndAt: 0,
  countdownDurationMs: 0,
  lastTickDigit: null,
  orientationMode: "auto",
  sensorAngle: 0,
  currentWorldAngle: 0,
  motionListenerAttached: false,
  isRunning: false,
  lastVideoTime: -1,
  lastDetectTs: 0,
  lastFrameTime: 0,
  mappedHands: [],
  previewGesture: null,
  previewExpiresAt: 0,
  lastUiState: "",
  lastUiText: "",
  lastIconDeg: null,
  lastCountdownSnapDeg: null,
  lastOrientationMode: "",
};

const isIOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function normalizeAngle(rad) {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function setLoading(loading, label = "Buka Kamera") {
  els.startBtn.disabled = loading;
  els.btnSpinner.hidden = !loading;
  els.startBtnLabel.textContent = label;
}

function showError(message) {
  if (!message) {
    els.setupError.hidden = true;
    els.setupError.textContent = "";
    return;
  }
  els.setupError.textContent = message;
  els.setupError.hidden = false;
}

function getViewportSize() {
  const rect = els.stage.getBoundingClientRect();
  return {
    width: Math.max(1, Math.round(rect.width || window.innerWidth)),
    height: Math.max(1, Math.round(rect.height || window.innerHeight)),
  };
}

function mapLandmarksToCanvas(rawHands, video, viewW, viewH, mirrored) {
  if (!rawHands || rawHands.length === 0) return [];
  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;

  const scale = Math.max(viewW / vw, viewH / vh);
  const drawnW = vw * scale;
  const drawnH = vh * scale;
  const offsetX = (viewW - drawnW) * 0.5;
  const offsetY = (viewH - drawnH) * 0.5;

  return rawHands.map((landmarks) =>
    landmarks.map((lm) => {
      const nx = mirrored ? 1 - lm.x : lm.x;
      return {
        x: nx * drawnW + offsetX,
        y: lm.y * drawnH + offsetY,
        z: lm.z || 0,
      };
    })
  );
}

/* ---------------- Audio & Soft Timer Chimes ---------------- */

function ensureAudioContext() {
  if (!state.audioCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      state.audioCtx = new AudioCtx();
    }
  }
  if (state.audioCtx && state.audioCtx.state === "suspended") {
    state.audioCtx.resume().catch(() => {});
  }
}

function playSoftBeep(freq, duration = 0.09, gainPeak = 0.08) {
  if (!state.audioCtx) return;
  try {
    const ctx = state.audioCtx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  } catch {
    // Ignore audio synth errors on locked devices
  }
}

async function unlockAudioSession() {
  ensureAudioContext();
  if (state.audioUnlocked) return;
  try {
    const wasMuted = els.bgmAudio.muted;
    els.bgmAudio.muted = true;
    await els.bgmAudio.play();
    els.bgmAudio.pause();
    els.bgmAudio.currentTime = 0;
    els.bgmAudio.muted = wasMuted;
    state.audioUnlocked = true;
  } catch {
    // Will retry on next user tap if blocked
  }
}

function syncMusicPlayback(restart = false) {
  els.toggleMusicBtn.classList.toggle("is-active", state.musicEnabled);
  els.toggleMusicBtn.setAttribute("aria-pressed", String(state.musicEnabled));
  els.setupMusicToggle.classList.toggle("is-on", state.musicEnabled);
  els.setupMusicToggle.setAttribute("aria-pressed", String(state.musicEnabled));
  els.setupMusicLabel.textContent = state.musicEnabled ? "On" : "Off";

  if (!state.isRunning) return;

  if (!state.musicEnabled || state.countdownActive) {
    els.bgmAudio.pause();
    if (restart) els.bgmAudio.currentTime = 0;
    return;
  }

  if (restart) {
    els.bgmAudio.currentTime = 0;
  }
  els.bgmAudio.muted = false;
  els.bgmAudio.play().catch(() => {});
}

/* ---------------- Timer Controls ---------------- */

function setTimerSeconds(sec) {
  const valid = [0, 3, 4, 5].includes(sec) ? sec : 0;
  state.timerSeconds = valid;

  for (const btn of [...els.setupTimerBtns, ...els.hudTimerBtns]) {
    btn.classList.toggle("is-selected", Number(btn.dataset.timer) === valid);
  }

  els.runTimerBtn.hidden = valid === 0;
  if (valid === 0 && state.countdownActive) {
    cancelCountdown();
  }
}

function startCountdown() {
  if (state.timerSeconds <= 0) return;
  ensureAudioContext();
  state.countdownDurationMs = state.timerSeconds * 1000;
  state.countdownEndAt = performance.now() + state.countdownDurationMs;
  state.countdownActive = true;
  state.lastTickDigit = null;
  state.stabilizer.reset();
  state.previewGesture = null;

  els.bgmAudio.pause();
  els.bgmAudio.currentTime = 0;
  els.countdownLayer.hidden = false;
  els.ringProgress.style.strokeDasharray = String(RING_CIRCUMFERENCE);
  els.ringProgress.style.strokeDashoffset = "0";
}

function cancelCountdown() {
  state.countdownActive = false;
  state.lastTickDigit = null;
  els.countdownLayer.hidden = true;
  syncMusicPlayback(false);
}

function updateCountdown(now) {
  if (!state.countdownActive) return;

  const remainingMs = state.countdownEndAt - now;
  if (remainingMs <= 0) {
    state.countdownActive = false;
    state.lastTickDigit = null;
    els.countdownLayer.hidden = true;
    playSoftBeep(880, 0.14, 0.1);
    syncMusicPlayback(true);
    return;
  }

  const digit = Math.ceil(remainingMs / 1000);
  if (digit !== state.lastTickDigit) {
    state.lastTickDigit = digit;
    els.countdownNumber.textContent = String(digit);
    playSoftBeep(620, 0.08, 0.07);
  }

  const progress = Math.max(0, Math.min(1, remainingMs / state.countdownDurationMs));
  const offset = RING_CIRCUMFERENCE * (1 - progress);
  els.ringProgress.style.strokeDashoffset = offset.toFixed(2);
}

/* ---------------- Device Orientation / Tilt Tracking ---------------- */

function getTargetWorldAngle() {
  if (state.orientationMode === "90") return Math.PI * 0.5;
  if (state.orientationMode === "-90") return -Math.PI * 0.5;
  if (state.orientationMode === "0") return 0;
  return state.sensorAngle;
}

function handleDeviceMotion(event) {
  const acc = event.accelerationIncludingGravity;
  if (!acc || acc.x == null || acc.y == null) return;

  // Normalize iOS vs Android W3C gravity direction
  let gx = isIOS ? -acc.x : acc.x;
  let gy = isIOS ? -acc.y : acc.y;

  // Ignore nearly flat phone (lying on table) to avoid wild spinning
  if (Math.hypot(gx, gy) < 4.2) return;

  // Convert hardware up-vector (gx, -gy) into current viewport coordinates
  let ux = gx;
  let uy = -gy;

  const screenAngle = window.screen?.orientation?.angle ?? window.orientation ?? 0;
  if (screenAngle) {
    const rad = (-screenAngle * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const rx = ux * c - uy * s;
    const ry = ux * s + uy * c;
    ux = rx;
    uy = ry;
  }

  state.sensorAngle = Math.atan2(ux, -uy);
}

async function enableMotionTracking() {
  if (state.motionListenerAttached) return;
  try {
    if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
      const res = await DeviceMotionEvent.requestPermission();
      if (res !== "granted") return;
    }
    window.addEventListener("devicemotion", handleDeviceMotion, { passive: true });
    state.motionListenerAttached = true;
  } catch {
    // Desktop or restricted device: stays cleanly at 0 or manual toggle
  }
}

function updateOrientationButtonUI() {
  const mode = state.orientationMode;
  const icon = els.orientationBtn.querySelector("svg");
  const deg = (state.currentWorldAngle * 180) / Math.PI;
  const iconDeg = mode === "auto" ? Math.round(deg) : Number(mode);
  const snapDeg = Math.abs(deg) > 45 ? Math.round(deg / 90) * 90 : 0;

  if (state.lastOrientationMode !== mode) {
    state.lastOrientationMode = mode;
    if (mode === "auto") {
      els.orientationBadge.hidden = true;
      els.orientationBtn.classList.remove("is-active");
      els.orientationBtn.title = "Orientasi Efek (Auto)";
    } else {
      els.orientationBadge.hidden = false;
      els.orientationBadge.textContent = mode === "0" ? "0°" : `${mode}°`;
      els.orientationBtn.classList.add("is-active");
      els.orientationBtn.title = `Orientasi Efek (${mode}°)`;
    }
  }

  if (icon && state.lastIconDeg !== iconDeg) {
    state.lastIconDeg = iconDeg;
    icon.style.transform = `rotate(${iconDeg}deg)`;
  }

  if (state.lastCountdownSnapDeg !== snapDeg) {
    state.lastCountdownSnapDeg = snapDeg;
    els.countdownCard.style.transform = `rotate(${snapDeg}deg)`;
  }
}

/* ---------------- MediaPipe & Camera ---------------- */

async function createHandLandmarker() {
  const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);
  const baseOptions = { modelAssetPath: MODEL_URL };
  const options = {
    baseOptions: { ...baseOptions, delegate: "GPU" },
    runningMode: "VIDEO",
    numHands: 4,
    minHandDetectionConfidence: 0.52,
    minHandPresenceConfidence: 0.52,
    minTrackingConfidence: 0.5,
  };

  try {
    return await HandLandmarker.createFromOptions(vision, options);
  } catch {
    return await HandLandmarker.createFromOptions(vision, {
      ...options,
      baseOptions: { ...baseOptions, delegate: "CPU" },
    });
  }
}

async function startCamera(facingMode) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("INSECURE_CONTEXT");
  }

  const prevStream = state.stream;
  const constraints = {
    audio: false,
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },
  };

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode },
    });
  }

  if (prevStream) {
    prevStream.getTracks().forEach((track) => track.stop());
  }

  state.stream = stream;
  state.facingMode = facingMode;
  state.lastVideoTime = -1;

  els.video.classList.toggle("is-mirrored", facingMode === "user");
  els.video.srcObject = stream;

  await new Promise((resolve) => {
    const onReady = () => {
      els.video.removeEventListener("loadedmetadata", onReady);
      resolve();
    };
    if (els.video.readyState >= 1) resolve();
    else els.video.addEventListener("loadedmetadata", onReady);
  });

  await els.video.play();
  els.video.classList.add("is-ready");
}

function updateHud(gestures, handCount) {
  let uiState = "ready";
  let uiText = "Siap";

  if (state.countdownActive) {
    uiState = "couple";
    uiText = `Siap Pose · ${state.lastTickDigit ?? state.timerSeconds}s`;
  } else if (gestures.primaryGesture) {
    uiState = gestures.primaryGesture;
    uiText =
      handCount >= 3
        ? `${STATUS_LABELS[uiState]} · Couple`
        : STATUS_LABELS[uiState];
  } else if (handCount >= 3) {
    uiState = "couple";
    uiText = `${handCount} Tangan · Couple`;
  } else if (handCount > 0) {
    uiText = `${handCount} Tangan`;
  }

  if (state.lastUiState !== uiState) {
    state.lastUiState = uiState;
    els.statusPill.dataset.state = uiState;
  }
  if (state.lastUiText !== uiText) {
    state.lastUiText = uiText;
    els.statusText.textContent = uiText;
  }

  for (const pill of els.gesturePills) {
    const key = pill.dataset.gesture;
    pill.classList.toggle("is-active", Boolean(gestures[key]));
  }
}

function mergePreviewGestures(gestures, now) {
  if (!state.previewGesture || now > state.previewExpiresAt) {
    state.previewGesture = null;
    return gestures;
  }

  const key = state.previewGesture;
  const merged = {
    ...gestures,
    [key]: true,
    primaryGesture: gestures.primaryGesture || key,
  };

  if (key === "love" && (!merged.loveOrigins || merged.loveOrigins.length === 0)) {
    const { width, height } = state.effects;
    merged.loveOrigins = [{ origin: { x: width * 0.5, y: height * 0.56 }, scale: 120 }];
  }
  return merged;
}

function tick(now) {
  if (!state.isRunning) return;

  const dt = state.lastFrameTime ? (now - state.lastFrameTime) / 1000 : 1 / 60;
  state.lastFrameTime = now;

  // Smoothly interpolate gravity angle for rotated/tilted camera support
  const targetAngle = getTargetWorldAngle();
  const diff = normalizeAngle(targetAngle - state.currentWorldAngle);
  state.currentWorldAngle = normalizeAngle(
    state.currentWorldAngle + diff * Math.min(1, dt * 8)
  );
  state.effects.setWorldAngle(state.currentWorldAngle);
  updateOrientationButtonUI();

  if (state.countdownActive) {
    updateCountdown(now);
  }

  if (
    state.handLandmarker &&
    els.video.readyState >= 2 &&
    els.video.currentTime !== state.lastVideoTime
  ) {
    state.lastVideoTime = els.video.currentTime;
    const detectTs = Math.max(Math.round(now), state.lastDetectTs + 1);
    state.lastDetectTs = detectTs;

    try {
      const detection = state.handLandmarker.detectForVideo(els.video, detectTs);
      const { width, height } = state.effects;
      const mirrored = state.facingMode === "user";
      const rawMapped = mapLandmarksToCanvas(
        detection?.landmarks,
        els.video,
        width,
        height,
        mirrored
      );
      state.mappedHands = state.landmarkSmoother.smooth(rawMapped, now);
    } catch {
      // Keep previous landmarks cleanly on transient frame errors
    }
  }

  let effectiveGestures = {
    rain: false,
    rainOrigins: [],
    love: false,
    loveOrigins: [],
    sakura: false,
    sakuraHands: [],
    rock: false,
    rockHands: [],
    primaryGesture: null,
  };

  if (!state.countdownActive) {
    const rawGestures = analyzeHands(state.mappedHands, state.currentWorldAngle);
    const stableGestures = state.stabilizer.update(rawGestures, now);
    effectiveGestures = mergePreviewGestures(stableGestures, now);
  }

  state.effects.update(dt, now, effectiveGestures);
  state.effects.render(state.mappedHands, effectiveGestures, state.showSkeleton);
  updateHud(effectiveGestures, state.mappedHands.length);

  requestAnimationFrame(tick);
}

async function handleStart() {
  showError("");
  setLoading(true, "Menyiapkan Kamera...");

  // Request audio & iOS motion permissions inside direct user tap
  await unlockAudioSession();
  await enableMotionTracking();

  try {
    await startCamera(state.facingMode);
    setLoading(true, "Memuat Tracker...");

    if (!state.handLandmarker) {
      state.handLandmarker = await createHandLandmarker();
    }

    if (!state.effects) {
      state.effects = new EffectsEngine(
        els.canvas,
        HandLandmarker.HAND_CONNECTIONS
      );
    }

    const { width, height } = getViewportSize();
    state.effects.resize(width, height);

    els.setupOverlay.hidden = true;
    els.topHud.hidden = false;
    els.bottomDock.hidden = false;

    if (!state.isRunning) {
      state.isRunning = true;
      state.lastFrameTime = performance.now();
      requestAnimationFrame(tick);
    }

    if (state.timerSeconds > 0) {
      startCountdown();
    } else {
      syncMusicPlayback(true);
    }
  } catch (err) {
    setLoading(false, "Coba Lagi");
    if (err?.message === "INSECURE_CONTEXT") {
      showError(
        "Akses kamera di browser HP membutuhkan HTTPS atau localhost. Buka lewat URL HTTPS agar kamera dapat diizinkan."
      );
    } else if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
      showError(
        "Izin kamera ditolak. Aktifkan izin kamera di pengaturan browser lalu coba lagi."
      );
    } else if (err?.name === "NotFoundError") {
      showError("Kamera tidak ditemukan pada perangkat ini.");
    } else {
      showError("Gagal memulai kamera atau tracker. Periksa koneksi internet dan izin kamera.");
    }
  }
}

function handleResize() {
  if (!state.effects) return;
  const { width, height } = getViewportSize();
  state.effects.resize(width, height);
}

/* ---------------- Event Wiring ---------------- */

els.startBtn.addEventListener("click", handleStart);

for (const btn of [...els.setupTimerBtns, ...els.hudTimerBtns]) {
  btn.addEventListener("click", () => {
    setTimerSeconds(Number(btn.dataset.timer));
  });
}

els.runTimerBtn.addEventListener("click", () => {
  if (!state.isRunning) return;
  if (state.countdownActive) {
    cancelCountdown();
  } else {
    startCountdown();
  }
});

function toggleMusic() {
  state.musicEnabled = !state.musicEnabled;
  ensureAudioContext();
  syncMusicPlayback(false);
}

els.setupMusicToggle.addEventListener("click", toggleMusic);
els.toggleMusicBtn.addEventListener("click", toggleMusic);

els.orientationBtn.addEventListener("click", async () => {
  await enableMotionTracking();
  const idx = ORIENTATION_MODES.indexOf(state.orientationMode);
  state.orientationMode = ORIENTATION_MODES[(idx + 1) % ORIENTATION_MODES.length];
  updateOrientationButtonUI();
});

els.toggleSkeletonBtn.addEventListener("click", () => {
  state.showSkeleton = !state.showSkeleton;
  els.toggleSkeletonBtn.classList.toggle("is-active", state.showSkeleton);
  els.toggleSkeletonBtn.setAttribute("aria-pressed", String(state.showSkeleton));
});

els.flipCameraBtn.addEventListener("click", async () => {
  if (!state.isRunning) return;
  const targetMode = state.facingMode === "user" ? "environment" : "user";
  const prevMode = state.facingMode;
  els.flipCameraBtn.disabled = true;
  try {
    await startCamera(targetMode);
    state.stabilizer.reset();
    state.landmarkSmoother.reset();
    state.mappedHands = [];
  } catch {
    state.facingMode = prevMode;
  } finally {
    els.flipCameraBtn.disabled = false;
  }
});

for (const pill of els.gesturePills) {
  pill.addEventListener("click", () => {
    if (state.countdownActive) return;
    const key = pill.dataset.gesture;
    const now = performance.now();
    if (state.previewGesture === key && now < state.previewExpiresAt) {
      state.previewGesture = null;
      state.previewExpiresAt = 0;
    } else {
      state.previewGesture = key;
      state.previewExpiresAt = now + 3200;
    }
  });
}

window.addEventListener("resize", handleResize);
window.visualViewport?.addEventListener("resize", handleResize);
