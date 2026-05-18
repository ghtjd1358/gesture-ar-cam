// naruto-ar-cam — main entry. Cleanroom hand detection + custom canvas effects.
// Original concept inspired by gprem09/naruto. All effect rendering is original.
import './styles.css';

const BUILD_TAG = 'v0.3-vite-reset';

// Always-visible build banner. If a user reports a bug and we can't see this
// tag, we know they're stuck on stale-SW-cached JS and code never reached
// them. Removed once the app is stable.
{
  const banner = document.createElement('div');
  banner.textContent = BUILD_TAG;
  banner.style.cssText =
    'position:fixed;top:6px;left:6px;background:#0f0;color:#000;padding:3px 8px;font:11px ui-monospace,monospace;z-index:99999;border-radius:4px;pointer-events:none;opacity:0.85';
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(banner));
}

// Proactively kill any stale Service Worker + cache from previous versions.
// (We also ship a self-destruct SW at /sw.js, but this catches users whose
// browser already had one registered before they loaded this build.)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((regs) => {
    regs.forEach((r) => r.unregister().catch(() => {}));
  });
  if ('caches' in window) {
    caches.keys().then((keys) => keys.forEach((k) => caches.delete(k)));
  }
}

const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');

// Silence MediaPipe's WASM stderr spam. The native side prints raw C++
// stack traces on every transient frame error, which (combined with browser
// devtools extensions hooking each console call) freezes the page.
(() => {
  const origError = console.error;
  const origWarn = console.warn;
  const NOISE = /hands_solution_simd_wasm|calculator_graph|image_to_tensor_utils|roi->width|WebGL: INVALID_VALUE|gl_context\.cc|gl_context_webgl\.cc/;
  const isNoise = (args: unknown[]) => NOISE.test(String(args?.[0] ?? ''));
  console.error = function (...args: unknown[]) {
    if (!isNoise(args)) origError.apply(console, args);
  };
  console.warn = function (...args: unknown[]) {
    if (!isNoise(args)) origWarn.apply(console, args);
  };
})();

const camEl = document.getElementById('cam') as HTMLVideoElement;
const stage = document.getElementById('stage') as HTMLCanvasElement;
const ctx = stage.getContext('2d')!;
const loadingEl = document.getElementById('loading') as HTMLDivElement;
const loadingText = document.getElementById('loadingText') as HTMLParagraphElement;
const errorEl = document.getElementById('error') as HTMLDivElement;
const errorText = document.getElementById('errorText') as HTMLParagraphElement;
const retryBtn = document.getElementById('retryBtn') as HTMLButtonElement;
const toggleSkBtn = document.getElementById('toggleSkeleton') as HTMLButtonElement;
const toggleCamBtn = document.getElementById('toggleCam') as HTMLButtonElement;
const shutterBtn = document.getElementById('shutterBtn') as HTMLButtonElement;
const snapFlash = document.getElementById('snapFlash') as HTMLDivElement;
const debugEl = document.getElementById('debug') as HTMLDivElement;
const fxNaruto = document.getElementById('fxNaruto') as HTMLVideoElement;
const fxSasuke = document.getElementById('fxSasuke') as HTMLVideoElement;
const recBtn = document.getElementById('recBtn') as HTMLButtonElement;
const recTimer = document.getElementById('recTimer') as HTMLDivElement;

// Track rising edge of "hand opened" so we can restart the FX video for
// dramatic timing (matches original gprem09 behavior).
const wasOpen: [boolean, boolean] = [false, false];

// ===== Recording state =====
let isRecording = false;
let isStartingRecording = false;
let mediaRecorder: MediaRecorder | null = null;
let recordedChunks: Blob[] = [];
let compositorCanvas: HTMLCanvasElement | null = null;
let compositorCtx: CanvasRenderingContext2D | null = null;
let compositorStream: MediaStream | null = null;
let compositorRafId = 0;
let lastCompositorTs = 0;
let recordStartTs = 0;
let recTimerInterval = 0;

let showSkeleton = true;
let facingMode: 'user' | 'environment' = 'user';
// True when the camera output should be mirrored (selfie). Drives both
// the CSS transform on <video> and the X-coordinate flip in canvas drawing
// so live, snapshot, and recording all stay consistent.
let mirrored = true;
let stream: MediaStream | null = null;
let hands: Hands | null = null;
let rafRunning = false;
let sendInFlight = false;
let errorThrottle = 0;
let lastError: string | null = null;
let frameCount = 0;
let lastFpsTs = performance.now();
let fps = 0;

// Per-hand power state (0..1). Index 0 = Left palm, 1 = Right palm.
const power: [number, number] = [0, 0];
// Asymmetric: ramp up moderately fast (responsive feel), fade out slowly
// (cinematic). At 30fps, ramp = 0.08/frame → full power in ~417ms;
// decay = 0.04/frame → full → 0 in ~833ms.
const POWER_RAMP = 0.08;
const POWER_DECAY = 0.04;

// ===== Hand-open detection (cleanroom) =====
// Per-finger straightness via 3D vector angle. Robust to hand orientation:
// works whether palm faces camera, ceiling, or floor. The earlier
// distance-from-wrist heuristic only worked reliably when the palm faced
// the camera (fingers stretched in the X/Y plane).
function fingerExtended(
  lm: HandLandmark[],
  mcp: number,
  pip: number,
  tip: number,
): boolean {
  const a = lm[mcp];
  const b = lm[pip];
  const c = lm[tip];
  const v1x = b.x - a.x, v1y = b.y - a.y, v1z = b.z - a.z;
  const v2x = c.x - b.x, v2y = c.y - b.y, v2z = c.z - b.z;
  const len1 = Math.hypot(v1x, v1y, v1z);
  const len2 = Math.hypot(v2x, v2y, v2z);
  if (len1 < 1e-4 || len2 < 1e-4) return false;
  // cos near 1 = straight finger, near 0 = 90° bent, negative = folded.
  // 0.6 ≈ allows up to ~53° of bend, accommodating natural finger curvature.
  const cos = (v1x * v2x + v1y * v2y + v1z * v2z) / (len1 * len2);
  return cos > 0.6;
}

function isHandOpen(landmarks: HandLandmark[]): boolean {
  let extended = 0;
  if (fingerExtended(landmarks, 5, 6, 8)) extended++;     // index
  if (fingerExtended(landmarks, 9, 10, 12)) extended++;    // middle
  if (fingerExtended(landmarks, 13, 14, 16)) extended++;   // ring
  if (fingerExtended(landmarks, 17, 18, 20)) extended++;   // pinky
  return extended >= 3;
}

// Convert a normalized landmark X coord into stage-canvas pixel X, applying
// the mirror flip only when the camera is in selfie mode. Centralising this
// avoids forgetting one site (which is exactly how the rear-camera left/right
// confusion bug crept in).
function flipX(x: number, w: number): number {
  return (mirrored ? 1 - x : x) * w;
}

function palmScale(landmarks: HandLandmark[], w: number, h: number): number {
  const a = landmarks[5];
  const b = landmarks[17];
  return Math.hypot((a.x - b.x) * w, (a.y - b.y) * h) / 80;
}

// Effect anchor logic ported from gprem09/naruto. Naruto and Sasuke clips
// have intentionally different choreography:
//   - Naruto rasengan = projected forward of the palm + lifted up
//     (looks like the user is "throwing" it).
//   - Sasuke chidori = anchored at the palm center
//     (looks like the user is "holding" it).
// Sharing the same midpoint for both made the placement feel arbitrary.
function fxAnchor(
  landmarks: HandLandmark[],
  w: number,
  h: number,
  isNaruto: boolean,
  palmS: number,
): { x: number; y: number } {
  const wrist = landmarks[0];
  const knk = landmarks[9];
  if (isNaruto) {
    const dx = knk.x - wrist.x;
    const dy = knk.y - wrist.y;
    const tx = knk.x + dx * 0.8;
    const ty = knk.y + dy * 0.8;
    // Naruto rasengan sits in the projected forward zone. User asked to
    // bring it slightly DOWN — was -palmS*80, now -palmS*40 so it lands
    // closer to the palm than floating high above.
    return { x: flipX(tx, w), y: ty * h - palmS * 40 };
  }
  // Sasuke chidori — was anchored at the wrist↔middle-MCP midpoint.
  // User asked to lift it slightly UP — subtract palmS*40 so it floats
  // a touch above the palm centre.
  return {
    x: flipX((wrist.x + knk.x) / 2, w),
    y: ((wrist.y + knk.y) / 2) * h - palmS * 40,
  };
}

// ===== Effects =====
function drawSkeleton(landmarks: HandLandmark[], w: number, h: number): void {
  if (!showSkeleton) return;
  const CONNECTIONS: Array<[number, number]> = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16],
    [13, 17], [17, 18], [18, 19], [19, 20],
    [0, 17],
  ];
  ctx.save();
  ctx.shadowBlur = 8;
  ctx.shadowColor = '#00fbff';
  ctx.strokeStyle = '#00d4ff';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (const [a, b] of CONNECTIONS) {
    const p = landmarks[a];
    const q = landmarks[b];
    ctx.moveTo(flipX(p.x, w), p.y * h);
    ctx.lineTo(flipX(q.x, w), q.y * h);
  }
  ctx.stroke();
  ctx.fillStyle = '#fff';
  for (const lm of landmarks) {
    ctx.beginPath();
    ctx.arc(flipX(lm.x, w), lm.y * h, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// Rasengan — spinning sphere wrapped in chakra spirals.
// Visual identity: bright cyan-blue core + multiple spiral shells rotating
// fast in different planes (yarn-ball illusion) + soft outer atmosphere.
function drawRasengan(x: number, y: number, scale: number, alpha: number, t: number, w: number, h: number): void {
  const baseR = Math.min(w, h) * 0.1;
  const r = baseR * scale;
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = 'screen';

  // 1) Wide soft atmosphere
  const halo = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, r * 2.2);
  halo.addColorStop(0, 'rgba(140, 210, 255, 0.55)');
  halo.addColorStop(0.45, 'rgba(60, 150, 255, 0.3)');
  halo.addColorStop(1, 'rgba(0, 60, 200, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(-r * 2.2, -r * 2.2, r * 4.4, r * 4.4);

  // 2) Bright spherical core
  const core = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  core.addColorStop(0, 'rgba(255, 255, 255, 1)');
  core.addColorStop(0.25, 'rgba(225, 245, 255, 0.95)');
  core.addColorStop(0.6, 'rgba(130, 200, 255, 0.85)');
  core.addColorStop(1, 'rgba(40, 110, 220, 0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // 3) Spiral shell — three spirals wrapped in different planes give a
  // yarn-ball "wrapped" 3D look. Fast rotation = perceived spinning.
  const SPIRAL_PLANES = 3;
  const TURNS = 2.8;
  for (let plane = 0; plane < SPIRAL_PLANES; plane++) {
    ctx.save();
    // Each plane rotates at slightly different speed for organic motion.
    ctx.rotate((Math.PI / SPIRAL_PLANES) * plane + t * (0.012 + plane * 0.003));
    // Squash one axis to get an ellipse → looks like a great-circle on sphere.
    const squash = 0.35 + 0.15 * Math.sin(t * 0.005 + plane);

    ctx.strokeStyle = `rgba(200, 235, 255, ${0.7 + 0.2 * Math.sin(t * 0.012 + plane * 1.3)})`;
    ctx.lineWidth = Math.max(2.5, r * 0.045);
    ctx.shadowBlur = 16;
    ctx.shadowColor = '#7fc8ff';
    ctx.beginPath();
    const STEPS = 60;
    for (let s = 0; s <= STEPS; s++) {
      const k = s / STEPS;
      const ang = k * Math.PI * 2 * TURNS;
      const rad = r * 0.92 * (1 - k * 0.85); // spiral inward
      const px = Math.cos(ang) * rad;
      const py = Math.sin(ang) * rad * squash;
      if (s === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }
  ctx.shadowBlur = 0;

  // 4) Surface energy specks
  for (let i = 0; i < 14; i++) {
    const a = (t * 0.022 + i * Math.PI / 7) % (Math.PI * 2);
    const radDist = r * (0.55 + 0.35 * Math.sin(t * 0.014 + i * 1.7));
    const sx = Math.cos(a) * radDist;
    const sy = Math.sin(a) * radDist;
    ctx.fillStyle = 'rgba(230, 248, 255, 0.9)';
    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(2, r * 0.04), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

// Chidori — radiating jagged lightning + branching arcs + bright core.
// Visual identity: cyan-white electric, randomly flickering bolts that
// branch unpredictably (the "1000 birds" chaos). Replaces the mp4 clip
// for visual consistency with rasengan and full quality at any resolution.
function drawChidori(x: number, y: number, scale: number, alpha: number, t: number, w: number, h: number): void {
  const baseR = Math.min(w, h) * 0.13;
  const r = baseR * scale;
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = 'screen';
  ctx.shadowBlur = 22;
  ctx.shadowColor = '#a0e4ff';

  const BOLTS = 14;
  for (let b = 0; b < BOLTS; b++) {
    // Random skip per frame → flicker/crackle effect
    if (Math.random() < 0.18) continue;

    const baseAngle = (Math.PI * 2 * b) / BOLTS;
    const angle = baseAngle + Math.sin(t * 0.06 + b * 1.3) * 0.22 + (Math.random() - 0.5) * 0.15;
    const len = r * (0.7 + Math.random() * 0.4);

    const grayMix = Math.random() * 40;
    ctx.strokeStyle = `rgba(${210 + grayMix}, ${235 + Math.random() * 20}, 255, ${0.75 + Math.random() * 0.25})`;
    ctx.lineWidth = (1.2 + Math.random() * 2.2) * Math.max(1, r * 0.012);

    // Main jagged bolt
    ctx.beginPath();
    ctx.moveTo(0, 0);
    let cx = 0, cy = 0;
    const segments = 8;
    for (let i = 1; i <= segments; i++) {
      const dist = (len * i) / segments;
      const jitter = r * 0.18 * (i / segments);
      cx = Math.cos(angle) * dist + (Math.random() - 0.5) * jitter;
      cy = Math.sin(angle) * dist + (Math.random() - 0.5) * jitter;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();

    // Random branch arc — chidori signature
    if (Math.random() < 0.55) {
      const branchStartK = 0.3 + Math.random() * 0.5;
      const bx0 = Math.cos(angle) * len * branchStartK;
      const by0 = Math.sin(angle) * len * branchStartK;
      const branchAngle = angle + (Math.random() - 0.5) * Math.PI * 0.7;
      const branchLen = len * (0.25 + Math.random() * 0.35);

      ctx.beginPath();
      ctx.moveTo(bx0, by0);
      let bx = bx0, by = by0;
      for (let i = 1; i <= 4; i++) {
        const seg = branchLen / 4;
        const j = r * 0.08;
        bx += Math.cos(branchAngle) * seg + (Math.random() - 0.5) * j;
        by += Math.sin(branchAngle) * seg + (Math.random() - 0.5) * j;
        ctx.lineTo(bx, by);
      }
      ctx.stroke();
    }
  }

  // Bright core flash
  const flash = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.45);
  flash.addColorStop(0, 'rgba(255, 255, 255, 1)');
  flash.addColorStop(0.4, 'rgba(220, 240, 255, 0.85)');
  flash.addColorStop(1, 'rgba(100, 200, 255, 0)');
  ctx.fillStyle = flash;
  ctx.fillRect(-r * 0.5, -r * 0.5, r, r);

  // Inner core ring (high-intensity glow)
  const inner = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.18);
  inner.addColorStop(0, 'rgba(255, 255, 255, 1)');
  inner.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = inner;
  ctx.fillRect(-r * 0.22, -r * 0.22, r * 0.44, r * 0.44);

  ctx.restore();
}

// Draw a hand FX video onto the stage canvas at the palm center.
// `screen` blend mode lets the dark backgrounds of the source clips drop
// out, which is exactly how the original gprem09 design used CSS
// `mix-blend-mode: screen` — we just do it at canvas-composite time so it
// also bakes into snapshots and (later) recordings.
function drawFxVideo(
  vid: HTMLVideoElement,
  x: number,
  y: number,
  scale: number,
  alpha: number,
  baseWidth: number,
): void {
  if (vid.readyState < 2 || !vid.videoWidth) return;
  const targetW = baseWidth * scale;
  const targetH = (vid.videoHeight / vid.videoWidth) * targetW;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = 'screen';
  ctx.drawImage(vid, x - targetW / 2, y - targetH / 2, targetW, targetH);
  ctx.restore();
}

// Restart the FX clip from frame 0 — gives each "발동" a fresh dramatic
// opening. Browsers may reject play() if it's interrupted; we ignore that.
function triggerFx(isNaruto: boolean): void {
  const v = isNaruto ? fxNaruto : fxSasuke;
  try {
    v.currentTime = 0;
  } catch (_) {
    /* some browsers throw during seek before metadata loads */
  }
  v.play().catch(() => { /* autoplay race, fine */ });
}

function onResults(res: HandsResults): void {
  const w = (stage.width = camEl.videoWidth || stage.clientWidth);
  const h = (stage.height = camEl.videoHeight || stage.clientHeight);
  const t = performance.now();

  ctx.clearRect(0, 0, w, h);
  // No vignette here — the canvas now uses CSS mix-blend-mode: screen,
  // and a black overlay would just be invisible (screen with black = no-op
  // on the destination), so drawing one is wasted work.

  let leftActive = false;
  let rightActive = false;

  if (res.multiHandLandmarks && res.multiHandedness) {
    res.multiHandLandmarks.forEach((landmarks, i) => {
      const handed = res.multiHandedness![i];
      // MediaPipe reports handedness as if image is NOT mirrored. Since we
      // mirror the canvas via CSS scaleX(-1), MediaPipe's "Right" is the
      // user's actual left, and vice versa.
      const isUserRight = handed.label === 'Left';
      const idx = isUserRight ? 1 : 0;

      drawSkeleton(landmarks, w, h);

      const open = isHandOpen(landmarks);
      // Rising edge: restart the FX clip from frame 0.
      if (open && !wasOpen[idx]) triggerFx(isUserRight);
      wasOpen[idx] = open;

      power[idx] += open ? POWER_RAMP : -POWER_DECAY;
      power[idx] = Math.max(0, Math.min(1, power[idx]));

      if (power[idx] > 0.02) {
        const scale = Math.max(0.7, palmScale(landmarks, w, h));
        // Right hand → naruto rasengan, Left hand → sasuke chidori.
        // mp4 clips chosen over canvas for anime authenticity (user preference).
        // Naruto clip is 640×360 — accepted trade for cultural identity.
        // Canvas drawRasengan / drawChidori are kept in code for future toggle.
        const isNaruto = isUserRight;
        const center = fxAnchor(landmarks, w, h, isNaruto, scale);
        if (isNaruto) {
          drawFxVideo(fxNaruto, center.x, center.y, scale, power[idx], 320);
          rightActive = true;
        } else {
          drawFxVideo(fxSasuke, center.x, center.y, scale, power[idx], 480);
          leftActive = true;
        }
      }
    });
  }

  if (!leftActive) {
    power[0] = Math.max(0, power[0] - POWER_DECAY);
    wasOpen[0] = false;
  }
  if (!rightActive) {
    power[1] = Math.max(0, power[1] - POWER_DECAY);
    wasOpen[1] = false;
  }

  frameCount++;
  if (t - lastFpsTs > 500) {
    fps = Math.round((frameCount * 1000) / (t - lastFpsTs));
    frameCount = 0;
    lastFpsTs = t;
  }

  if (DEBUG) renderDebug();
}

function renderDebug(): void {
  debugEl.hidden = false;
  const ua = navigator.userAgent.slice(0, 60);
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const lines = [
    `UA: ${ua}...`,
    `standalone: ${standalone}`,
    `facing: ${facingMode}  fps: ${fps}`,
    `MR mp4/avc1: ${typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/mp4;codecs=avc1')}`,
    `MR webm/vp9: ${typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/webm;codecs=vp9')}`,
    `power L:${power[0].toFixed(2)} R:${power[1].toFixed(2)}`,
    lastError ? `ERR: ${lastError}` : '',
  ];
  debugEl.textContent = lines.filter(Boolean).join('\n');
}

function startFrameLoop(): void {
  rafRunning = true;
  const tick = (): void => {
    if (!rafRunning) return;
    if (
      !sendInFlight &&
      hands &&
      camEl.readyState >= 2 &&
      camEl.videoWidth > 0 &&
      camEl.videoHeight > 0
    ) {
      sendInFlight = true;
      hands
        .send({ image: camEl })
        .catch((e: unknown) => {
          if (errorThrottle++ % 120 === 0) {
            const err = e as { message?: string };
            lastError = String(err?.message ?? e);
          }
        })
        .finally(() => {
          sendInFlight = false;
        });
    }
    requestAnimationFrame(tick);
  };
  tick();
}

function describeError(e: unknown): string {
  const err = e as { name?: string; message?: string };
  const name = err?.name;
  let friendly: string;
  if (name === 'NotAllowedError') {
    friendly =
      '카메라 권한이 차단됨.\n\n📱 Android Chrome 권한 리셋:\n1) 주소창 왼쪽 🔒 또는 ⓘ 탭\n2) "권한" → "카메라" → "허용"\n3) 페이지 새로고침\n\n위 옵션이 없으면:\nAndroid 설정 → 앱 → Chrome → 권한 → 카메라 → 허용';
  } else if (name === 'NotFoundError') {
    friendly = '카메라를 찾지 못함. ⇄ 버튼으로 전후면 토글 시도.';
  } else if (name === 'NotReadableError') {
    friendly = '카메라가 다른 앱(줌/카톡카메라 등)에 점유됨. 그 앱 종료 후 새로고침.';
  } else if (name === 'OverconstrainedError') {
    friendly = '카메라 사양 미달. ⇄ 버튼으로 다른 카메라 시도.';
  } else if (err?.message?.includes('MediaPipe')) {
    friendly = err.message;
  } else if (!navigator.mediaDevices) {
    friendly =
      '브라우저가 카메라 API를 지원하지 않음. Chrome/Samsung Internet 최신 버전으로 업데이트 후 재시도.';
  } else {
    friendly = err?.message || '알 수 없는 오류. 새로고침 후 다시 시도.';
  }
  return friendly + (name ? `\n\n[${name}]` : '');
}

async function startCamera(): Promise<void> {
  loadingEl.hidden = false;
  errorEl.hidden = true;
  loadingText.textContent = '카메라 준비 중...';

  try {
    // Reset all pipeline state. Critical for retry: reusing a stale `hands`
    // object after a partial init causes MediaPipe internal state to spam
    // ROI errors on every frame.
    rafRunning = false;
    sendInFlight = false;
    errorThrottle = 0;
    // Reset effect state too — otherwise leftover power/wasOpen from a
    // previous session causes a one-frame flash of the old effect when
    // the camera comes back online.
    power[0] = 0;
    power[1] = 0;
    wasOpen[0] = false;
    wasOpen[1] = false;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    if (hands) {
      try {
        await hands.close();
      } catch (_) {
        /* ignore */
      }
      hands = null;
    }
    await new Promise((r) => setTimeout(r, 50));

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        '이 브라우저는 카메라 API(getUserMedia)를 지원하지 않음. HTTPS인지, 최신 브라우저인지 확인.',
      );
    }

    // Phone-first quality. `min` = strict floor (request fails if camera
    // can't satisfy → moves to next attempt). `ideal` = target. Most modern
    // phones (iPhone 11+ / 갤럭시 중급 이상) easily clear 1080p, and 4K
    // becomes default when supported. 60fps target gives smoother capture
    // for snapshots/recording — phones do this fine, PC webcams typically
    // top out at 30 and will fall through to the looser final attempt.
    const attempts: MediaStreamConstraints[] = [
      {
        video: {
          facingMode,
          width: { min: 1920, ideal: 3840 },
          height: { min: 1080, ideal: 2160 },
          frameRate: { ideal: 60 },
        },
        audio: false,
      },
      {
        video: {
          width: { min: 1920, ideal: 3840 },
          height: { min: 1080, ideal: 2160 },
          frameRate: { ideal: 60 },
        },
        audio: false,
      },
      // Final fallback — accept whatever the device offers (PC webcams
      // that can't do 1080p land here so testing on dev machine still works).
      { video: true, audio: false },
    ];
    let gumErr: unknown = null;
    for (const c of attempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(c);
        gumErr = null;
        break;
      } catch (e) {
        gumErr = e;
        const err = e as { name?: string };
        if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') throw e;
      }
    }
    if (!stream) throw gumErr || new Error('getUserMedia 실패: 카메라를 찾지 못함');

    camEl.srcObject = stream;
    // Sync mirror to camera mode: selfie mirrored, rear unmirrored.
    mirrored = facingMode === 'user';
    camEl.style.transform = mirrored ? 'scaleX(-1)' : 'none';
    await camEl.play();

    // Wait for actual video dimensions. play() resolves before the first
    // frame is decoded; sending to MediaPipe before then causes ROI errors.
    await new Promise<void>((resolve, reject) => {
      if (camEl.videoWidth > 0 && camEl.videoHeight > 0) return resolve();
      const onReady = (): void => {
        if (camEl.videoWidth > 0 && camEl.videoHeight > 0) {
          camEl.removeEventListener('loadeddata', onReady);
          camEl.removeEventListener('canplay', onReady);
          resolve();
        }
      };
      camEl.addEventListener('loadeddata', onReady);
      camEl.addEventListener('canplay', onReady);
      setTimeout(
        () => reject(new Error('비디오 메타데이터 로드 타임아웃 (5s). 카메라 드라이버/권한 확인.')),
        5000,
      );
    });

    loadingText.textContent = '손추적 모델 로딩 중...';

    if (typeof Hands === 'undefined') {
      throw new Error('MediaPipe Hands 로드 실패. 네트워크 확인 후 새로고침.');
    }
    hands = new Hands({
      locateFile: (f: string) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4/${f}`,
    });
    hands.setOptions({
      maxNumHands: 2,
      modelComplexity: 1,
      // Lowered from 0.6 → 0.5 so MediaPipe picks up hands at oblique
      // angles / dimmer light without being trigger-happy. The "open
      // hand" gate already filters most false positives, so the ~10%
      // drop in detection precision is a fine trade for stability.
      minDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    hands.onResults(onResults);

    if (!rafRunning) startFrameLoop();

    loadingEl.hidden = true;
  } catch (e) {
    const err = e as { name?: string; message?: string; stack?: string };
    lastError = String(err?.message ?? e);
    // Use console.warn (passes monkey-patch noise filter) so this stays
    // visible even with extensions installed.
    console.warn('▼ startCamera FAILED ▼', {
      name: err?.name,
      message: err?.message,
      rawType: typeof e,
      raw: e,
    });
    loadingEl.hidden = true;
    errorEl.hidden = false;
    const desc = describeError(e);
    // Append the raw fingerprint so we can diagnose even when name is empty.
    const rawHint = `\n\n--- 진단 ---\nname: ${err?.name || '(없음)'}\nmessage: ${err?.message || '(없음)'}\ntype: ${typeof e}`;
    errorText.textContent = desc + rawHint;
    // Force-show debug overlay. Even without ?debug=1 the user gets the
    // environment fingerprint they can screenshot/share.
    debugEl.hidden = false;
    debugEl.textContent = [
      `UA: ${navigator.userAgent.slice(0, 80)}`,
      `https: ${location.protocol === 'https:'}`,
      `mediaDevices: ${!!navigator.mediaDevices}`,
      `getUserMedia: ${typeof navigator.mediaDevices?.getUserMedia === 'function'}`,
      `Hands global: ${typeof Hands !== 'undefined'}`,
      `Camera global: ${typeof Camera !== 'undefined'}`,
      `permissions API: ${!!navigator.permissions}`,
      `lastErr.name: ${err?.name || '(empty)'}`,
      `lastErr.msg: ${err?.message || '(empty)'}`,
    ].join('\n');
  }
}

// ===== UI handlers =====
toggleSkBtn.addEventListener('click', () => {
  showSkeleton = !showSkeleton;
  toggleSkBtn.style.opacity = showSkeleton ? '1' : '0.45';
});

toggleCamBtn.addEventListener('click', () => {
  // Recording locks the camera input — swapping mid-recording would slice
  // an abrupt stream change into the file. Tell user to stop first.
  if (isRecording) {
    showToast('녹화 중에는 카메라 전환 불가. 정지 후 시도.', 'info', 3000);
    return;
  }
  facingMode = facingMode === 'user' ? 'environment' : 'user';
  startCamera();
});

retryBtn.addEventListener('click', () => {
  startCamera();
});

// ===== Snapshot =====
// Composite the current camera frame + AR canvas into a single PNG and
// hand it off via Web Share API (iOS) or <a download> (PC / Android).
async function captureSnapshot(): Promise<void> {
  if (!camEl.videoWidth || !camEl.videoHeight) {
    showToast('카메라 준비 안 됨. 잠시 후 다시 시도.', 'err');
    return;
  }
  const w = camEl.videoWidth;
  const h = camEl.videoHeight;

  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const offCtx = off.getContext('2d');
  if (!offCtx) {
    showToast('캔버스 컨텍스트 생성 실패', 'err');
    return;
  }

  // 1) Draw the video frame, mirroring only when in selfie mode so that
  // snapshots taken with rear camera don't appear flipped.
  if (mirrored) {
    offCtx.save();
    offCtx.translate(w, 0);
    offCtx.scale(-1, 1);
    offCtx.drawImage(camEl, 0, 0, w, h);
    offCtx.restore();
  } else {
    offCtx.drawImage(camEl, 0, 0, w, h);
  }

  // 2) Composite the AR canvas with screen blend — same trick CSS does live.
  offCtx.save();
  offCtx.globalCompositeOperation = 'screen';
  offCtx.drawImage(stage, 0, 0, w, h);
  offCtx.restore();

  // Visual feedback before async work.
  snapFlash.classList.remove('fire');
  void snapFlash.offsetWidth;
  snapFlash.classList.add('fire');

  const blob = await new Promise<Blob | null>((resolve) =>
    off.toBlob(resolve, 'image/png'),
  );
  if (!blob) {
    showToast('스냅샷 인코딩 실패', 'err');
    return;
  }

  const filename = `naruto-ar-${Date.now()}.png`;
  const sizeMB = (blob.size / 1024 / 1024).toFixed(1);
  const file = new File([blob], filename, { type: 'image/png' });

  // 1차: Web Share API. Distinguish three outcomes — success, user-cancel,
  // technical-failure — and only fall through to download on the last one.
  let shareSucceeded = false;
  let userCancelled = false;
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Naruto AR' });
      shareSucceeded = true;
    } catch (e) {
      const err = e as { name?: string };
      if (err?.name === 'AbortError') userCancelled = true;
      // any other error → fall through to download (was a real bug before:
      // share failure used to silently exit without invoking the download fallback)
    }
  }

  if (shareSucceeded) {
    showToast(`✅ 사진 공유됨 (${sizeMB}MB)`, 'ok');
    return;
  }
  if (userCancelled) {
    showToast('공유 취소됨', 'info');
    return;
  }

  // 2차: <a download> — PC / older Android / share-failed-non-cancel.
  try {
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    showToast(`✅ 사진 다운로드 (${sizeMB}MB) — 다운로드 폴더 확인`, 'ok', 5000);
  } catch (e) {
    showToast(`사진 저장 실패: ${(e as Error).message}`, 'err', 6000);
  }
}

shutterBtn.addEventListener('click', () => {
  shutterBtn.disabled = true;
  captureSnapshot()
    .catch((e) => console.warn('snapshot failed', e))
    .finally(() => {
      // Re-enable after a short cooldown so users can't spam-click during share sheet.
      setTimeout(() => { shutterBtn.disabled = false; }, 600);
    });
});

// ===== Video Recording =====
// We record the *composite* (camera + FX with screen blend) by drawing each
// frame into an offscreen canvas, then handing that canvas's MediaStream to
// MediaRecorder. The live stage canvas only contains FX (transparent BG)
// and is composited with camera via CSS at display time — captureStream
// can't see CSS blending, hence the manual composite.
function pickRecorderMime(): string {
  const candidates = [
    'video/mp4;codecs=avc1',         // iOS Safari 16.4+ preferred
    'video/webm;codecs=vp9',         // Chrome / Android
    'video/webm;codecs=vp8',         // older fallback
    'video/webm',                    // generic
  ];
  for (const m of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

function updateRecTimer(): void {
  if (!isRecording) return;
  const elapsed = Math.floor((Date.now() - recordStartTs) / 1000);
  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');
  recTimer.textContent = `● REC ${mm}:${ss}`;
}

function showToast(msg: string, kind: 'info' | 'ok' | 'err' = 'info', durationMs = 4000): void {
  let toast = document.getElementById('toast') as HTMLDivElement | null;
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'toast';
    toast.className = 'toast';
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.dataset.kind = kind;
  toast.classList.add('show');
  window.clearTimeout(Number(toast.dataset.timer || 0));
  toast.dataset.timer = String(window.setTimeout(() => {
    toast?.classList.remove('show');
  }, durationMs));
}

// Independent compositor RAF loop. Runs while recording, throttled to ~30fps,
// independent of MediaPipe's frame cadence. This means the recorded camera
// stream is always fresh (60fps source → 30fps capture), and only FX may
// be 1 frame stale if MediaPipe is running slower than 30fps. Without this
// split, recording ran at MediaPipe's pace which is often 20-25fps on phones.
function compositorTick(): void {
  if (!isRecording || !compositorCtx || !compositorCanvas) return;
  const now = performance.now();
  if (now - lastCompositorTs >= 32 && camEl.videoWidth) {
    lastCompositorTs = now;
    const cw = compositorCanvas.width;
    const ch = compositorCanvas.height;
    if (mirrored) {
      compositorCtx.save();
      compositorCtx.translate(cw, 0);
      compositorCtx.scale(-1, 1);
      compositorCtx.drawImage(camEl, 0, 0, cw, ch);
      compositorCtx.restore();
    } else {
      compositorCtx.drawImage(camEl, 0, 0, cw, ch);
    }
    compositorCtx.save();
    compositorCtx.globalCompositeOperation = 'screen';
    compositorCtx.drawImage(stage, 0, 0, cw, ch);
    compositorCtx.restore();
  }
  compositorRafId = requestAnimationFrame(compositorTick);
}

async function startRecording(): Promise<void> {
  if (isRecording || isStartingRecording) return;
  isStartingRecording = true;
  if (!camEl.videoWidth) {
    showToast('카메라 준비 안 됨. 잠시 후 다시 시도.', 'err');
    isStartingRecording = false;
    return;
  }

  const mime = pickRecorderMime();
  if (!mime) {
    showToast('이 브라우저는 영상 녹화 미지원. iOS 16.4+ 또는 Chrome/Firefox 최신 사용.', 'err', 6000);
    isStartingRecording = false;
    return;
  }

  // Compositor canvas — same size as camera stream.
  compositorCanvas = document.createElement('canvas');
  compositorCanvas.width = camEl.videoWidth;
  compositorCanvas.height = camEl.videoHeight;
  // Append to DOM offscreen — some browsers (especially mobile Safari)
  // don't produce frames from captureStream() unless the canvas is in
  // the rendering tree. Pure document.createElement canvases sometimes
  // freeze captureStream output.
  compositorCanvas.style.cssText = 'position:absolute;left:-99999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
  document.body.appendChild(compositorCanvas);

  compositorCtx = compositorCanvas.getContext('2d');
  if (!compositorCtx) {
    compositorCanvas.remove();
    compositorCanvas = null;
    showToast('compositor 2d context 생성 실패.', 'err');
    isStartingRecording = false;
    return;
  }

  try {
    compositorStream = (compositorCanvas as HTMLCanvasElement & { captureStream: (fps?: number) => MediaStream }).captureStream(30);
  } catch (e) {
    showToast(`captureStream 실패: ${(e as Error).message}`, 'err', 6000);
    compositorCanvas.remove();
    compositorCanvas = null;
    compositorCtx = null;
    isStartingRecording = false;
    return;
  }

  recordedChunks = [];
  try {
    mediaRecorder = new MediaRecorder(compositorStream, {
      mimeType: mime,
      videoBitsPerSecond: 8_000_000,
    });
  } catch (e) {
    showToast(`MediaRecorder 생성 실패: ${(e as Error).message}`, 'err', 6000);
    compositorStream.getTracks().forEach((t) => t.stop());
    compositorStream = null;
    compositorCanvas.remove();
    compositorCanvas = null;
    compositorCtx = null;
    isStartingRecording = false;
    return;
  }

  mediaRecorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) recordedChunks.push(e.data);
  };
  mediaRecorder.onerror = (e: Event) => {
    showToast(`녹화 에러: ${(e as ErrorEvent).message || 'unknown'}`, 'err', 6000);
  };
  mediaRecorder.onstop = async () => {
    const totalBytes = recordedChunks.reduce((a, b) => a + b.size, 0);

    if (recordedChunks.length === 0 || totalBytes === 0) {
      showToast(`녹화 데이터 0 byte. 너무 짧게 녹화했거나 compositor 프레임 못 받음. 1초 이상 녹화 필요.`, 'err', 7000);
      return;
    }

    const blob = new Blob(recordedChunks, { type: mime });
    const ext = mime.includes('mp4') ? 'mp4' : 'webm';
    const filename = `naruto-ar-${Date.now()}.${ext}`;
    const sizeMB = (blob.size / 1024 / 1024).toFixed(1);

    showToast(`저장 중... (${sizeMB}MB ${ext.toUpperCase()})`, 'info', 2000);

    const file = new File([blob], filename, { type: mime });

    // 1차: Web Share API
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Naruto AR' });
        showToast(`✅ 공유 완료 (${sizeMB}MB)`, 'ok');
        return;
      } catch (e) {
        const err = e as { name?: string };
        if (err?.name === 'AbortError') {
          showToast('공유 취소됨', 'info');
          return;
        }
        // share failed for other reason — fall through to download
      }
    }

    // 2차: <a download>
    try {
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: filename });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      showToast(`✅ 다운로드 (${sizeMB}MB ${ext.toUpperCase()}) — 다운로드 폴더 확인`, 'ok', 6000);
    } catch (e) {
      showToast(`저장 실패: ${(e as Error).message}`, 'err', 8000);
    }
  };

  try {
    mediaRecorder.start(1000); // emit chunk every 1s
  } catch (e) {
    showToast(`녹화 시작 실패: ${(e as Error).message}`, 'err', 6000);
    if (compositorStream) {
      compositorStream.getTracks().forEach((t) => t.stop());
      compositorStream = null;
    }
    compositorCanvas.remove();
    compositorCanvas = null;
    compositorCtx = null;
    isStartingRecording = false;
    return;
  }

  isRecording = true;
  isStartingRecording = false;
  recordStartTs = Date.now();
  lastCompositorTs = 0;
  recBtn.classList.add('recording');
  recTimer.hidden = false;
  // Disable shutter while recording — reduces accidental snapshot during
  // a take and keeps user mental model clean (one capture mode at a time).
  shutterBtn.disabled = true;
  updateRecTimer();
  recTimerInterval = window.setInterval(updateRecTimer, 500);
  // Kick off independent compositor RAF.
  compositorTick();
  showToast(`● 녹화 시작 (${mime.includes('mp4') ? 'MP4' : 'WebM'})`, 'info', 2500);
}

function stopRecording(): void {
  if (!isRecording || !mediaRecorder) return;
  // Force emit of the final chunk before stopping. Without this, very
  // short recordings can end with 0 chunks.
  try { mediaRecorder.requestData(); } catch (_) { /* not always supported */ }
  try { mediaRecorder.stop(); } catch (_) { /* already stopped */ }

  if (recTimerInterval) {
    clearInterval(recTimerInterval);
    recTimerInterval = 0;
  }
  if (compositorRafId) {
    cancelAnimationFrame(compositorRafId);
    compositorRafId = 0;
  }
  if (compositorStream) {
    compositorStream.getTracks().forEach((t) => t.stop());
    compositorStream = null;
  }
  isRecording = false;
  if (compositorCanvas) {
    compositorCanvas.remove();
    compositorCanvas = null;
  }
  compositorCtx = null;
  recBtn.classList.remove('recording');
  recTimer.hidden = true;
  shutterBtn.disabled = false;
}

recBtn.addEventListener('click', () => {
  if (isRecording) stopRecording();
  else startRecording();
});

// ===== Tab visibility =====
// When the user backgrounds the tab, browsers freeze the camera frames
// and rAF callbacks. If a recording is in progress the resulting file
// has a frozen tail (last frame repeated for the entire duration the tab
// was hidden). Auto-stop on hide so the saved file matches what the user
// actually captured.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (isRecording) {
    showToast('백그라운드 전환됨 — 녹화 자동 정지', 'info', 4000);
    stopRecording();
  }
});

// ===== Service Worker registration: TEMPORARILY DISABLED =====
// SW caused stale-bundle issues across deploys for one user. Until we have
// a proper caching strategy (versioned bundles + clean install/activate),
// the page runs as a plain static site. PWA install button still works
// without a SW (some browsers warn but it's allowed); installability with
// full PWA polish will return when SW is re-introduced.

startCamera();
