// naruto-ar-cam — main entry. Cleanroom hand detection + custom canvas effects.
// Original concept inspired by gprem09/naruto. All effect rendering is original.

(() => {
  'use strict';

  const params = new URLSearchParams(location.search);
  const DEBUG = params.has('debug');

  // Silence MediaPipe's WASM stderr spam. The native side prints raw C++
  // stack traces on every transient frame error, which (combined with browser
  // devtools extensions hooking each console call) freezes the page.
  (() => {
    const origError = console.error;
    const origWarn = console.warn;
    const NOISE = /hands_solution_simd_wasm|calculator_graph|image_to_tensor_utils|roi->width|WebGL: INVALID_VALUE|gl_context\.cc|gl_context_webgl\.cc/;
    const isNoise = (args) => NOISE.test(String(args?.[0] ?? ''));
    console.error = function (...args) { if (!isNoise(args)) origError.apply(console, args); };
    console.warn = function (...args) { if (!isNoise(args)) origWarn.apply(console, args); };
  })();

  const camEl = document.getElementById('cam');
  const stage = document.getElementById('stage');
  const ctx = stage.getContext('2d');
  const loadingEl = document.getElementById('loading');
  const loadingText = document.getElementById('loadingText');
  const errorEl = document.getElementById('error');
  const errorText = document.getElementById('errorText');
  const retryBtn = document.getElementById('retryBtn');
  const toggleSkBtn = document.getElementById('toggleSkeleton');
  const toggleCamBtn = document.getElementById('toggleCam');
  const debugEl = document.getElementById('debug');

  let showSkeleton = true;
  let facingMode = 'user';
  let stream = null;
  let hands = null;
  let rafRunning = false;
  let sendInFlight = false;
  let errorThrottle = 0;
  let lastError = null;
  let frameCount = 0;
  let lastFpsTs = performance.now();
  let fps = 0;

  // Per-hand power state (0..1). Index 0 = Left palm, 1 = Right palm.
  const power = [0, 0];
  const POWER_RAMP = 0.06;
  const POWER_DECAY = 0.12;

  // ===== Hand-open detection (cleanroom) =====
  // Classic heuristic: a fingertip is "extended" when its distance to wrist
  // exceeds the corresponding PIP joint's distance to wrist.
  // Open hand := 3+ of {index, middle, ring, pinky} extended.
  const TIP_IDX = [8, 12, 16, 20];
  const PIP_IDX = [6, 10, 14, 18];

  function isHandOpen(landmarks) {
    const wrist = landmarks[0];
    let extended = 0;
    for (let i = 0; i < TIP_IDX.length; i++) {
      const tip = landmarks[TIP_IDX[i]];
      const pip = landmarks[PIP_IDX[i]];
      const dTip = Math.hypot(tip.x - wrist.x, tip.y - wrist.y);
      const dPip = Math.hypot(pip.x - wrist.x, pip.y - wrist.y);
      if (dTip > dPip) extended++;
    }
    return extended >= 3;
  }

  // Estimate palm scale from index-MCP -> pinky-MCP distance, in screen px.
  function palmScale(landmarks, w, h) {
    const a = landmarks[5];
    const b = landmarks[17];
    return Math.hypot((a.x - b.x) * w, (a.y - b.y) * h) / 80;
  }

  function palmCenter(landmarks, w, h) {
    // Midpoint of wrist (0) and middle-MCP (9), in mirrored screen coords.
    const wrist = landmarks[0];
    const mid = landmarks[9];
    const x = ((wrist.x + mid.x) / 2);
    const y = ((wrist.y + mid.y) / 2);
    return { x: (1 - x) * w, y: y * h };
  }

  // ===== Effects =====
  function drawSkeleton(landmarks, w, h) {
    if (!showSkeleton) return;
    const CONNECTIONS = [
      [0,1],[1,2],[2,3],[3,4],
      [0,5],[5,6],[6,7],[7,8],
      [5,9],[9,10],[10,11],[11,12],
      [9,13],[13,14],[14,15],[15,16],
      [13,17],[17,18],[18,19],[19,20],
      [0,17],
    ];
    ctx.save();
    ctx.shadowBlur = 8;
    ctx.shadowColor = '#00fbff';
    ctx.strokeStyle = '#00d4ff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (const [a, b] of CONNECTIONS) {
      const p = landmarks[a], q = landmarks[b];
      ctx.moveTo((1 - p.x) * w, p.y * h);
      ctx.lineTo((1 - q.x) * w, q.y * h);
    }
    ctx.stroke();
    ctx.fillStyle = '#fff';
    for (const lm of landmarks) {
      ctx.beginPath();
      ctx.arc((1 - lm.x) * w, lm.y * h, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Rasengan: rotating chakra sphere (left palm).
  function drawRasengan(x, y, scale, alpha, t) {
    const r = 70 * scale;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = 'screen';

    // Outer halo
    const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.8);
    halo.addColorStop(0, 'rgba(160, 220, 255, 0.55)');
    halo.addColorStop(0.5, 'rgba(60, 140, 240, 0.25)');
    halo.addColorStop(1, 'rgba(0, 50, 180, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(-r * 1.8, -r * 1.8, r * 3.6, r * 3.6);

    // Core orb
    const core = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    core.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    core.addColorStop(0.35, 'rgba(190, 235, 255, 0.85)');
    core.addColorStop(0.75, 'rgba(70, 160, 255, 0.6)');
    core.addColorStop(1, 'rgba(20, 80, 200, 0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Spinning chakra rings
    ctx.rotate(t * 0.006);
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 4);
      const wobble = 0.4 + 0.3 * Math.sin(t * 0.012 + i * 1.5);
      ctx.strokeStyle = `rgba(190, 230, 255, ${wobble})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.95, r * 0.32, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Inner sparks
    for (let i = 0; i < 6; i++) {
      const a = (t * 0.02 + i * Math.PI / 3) % (Math.PI * 2);
      const sx = Math.cos(a) * r * 0.6;
      const sy = Math.sin(a) * r * 0.6;
      ctx.fillStyle = 'rgba(220, 245, 255, 0.9)';
      ctx.beginPath();
      ctx.arc(sx, sy, 2 + Math.random() * 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Chidori: lightning bolts radiating from palm (right palm).
  function drawChidori(x, y, scale, alpha, t) {
    const len = 130 * scale;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = 'screen';
    ctx.shadowBlur = 18;
    ctx.shadowColor = '#a0e0ff';

    const bolts = 9;
    for (let b = 0; b < bolts; b++) {
      const baseAngle = (Math.PI * 2 * b) / bolts;
      const angle = baseAngle + Math.sin(t * 0.06 + b * 1.7) * 0.18;
      ctx.strokeStyle = `rgba(${190 + Math.random() * 50}, ${235 + Math.random() * 20}, 255, ${0.65 + Math.random() * 0.3})`;
      ctx.lineWidth = 1.5 + Math.random() * 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      const segments = 7;
      for (let i = 1; i <= segments; i++) {
        const dist = (len * i) / segments;
        const jitter = 22 * (i / segments);
        const cx = Math.cos(angle) * dist + (Math.random() - 0.5) * jitter;
        const cy = Math.sin(angle) * dist + (Math.random() - 0.5) * jitter;
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }

    // Core flash
    const flash = ctx.createRadialGradient(0, 0, 0, 0, 0, 36 * scale);
    flash.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    flash.addColorStop(0.5, 'rgba(180, 230, 255, 0.5)');
    flash.addColorStop(1, 'rgba(80, 180, 255, 0)');
    ctx.fillStyle = flash;
    ctx.fillRect(-50, -50, 100, 100);

    ctx.restore();
  }

  // ===== Frame loop =====
  function onResults(res) {
    const w = stage.width = camEl.videoWidth || stage.clientWidth;
    const h = stage.height = camEl.videoHeight || stage.clientHeight;
    const t = performance.now();

    ctx.clearRect(0, 0, w, h);

    // Subtle dark vignette for contrast
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    let leftActive = false, rightActive = false;

    if (res.multiHandLandmarks && res.multiHandedness) {
      res.multiHandLandmarks.forEach((landmarks, i) => {
        const handed = res.multiHandedness[i];
        // MediaPipe reports handedness as if image is NOT mirrored. Since we
        // mirror the canvas via CSS scaleX(-1), MediaPipe's "Right" is the
        // user's actual left, and vice versa.
        const isUserRight = handed.label === 'Left';
        const idx = isUserRight ? 1 : 0;

        drawSkeleton(landmarks, w, h);

        const open = isHandOpen(landmarks);
        power[idx] += open ? POWER_RAMP : -POWER_DECAY;
        power[idx] = Math.max(0, Math.min(1, power[idx]));

        if (power[idx] > 0.02) {
          const center = palmCenter(landmarks, w, h);
          const scale = Math.max(0.7, palmScale(landmarks, w, h));
          if (isUserRight) {
            drawChidori(center.x, center.y, scale, power[idx], t);
            rightActive = true;
          } else {
            drawRasengan(center.x, center.y, scale, power[idx], t);
            leftActive = true;
          }
        }
      });
    }

    if (!leftActive) power[0] = Math.max(0, power[0] - POWER_DECAY);
    if (!rightActive) power[1] = Math.max(0, power[1] - POWER_DECAY);

    // FPS calc
    frameCount++;
    if (t - lastFpsTs > 500) {
      fps = Math.round((frameCount * 1000) / (t - lastFpsTs));
      frameCount = 0;
      lastFpsTs = t;
    }

    if (DEBUG) renderDebug();
  }

  function renderDebug() {
    debugEl.hidden = false;
    const ua = navigator.userAgent.slice(0, 60);
    const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
    const lines = [
      `UA: ${ua}...`,
      `standalone: ${standalone}`,
      `facing: ${facingMode}  fps: ${fps}`,
      `canShare(files): ${navigator.canShare ? !!navigator.canShare({ files: [new File([''], 't.txt', { type: 'text/plain' })] }) : 'n/a'}`,
      `MR mp4/avc1: ${typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/mp4;codecs=avc1')}`,
      `MR webm/vp9: ${typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/webm;codecs=vp9')}`,
      `power L:${power[0].toFixed(2)} R:${power[1].toFixed(2)}`,
      lastError ? `ERR: ${lastError}` : '',
    ];
    debugEl.textContent = lines.filter(Boolean).join('\n');
  }

  // ===== Camera + MediaPipe init =====
  async function startCamera() {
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
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        stream = null;
      }
      if (hands) {
        try { await hands.close?.(); } catch (_) { /* ignore */ }
        hands = null;
      }
      // Let any in-flight RAF callback see rafRunning=false and bail.
      await new Promise((r) => setTimeout(r, 50));

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('이 브라우저는 카메라 API(getUserMedia)를 지원하지 않음. HTTPS인지, 최신 브라우저인지 확인.');
      }

      // Fallback chain — facingMode-aware request first, then progressively
      // looser. PC webcams often lack facingMode metadata so the strict
      // attempt can fail with OverconstrainedError on otherwise-fine setups.
      const attempts = [
        { video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
        { video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
        { video: true, audio: false },
      ];
      let gumErr = null;
      for (const c of attempts) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(c);
          gumErr = null;
          break;
        } catch (e) {
          gumErr = e;
          // NotAllowedError won't be solved by relaxing constraints — bail early.
          if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') throw e;
        }
      }
      if (!stream) throw gumErr || new Error('getUserMedia 실패: 카메라를 찾지 못함');

      camEl.srcObject = stream;
      await camEl.play();

      // Wait for actual video dimensions. play() resolves before the first
      // frame is decoded; sending to MediaPipe before then causes ROI errors.
      await new Promise((resolve, reject) => {
        if (camEl.videoWidth > 0 && camEl.videoHeight > 0) return resolve();
        const onReady = () => {
          if (camEl.videoWidth > 0 && camEl.videoHeight > 0) {
            camEl.removeEventListener('loadeddata', onReady);
            camEl.removeEventListener('canplay', onReady);
            resolve();
          }
        };
        camEl.addEventListener('loadeddata', onReady);
        camEl.addEventListener('canplay', onReady);
        setTimeout(() => reject(new Error('비디오 메타데이터 로드 타임아웃 (5s). 카메라 드라이버/권한 확인.')), 5000);
      });

      loadingText.textContent = '손추적 모델 로딩 중...';

      if (typeof Hands === 'undefined') {
        throw new Error('MediaPipe Hands 로드 실패. 네트워크 확인 후 새로고침.');
      }
      hands = new Hands({
        locateFile: (f) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4/${f}`,
      });
      hands.setOptions({
        maxNumHands: 2,
        modelComplexity: 1,
        minDetectionConfidence: 0.6,
        minTrackingConfidence: 0.6,
      });
      hands.onResults(onResults);

      // Roll our own RAF loop. MediaPipe's Camera utility would call
      // getUserMedia itself and clash with our facingMode-aware setup, and
      // also pumps frames before the <video> has real dimensions, which
      // makes MediaPipe spam "ROI width and height must be > 0" on every tick.
      if (!rafRunning) startFrameLoop();

      loadingEl.hidden = true;
    } catch (e) {
      lastError = String(e?.message || e);
      console.error(e);
      loadingEl.hidden = true;
      errorEl.hidden = false;
      errorText.textContent = describeError(e);
    }
  }

  function startFrameLoop() {
    rafRunning = true;
    const tick = () => {
      if (!rafRunning) return;
      // Only feed MediaPipe once the <video> reports real dimensions AND
      // there is no in-flight send. Skipping early frames is the difference
      // between a working app and a console firehose.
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
          .catch((e) => {
            if (errorThrottle++ % 120 === 0) {
              lastError = String(e?.message || e);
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

  function describeError(e) {
    const name = e && e.name;
    let friendly;
    if (name === 'NotAllowedError') {
      friendly = '카메라 권한이 차단됨.\n\n📱 Android Chrome 권한 리셋:\n1) 주소창 왼쪽 🔒 또는 ⓘ 탭\n2) "권한" → "카메라" → "허용"\n3) 페이지 새로고침\n\n위 옵션이 없으면:\nAndroid 설정 → 앱 → Chrome → 권한 → 카메라 → 허용';
    } else if (name === 'NotFoundError') {
      friendly = '카메라를 찾지 못함. ⇄ 버튼으로 전후면 토글 시도.';
    } else if (name === 'NotReadableError') {
      friendly = '카메라가 다른 앱(줌/카톡카메라 등)에 점유됨. 그 앱 종료 후 새로고침.';
    } else if (name === 'OverconstrainedError') {
      friendly = '카메라 사양 미달. ⇄ 버튼으로 다른 카메라 시도.';
    } else if (e?.message?.includes('MediaPipe')) {
      friendly = e.message;
    } else if (!navigator.mediaDevices) {
      friendly = '브라우저가 카메라 API를 지원하지 않음. Chrome/Samsung Internet 최신 버전으로 업데이트 후 재시도.';
    } else {
      friendly = e?.message || '알 수 없는 오류. 새로고침 후 다시 시도.';
    }
    return friendly + (name ? `\n\n[${name}]` : '');
  }

  // ===== UI handlers =====
  toggleSkBtn.addEventListener('click', () => {
    showSkeleton = !showSkeleton;
    toggleSkBtn.style.opacity = showSkeleton ? '1' : '0.45';
  });

  toggleCamBtn.addEventListener('click', () => {
    facingMode = facingMode === 'user' ? 'environment' : 'user';
    startCamera();
  });

  retryBtn.addEventListener('click', startCamera);

  // ===== Service Worker =====
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch((e) => {
        console.warn('SW register failed', e);
      });
    });
  }

  startCamera();
})();
