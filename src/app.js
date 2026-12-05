import {
  FilesetResolver,
  HandLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/vision_bundle.mjs";
import { analyzeHands, GestureStabilizer } from "./gestures.js";
import { EffectsEngine } from "./effects.js";

const WASM_ROOT =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

const STATUS_LABELS = {
  rain: "Hujan",
  love: "Love",
  rock: "Electric",
};

const els = {
  stage: document.getElementById("stage"),
  video: document.getElementById("camera-video"),
  canvas: document.getElementById("fx-canvas"),
  topHud: document.getElementById("top-hud"),
  statusPill: document.getElementById("status-pill"),
  statusText: document.getElementById("status-text"),
  toggleSkeletonBtn: document.getElementById("toggle-skeleton-btn"),
  flipCameraBtn: document.getElementById("flip-camera-btn"),
  gestureDock: document.getElementById("gesture-dock"),
  gesturePills: Array.from(document.querySelectorAll(".gesture-pill")),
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
  stream: null,
  facingMode: "user",
  showSkeleton: true,
  isRunning: false,
  lastVideoTime: -1,
  lastDetectTs: 0,
  lastFrameTime: 0,
  mappedHands: [],
  previewGesture: null,
  previewExpiresAt: 0,
  lastUiState: "",
  lastUiText: "",
};

function setLoading(loading, label = "Mulai Kamera") {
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

  // Match CSS object-fit: cover projection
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

async function createHandLandmarker() {
  const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);
  const baseOptions = {
    modelAssetPath: MODEL_URL,
  };

  const options = {
    baseOptions: { ...baseOptions, delegate: "GPU" },
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: 0.55,
    minHandPresenceConfidence: 0.55,
    minTrackingConfidence: 0.5,
  };

  try {
    return await HandLandmarker.createFromOptions(vision, options);
  } catch {
    // Automatic fallback to CPU delegate if WebGL delegate isn't supported
    return await HandLandmarker.createFromOptions(vision, {
      ...options,
      baseOptions: { ...baseOptions, delegate: "CPU" },
    });
  }
}

async function startCamera(facingMode) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      "INSECURE_CONTEXT"
    );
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
    if (els.video.readyState >= 1) {
      resolve();
    } else {
      els.video.addEventListener("loadedmetadata", onReady);
    }
  });

  await els.video.play();
  els.video.classList.add("is-ready");
}

function updateHud(gestures, handCount) {
  const activeKey = gestures.primaryGesture;
  const uiState = activeKey || "ready";
  const uiText = activeKey
    ? STATUS_LABELS[activeKey]
    : handCount > 0
      ? `${handCount} Tangan`
      : "Ready";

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
    const isActive = Boolean(gestures[key]);
    pill.classList.toggle("is-active", isActive);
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
    merged.loveOrigins = [{ origin: { x: width * 0.5, y: height * 0.58 }, scale: 120 }];
  }
  return merged;
}

function tick(now) {
  if (!state.isRunning) return;

  const dt = state.lastFrameTime ? (now - state.lastFrameTime) / 1000 : 1 / 60;
  state.lastFrameTime = now;

  // Run hand detection when a fresh video frame arrives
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
      state.mappedHands = mapLandmarksToCanvas(
        detection?.landmarks,
        els.video,
        width,
        height,
        mirrored
      );
    } catch {
      // Keep previous frame gracefully on transient inference errors
    }
  }

  const rawGestures = analyzeHands(state.mappedHands);
  const stableGestures = state.stabilizer.update(rawGestures, now);
  const effectiveGestures = mergePreviewGestures(stableGestures, now);

  state.effects.update(dt, now, effectiveGestures);
  state.effects.render(state.mappedHands, effectiveGestures, state.showSkeleton);
  updateHud(effectiveGestures, state.mappedHands.length);

  requestAnimationFrame(tick);
}

async function handleStart() {
  showError("");
  setLoading(true, "Menyiapkan Kamera...");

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
    els.gestureDock.hidden = false;

    if (!state.isRunning) {
      state.isRunning = true;
      state.lastFrameTime = performance.now();
      requestAnimationFrame(tick);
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

els.startBtn.addEventListener("click", handleStart);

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
    state.mappedHands = [];
  } catch {
    // Keep existing stream if device only has one camera
    state.facingMode = prevMode;
  } finally {
    els.flipCameraBtn.disabled = false;
  }
});

for (const pill of els.gesturePills) {
  pill.addEventListener("click", () => {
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
