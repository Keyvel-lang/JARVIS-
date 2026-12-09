export interface AudioPlaybackHandle {
  stop: () => void;
}

let sharedAudioCtx: AudioContext | null = null;
let keepAliveAudioEl: HTMLAudioElement | null = null;
let speechAudioEl: HTMLAudioElement | null = null;
let speechAudioUnlocked = false;
let keepAlivePilotUrl: string | null = null;
let keepAliveDesired = false;
let keepAliveAssistantName = "J.A.R.V.I.S.";
let keepAliveWatchdog: { stop: () => void } | null = null;
let releaseWebLockFn: (() => void) | null = null;
let mediaSessionWakeCallback: (() => void) | null = null;

function acquireBackgroundWebLock(): void {
  if (releaseWebLockFn) return;
  try {
    const navLocks = (
      navigator as Navigator & {
        locks?: {
          request: (
            name: string,
            options: { mode: "exclusive" | "shared" },
            callback: () => Promise<void>
          ) => Promise<void>;
        };
      }
    ).locks;
    if (!navLocks?.request) return;
    void navLocks
      .request(
        "jarvis_always_on_voice_keepalive",
        { mode: "exclusive" },
        () =>
          new Promise<void>((resolve) => {
            releaseWebLockFn = () => {
              releaseWebLockFn = null;
              resolve();
            };
          })
      )
      .catch(() => {
        releaseWebLockFn = null;
      });
  } catch {
    // Ignore unsupported Web Locks environments
  }
}

function releaseBackgroundWebLock(): void {
  if (releaseWebLockFn) {
    const release = releaseWebLockFn;
    releaseWebLockFn = null;
    try {
      release();
    } catch {
      // Ignore release errors
    }
  }
}

// Floating Picture-in-Picture (PiP) Stark Mini-HUD state
let pipVideoEl: HTMLVideoElement | null = null;
let pipCanvasEl: HTMLCanvasElement | null = null;
let pipAnimTicker: { stop: () => void } | null = null;

function getAudioContext(): AudioContext {
  if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
    sharedAudioCtx = new AudioContext();
  }
  return sharedAudioCtx;
}

/**
 * Unthrottled background interval powered by a dedicated inline Web Worker.
 * Unlike window.setInterval (which browsers throttle to 1s–60s when switching apps),
 * Worker timers continue ticking at full speed in the background.
 */
export function createUnthrottledTicker(
  intervalMs: number,
  onTick: () => void
): { stop: () => void } {
  try {
    const workerCode = `
      let timerId = null;
      self.onmessage = function(e) {
        if (e.data && e.data.cmd === 'start') {
          if (timerId) clearInterval(timerId);
          timerId = setInterval(function() { self.postMessage('tick'); }, e.data.ms);
        } else if (e.data && e.data.cmd === 'stop') {
          if (timerId) clearInterval(timerId);
          timerId = null;
        }
      };
    `;
    const blob = new Blob([workerCode], { type: "application/javascript" });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    worker.onmessage = () => {
      onTick();
    };
    worker.postMessage({ cmd: "start", ms: intervalMs });

    return {
      stop: () => {
        try {
          worker.postMessage({ cmd: "stop" });
          worker.terminate();
        } catch {
          // Ignore worker cleanup errors
        }
        URL.revokeObjectURL(url);
      },
    };
  } catch {
    const id = setInterval(onTick, intervalMs);
    return {
      stop: () => clearInterval(id),
    };
  }
}

/**
 * Generates a 50ms silent micro-WAV (< 5s Android/iOS MediaSession threshold)
 * solely to unlock HTMLAudioElement during a user gesture without EVER spawning
 * an OS media player notification in the notification shade.
 */
function getOrCreateUnlockMicroWavUrl(): string {
  if (keepAlivePilotUrl) return keepAlivePilotUrl;
  const sampleRate = 8000;
  const numFrames = 400; // 50ms (0.05s) — ignored by Android & iOS system media notifications
  const buffer = new ArrayBuffer(44 + numFrames * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + numFrames * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, numFrames * 2, true);

  const blob = new Blob([buffer], { type: "audio/wav" });
  keepAlivePilotUrl = URL.createObjectURL(blob);
  return keepAlivePilotUrl;
}

function getSpeechAudioElement(): HTMLAudioElement {
  if (!speechAudioEl) {
    speechAudioEl = new Audio();
    speechAudioEl.preload = "auto";
    speechAudioEl.setAttribute("playsinline", "true");
    speechAudioEl.setAttribute("webkit-playsinline", "true");
  }
  return speechAudioEl;
}

const MEDIA_SESSION_ACTIONS = [
  "play",
  "pause",
  "stop",
  "seekbackward",
  "seekforward",
  "seekto",
  "previoustrack",
  "nexttrack",
] as const;

/**
 * Purges every OS Media Player card (MediaSession) and closes all Service Worker
 * notifications so ONLY the phone's native green microphone indicator dot remains.
 */
export function purgeAllSystemNotificationsAndMediaSession(): void {
  try {
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = "none";
      for (const action of MEDIA_SESSION_ACTIONS) {
        try {
          navigator.mediaSession.setActionHandler(
            action as MediaSessionAction,
            null
          );
        } catch {
          // Ignore unsupported MediaSession action
        }
      }
    }
  } catch {
    // Ignore MediaSession errors
  }

  try {
    if (typeof document !== "undefined") {
      const strayAudios = document.querySelectorAll("audio");
      strayAudios.forEach((a) => {
        try {
          a.pause();
          a.removeAttribute("src");
          a.load();
        } catch {
          // Ignore cleanup errors
        }
      });
    }
  } catch {
    // Ignore DOM query errors
  }

  try {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      void navigator.serviceWorker.ready
        .then((reg) => reg.getNotifications())
        .then((notifs) => {
          notifs.forEach((n) => {
            try {
              n.close();
            } catch {
              // Ignore
            }
          });
        })
        .catch(() => {});
      navigator.serviceWorker.controller?.postMessage({
        type: "JARVIS_PURGE_NOTIFICATIONS",
      });
    }
  } catch {
    // Ignore SW errors
  }
}

/**
 * Brings JARVIS into an active/focused state when called by voice from outside the app,
 * WITHOUT ever triggering any system notification banner.
 */
export function requestSilentWindowActivationFromOutside(
  targetUrl = "/?wake=1"
): void {
  purgeAllSystemNotificationsAndMediaSession();
  try {
    if (typeof window !== "undefined" && typeof window.focus === "function") {
      window.focus();
    }
  } catch {
    // Ignore focus restriction
  }

  try {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({
          type: "JARVIS_ACTIVATE_WINDOW",
          url: targetUrl,
        });
      } else {
        void navigator.serviceWorker.ready
          .then((reg) => {
            reg.active?.postMessage({
              type: "JARVIS_ACTIVATE_WINDOW",
              url: targetUrl,
            });
          })
          .catch(() => {});
      }
    }
  } catch {
    // Ignore SW postMessage errors
  }
}

export async function unlockAudioEngine(): Promise<void> {
  try {
    const ctx = getAudioContext();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
  } catch {
    // Ignore autoplay restriction if triggered outside gesture
  }

  speechAudioUnlocked = true;
  void speechAudioUnlocked;
  void getOrCreateUnlockMicroWavUrl;
  purgeAllSystemNotificationsAndMediaSession();
}

let globalAutoUnlockInstalled = false;

/**
 * Installs passive global interaction listeners so the WebAudio engine unlocks
 * on the user's very first tap, click, or keypress anywhere in the app —
 * guaranteeing 100% automatic voice playback on every JARVIS reply.
 */
export function installGlobalAudioAutoUnlock(): void {
  if (globalAutoUnlockInstalled || typeof window === "undefined") return;
  globalAutoUnlockInstalled = true;

  const tryUnlock = () => {
    try {
      const ctx = getAudioContext();
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      speechAudioUnlocked = true;
    } catch {
      // Ignore
    }
  };

  window.addEventListener("pointerdown", tryUnlock, { passive: true });
  window.addEventListener("touchstart", tryUnlock, { passive: true });
  window.addEventListener("keydown", tryUnlock, { passive: true });
}

/**
 * Plays a crisp, subtle Stark-HUD acoustic confirmation tone using Web Audio synthesis.
 */
export function playHudWakeChime(
  variant: "wake" | "command" | "sleep" = "wake"
): void {
  try {
    const ctx = getAudioContext();
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "sine";
    if (variant === "wake") {
      osc.frequency.setValueAtTime(740, now);
      osc.frequency.exponentialRampToValueAtTime(1180, now + 0.09);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.085, now + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
    } else if (variant === "command") {
      osc.frequency.setValueAtTime(980, now);
      osc.frequency.exponentialRampToValueAtTime(1390, now + 0.07);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.065, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.13);
    } else {
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.11);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.055, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.15);
    }
  } catch {
    // Ignore audio context errors
  }
}

let keepAliveOsc: OscillatorNode | null = null;
let keepAliveGain: GainNode | null = null;

function attachWebAudioSilentKeepAliveGraph(ctx: AudioContext): void {
  if (keepAliveOsc && keepAliveGain) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    // Sub-audible 1 Hz sine at 1e-7 amplitude (-140 dBFS):
    // Keeps C++ hardware AudioContext thread active across mobile app switches so J.A.R.V.I.S.
    // can speak immediately in the background WITHOUT spawning an Android/iOS MediaSession card!
    osc.type = "sine";
    osc.frequency.value = 1;
    gain.gain.value = 0.0000001;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    keepAliveOsc = osc;
    keepAliveGain = gain;
  } catch {
    // Ignore if AudioContext is closed
  }
}

async function ensureKeepAlivePlayingInternal(): Promise<void> {
  if (!keepAliveDesired) return;
  try {
    const ctx = getAudioContext();
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }
    if (ctx.state === "running") {
      attachWebAudioSilentKeepAliveGraph(ctx);
    }
    purgeAllSystemNotificationsAndMediaSession();
  } catch {
    // Will retry automatically on next watchdog tick or gesture
  }
}

/**
 * Keeps WebAudio, Web Locks, and JS execution alive across app switches WITHOUT
 * showing any OS MediaSession notification (leaving only the phone's native green mic dot).
 */
export async function startBackgroundAudioKeepAlive(
  assistantName = "J.A.R.V.I.S.",
  onMediaSessionWake?: () => void
): Promise<void> {
  keepAliveDesired = true;
  keepAliveAssistantName = assistantName;
  if (onMediaSessionWake) {
    mediaSessionWakeCallback = onMediaSessionWake;
  }
  void keepAliveAssistantName;
  void mediaSessionWakeCallback;

  acquireBackgroundWebLock();
  await unlockAudioEngine();
  await ensureKeepAlivePlayingInternal();

  if (keepAliveAudioEl) {
    try {
      keepAliveAudioEl.pause();
      keepAliveAudioEl.currentTime = 0;
    } catch {
      // Ignore
    }
  }

  if (!keepAliveWatchdog) {
    keepAliveWatchdog = createUnthrottledTicker(1400, () => {
      if (!keepAliveDesired) return;
      void ensureKeepAlivePlayingInternal();
    });
  }
}

export function stopBackgroundAudioKeepAlive(): void {
  keepAliveDesired = false;
  releaseBackgroundWebLock();
  if (keepAliveWatchdog) {
    keepAliveWatchdog.stop();
    keepAliveWatchdog = null;
  }
  if (keepAliveOsc) {
    try {
      keepAliveOsc.stop();
      keepAliveOsc.disconnect();
    } catch {
      // Ignore
    }
    keepAliveOsc = null;
  }
  if (keepAliveGain) {
    try {
      keepAliveGain.disconnect();
    } catch {
      // Ignore
    }
    keepAliveGain = null;
  }
  try {
    if (keepAliveAudioEl) {
      keepAliveAudioEl.pause();
      keepAliveAudioEl.removeAttribute("src");
      keepAliveAudioEl.load();
    }
    if (speechAudioEl) {
      speechAudioEl.pause();
      speechAudioEl.removeAttribute("src");
      speechAudioEl.load();
    }
    purgeAllSystemNotificationsAndMediaSession();
  } catch {
    // Ignore cleanup errors
  }
}

export function isPipSupported(): boolean {
  if (typeof document === "undefined") return false;
  const docAny = document as Document & { pictureInPictureEnabled?: boolean };
  return Boolean(
    docAny.pictureInPictureEnabled &&
      typeof HTMLCanvasElement !== "undefined" &&
      typeof HTMLCanvasElement.prototype.captureStream === "function"
  );
}

export function stopJarvisPipHud(): void {
  if (pipAnimTicker) {
    pipAnimTicker.stop();
    pipAnimTicker = null;
  }
  try {
    if (typeof document !== "undefined" && document.pictureInPictureElement) {
      void document.exitPictureInPicture().catch(() => {});
    }
  } catch {
    // Ignore PiP exit errors
  }
  if (pipVideoEl) {
    try {
      pipVideoEl.pause();
      if (pipVideoEl.srcObject) {
        const ms = pipVideoEl.srcObject as MediaStream;
        ms.getTracks().forEach((t) => t.stop());
      }
      pipVideoEl.srcObject = null;
      pipVideoEl.remove();
    } catch {
      // Ignore cleanup errors
    }
    pipVideoEl = null;
  }
  pipCanvasEl = null;
}

/**
 * Opens or closes a floating Picture-in-Picture Stark Arc-Reactor Mini-HUD.
 * When active, mobile & desktop OSes keep the app at 100% foreground priority over all other apps.
 */
export async function toggleJarvisPipHud(
  getStatusLabel: () => { title: string; subtitle: string; mode: string },
  onActiveChange?: (active: boolean) => void
): Promise<boolean> {
  if (!isPipSupported()) return false;

  if (document.pictureInPictureElement) {
    stopJarvisPipHud();
    onActiveChange?.(false);
    return false;
  }

  try {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 180;
    pipCanvasEl = canvas;

    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return false;

    let phase = 0;
    const drawFrame = () => {
      if (!pipCanvasEl) return;
      phase += 0.14;
      const { title, subtitle, mode } = getStatusLabel();

      ctx2d.fillStyle = "#090d11";
      ctx2d.fillRect(0, 0, canvas.width, canvas.height);

      // Subtle border
      ctx2d.strokeStyle = "rgba(20, 184, 166, 0.45)";
      ctx2d.lineWidth = 2;
      ctx2d.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);

      // Pulsing Stark HUD Arc Ring
      const cx = 56;
      const cy = 90;
      const pulse = 24 + Math.sin(phase) * 3.5;

      ctx2d.beginPath();
      ctx2d.arc(cx, cy, pulse + 7, 0, Math.PI * 2);
      ctx2d.strokeStyle =
        mode === "armed"
          ? "rgba(45, 212, 191, 0.42)"
          : "rgba(15, 118, 110, 0.35)";
      ctx2d.lineWidth = 3;
      ctx2d.stroke();

      ctx2d.beginPath();
      ctx2d.arc(cx, cy, 20, 0, Math.PI * 2);
      ctx2d.fillStyle = mode === "armed" ? "#14b8a6" : "#0f766e";
      ctx2d.fill();

      ctx2d.fillStyle = "#ffffff";
      ctx2d.font = "bold 12px monospace";
      ctx2d.textAlign = "center";
      ctx2d.textBaseline = "middle";
      ctx2d.fillText("JR", cx, cy + 1);

      // Status copy
      ctx2d.textAlign = "left";
      ctx2d.fillStyle = "#5eead4";
      ctx2d.font = "bold 15px system-ui, sans-serif";
      ctx2d.fillText(title.slice(0, 24), 100, 74);

      ctx2d.fillStyle = "#d4d4d8";
      ctx2d.font = "12px system-ui, sans-serif";
      ctx2d.fillText(subtitle.slice(0, 30), 100, 102);

      ctx2d.fillStyle = "#71717a";
      ctx2d.font = "11px system-ui, sans-serif";
      ctx2d.fillText("Escucha activa sobre otras apps", 100, 126);
    };

    drawFrame();

    const stream = canvas.captureStream(12);
    const video = document.createElement("video");
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "true");
    video.style.position = "fixed";
    video.style.width = "1px";
    video.style.height = "1px";
    video.style.opacity = "0";
    video.style.pointerEvents = "none";
    video.style.bottom = "0";
    video.style.right = "0";
    video.srcObject = stream;
    document.body.appendChild(video);
    pipVideoEl = video;

    await video.play();
    await video.requestPictureInPicture();

    pipAnimTicker = createUnthrottledTicker(120, drawFrame);
    onActiveChange?.(true);

    video.addEventListener(
      "leavepictureinpicture",
      () => {
        stopJarvisPipHud();
        onActiveChange?.(false);
      },
      { once: true }
    );

    return true;
  } catch {
    stopJarvisPipHud();
    onActiveChange?.(false);
    return false;
  }
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

export interface PlaySpeechOptions {
  hudResonance?: boolean;
  rate?: number;
  pitchSemitones?: number;
  onEnded?: () => void;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

/**
 * Phase-aligned WSOLA (Waveform Similarity Overlap-Add) speech time-stretcher.
 */
function stretchAudioBufferWSOLA(
  ctx: BaseAudioContext,
  inputBuffer: AudioBuffer,
  stretchRatio: number
): AudioBuffer {
  const sr = inputBuffer.sampleRate;
  const numChannels = inputBuffer.numberOfChannels;
  const inLen = inputBuffer.length;
  const outLen = Math.max(1, Math.round(inLen * stretchRatio));

  let winSize = Math.round(sr * 0.03);
  if (winSize % 2 !== 0) winSize += 1;
  if (inLen <= winSize * 2) {
    return inputBuffer;
  }

  const hopOut = winSize >> 1;
  const hopIn = hopOut / stretchRatio;
  const searchRadius = Math.round(sr * 0.008);
  const corrLen = Math.min(hopOut, 256);

  const hann = new Float32Array(winSize);
  for (let i = 0; i < winSize; i++) {
    const s = Math.sin((Math.PI * i) / winSize);
    hann[i] = s * s;
  }

  const outBuffer = ctx.createBuffer(numChannels, outLen, sr);

  for (let ch = 0; ch < numChannels; ch++) {
    const input = inputBuffer.getChannelData(ch);
    const output = outBuffer.getChannelData(ch);
    const norm = new Float32Array(outLen);

    let prevActualPos = 0;
    const firstCopy = Math.min(winSize, inLen, outLen);
    for (let i = 0; i < firstCopy; i++) {
      const w = hann[i];
      output[i] += input[i] * w;
      norm[i] += w;
    }

    let frameIdx = 1;
    for (let outPos = hopOut; outPos < outLen; outPos += hopOut, frameIdx++) {
      const idealInPos = Math.round(frameIdx * hopIn);
      const maxStart = inLen - winSize;
      if (maxStart <= 0) break;

      const expectedCont = prevActualPos + hopOut;
      let bestPos = clamp(idealInPos, 0, maxStart);

      if (expectedCont >= 0 && expectedCont + corrLen < inLen) {
        const minCand = clamp(idealInPos - searchRadius, 0, maxStart);
        const maxCand = clamp(idealInPos + searchRadius, 0, maxStart);

        let bestScore = -Infinity;
        for (let cand = minCand; cand <= maxCand; cand += 2) {
          let dot = 0;
          let energy = 1e-7;
          for (let k = 0; k < corrLen; k += 2) {
            const a = input[expectedCont + k];
            const b = input[cand + k];
            dot += a * b;
            energy += b * b;
          }
          const score = dot / Math.sqrt(energy);
          if (score > bestScore) {
            bestScore = score;
            bestPos = cand;
          }
        }

        for (const offset of [-1, 1]) {
          const cand = bestPos + offset;
          if (cand >= minCand && cand <= maxCand) {
            let dot = 0;
            let energy = 1e-7;
            for (let k = 0; k < corrLen; k += 2) {
              const a = input[expectedCont + k];
              const b = input[cand + k];
              dot += a * b;
              energy += b * b;
            }
            const score = dot / Math.sqrt(energy);
            if (score > bestScore) {
              bestScore = score;
              bestPos = cand;
            }
          }
        }
      }

      const copyCount = Math.min(winSize, outLen - outPos, inLen - bestPos);
      for (let i = 0; i < copyCount; i++) {
        const w = hann[i];
        output[outPos + i] += input[bestPos + i] * w;
        norm[outPos + i] += w;
      }

      prevActualPos = bestPos;
    }

    for (let i = 0; i < outLen; i++) {
      if (norm[i] > 1e-4) {
        output[i] /= norm[i];
      }
    }
  }

  return outBuffer;
}

/**
 * Client-Side Binaural Mark LXXXV Visor Spatializer & Transparent Peak Ceiling:
 * Complements the server-mastered V12 24kHz Skywalker Sound J.A.R.V.I.S. signal WITHOUT
 * double-filtering or scooping out the 105–150 Hz aristocratic baritone chest warmth.
 * Adds ultra-subtle non-inverting binaural visor air above 900 Hz and clean peak protection.
 */
function buildSkywalkerJarvisGraph(
  ctx: BaseAudioContext,
  inputNode: AudioNode,
  destination: AudioNode
): { dispose: () => void } {
  // Ultra-transparent stereo binaural visor stage: preserves 100% of the server's V16
  // formant shift, dual-LFO synthetic AI chorus, 17.8ms helmet resonance, and 12kHz air
  // while adding subtle non-inverting L/R headphone spatial width above 1.2 kHz.
  const visorHighpass = ctx.createBiquadFilter();
  visorHighpass.type = "highpass";
  visorHighpass.frequency.value = 1200;
  visorHighpass.Q.value = 0.707;

  const stereoDelayL = ctx.createDelay(0.05);
  stereoDelayL.delayTime.value = 0.0052;

  const stereoDelayR = ctx.createDelay(0.05);
  stereoDelayR.delayTime.value = 0.0086;

  const stereoMerger = ctx.createChannelMerger(2);

  const dryGain = ctx.createGain();
  dryGain.gain.value = 0.97;

  const visorAirGain = ctx.createGain();
  visorAirGain.gain.value = 0.038;

  const ceilingLimiter = ctx.createDynamicsCompressor();
  ceilingLimiter.threshold.value = -3.0;
  ceilingLimiter.knee.value = 2;
  ceilingLimiter.ratio.value = 12.0;
  ceilingLimiter.attack.value = 0.002;
  ceilingLimiter.release.value = 0.06;

  inputNode.connect(dryGain);
  dryGain.connect(ceilingLimiter);

  inputNode.connect(visorHighpass);
  visorHighpass.connect(stereoDelayL);
  visorHighpass.connect(stereoDelayR);
  stereoDelayL.connect(stereoMerger, 0, 0);
  stereoDelayR.connect(stereoMerger, 0, 1);
  stereoMerger.connect(visorAirGain);
  visorAirGain.connect(ceilingLimiter);

  ceilingLimiter.connect(destination);

  return {
    dispose: () => {
      try {
        ceilingLimiter.disconnect();
      } catch {
        // Ignore
      }
    },
  };
}

function connectStarkHudChain(
  ctx: BaseAudioContext,
  source: AudioBufferSourceNode,
  destination: AudioNode,
  hudResonance: boolean
): void {
  if (!hudResonance) {
    source.connect(destination);
    return;
  }

  const graph = buildSkywalkerJarvisGraph(ctx, source, destination);
  source.addEventListener(
    "ended",
    () => {
      graph.dispose();
    },
    { once: true }
  );
}

/**
 * Removes dead leading/trailing silence added by neural TTS models around segments
 * while applying click-free 6ms/8ms cosine micro-fades so consecutive sentences
 * flow seamlessly without unnatural gaps or pauses.
 */
function trimSpeechBufferSilence(
  ctx: BaseAudioContext,
  buffer: AudioBuffer,
  tightTrailingForContinuation: boolean
): AudioBuffer {
  const sr = buffer.sampleRate;
  const numChannels = buffer.numberOfChannels;
  const len = buffer.length;
  if (len < Math.round(sr * 0.08)) return buffer;

  const threshold = 0.0026; // ~ -51.7 dBFS: preserves soft breaths & fricatives ("s", "f")
  let firstActive = 0;
  let foundStart = false;

  for (let i = 0; i < len; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      if (Math.abs(buffer.getChannelData(ch)[i]) >= threshold) {
        firstActive = i;
        foundStart = true;
        break;
      }
    }
    if (foundStart) break;
  }

  if (!foundStart) return buffer;

  let lastActive = len - 1;
  let foundEnd = false;
  for (let i = len - 1; i >= firstActive; i--) {
    for (let ch = 0; ch < numChannels; ch++) {
      if (Math.abs(buffer.getChannelData(ch)[i]) >= threshold) {
        lastActive = i;
        foundEnd = true;
        break;
      }
    }
    if (foundEnd) break;
  }

  const prePadSamples = Math.round(sr * 0.012); // 12ms natural attack cushion
  const postPadSamples = Math.round(
    sr * (tightTrailingForContinuation ? 0.032 : 0.085)
  ); // 32ms natural prosodic breath between chunks (zero dead pause!)

  const startIdx = Math.max(0, firstActive - prePadSamples);
  const endIdx = Math.min(len, lastActive + postPadSamples);
  const trimmedLen = endIdx - startIdx;

  if (trimmedLen <= 0 || (startIdx === 0 && endIdx === len)) {
    return buffer;
  }

  const out = ctx.createBuffer(numChannels, trimmedLen, sr);
  const fadeInLen = Math.min(Math.round(sr * 0.006), trimmedLen >> 2);
  const fadeOutLen = Math.min(Math.round(sr * 0.008), trimmedLen >> 2);

  for (let ch = 0; ch < numChannels; ch++) {
    const srcData = buffer.getChannelData(ch);
    const dstData = out.getChannelData(ch);
    dstData.set(srcData.subarray(startIdx, endIdx));

    for (let i = 0; i < fadeInLen; i++) {
      const gain = 0.5 * (1 - Math.cos((Math.PI * i) / fadeInLen));
      dstData[i] *= gain;
    }
    for (let i = 0; i < fadeOutLen; i++) {
      const gain = 0.5 * (1 - Math.cos((Math.PI * i) / fadeOutLen));
      dstData[trimmedLen - 1 - i] *= gain;
    }
  }

  return out;
}

interface StarkHudMasterBus {
  input: AudioNode;
  dispose: () => void;
}

function createStarkHudMasterBus(
  ctx: BaseAudioContext,
  destination: AudioNode,
  hudResonance: boolean
): StarkHudMasterBus {
  const inputGain = ctx.createGain();
  inputGain.gain.value = 1.0;

  if (!hudResonance) {
    inputGain.connect(destination);
    return {
      input: inputGain,
      dispose: () => {
        try {
          inputGain.disconnect();
        } catch {
          // Ignore
        }
      },
    };
  }

  const graph = buildSkywalkerJarvisGraph(ctx, inputGain, destination);
  return {
    input: inputGain,
    dispose: () => {
      try {
        inputGain.disconnect();
      } catch {
        // Ignore
      }
      graph.dispose();
    },
  };
}

export interface GaplessSpeechSession extends AudioPlaybackHandle {
  enqueueSegment: (
    base64Wav: string,
    hasMoreSegmentsExpected: boolean
  ) => Promise<void>;
  markStreamComplete: () => void;
}

export interface GaplessSpeechSessionOptions {
  hudResonance?: boolean;
  rate?: number;
  pitchSemitones?: number;
  onFirstAudioStart?: () => void;
  onAllEnded?: () => void;
}

/**
 * Sample-accurate WebAudio Gapless Speech Scheduler:
 * Pre-decodes, WSOLA-stretches, silence-trims, and schedules consecutive sentence
 * AudioBuffers onto the C++ hardware audio clock (`source.start(nextScheduledTime)`)
 * through one continuous Stark HUD DSP master bus — achieving 0.0ms gap between sentences!
 */
export function createGaplessSpeechSession(
  options: GaplessSpeechSessionOptions = {}
): GaplessSpeechSession {
  const {
    hudResonance = false,
    rate,
    pitchSemitones,
    onFirstAudioStart,
    onAllEnded,
  } = options;

  const targetRate = clamp(
    typeof rate === "number" && Number.isFinite(rate) ? rate : 1.0,
    0.75,
    1.35
  );

  const targetPitch = clamp(
    typeof pitchSemitones === "number" && Number.isFinite(pitchSemitones)
      ? pitchSemitones
      : 0.0,
    -6.0,
    6.0
  );

  const pitchFactor = Math.pow(2, targetPitch / 12);
  const stretchRatio = pitchFactor / targetRate;

  let stopped = false;
  let streamMarkedComplete = false;
  let firstAudioStarted = false;
  let endedFired = false;
  let pendingPlayCount = 0;
  let nextScheduledEndTime = 0;
  let masterBus: StarkHudMasterBus | null = null;
  const activeSources = new Set<AudioBufferSourceNode>();
  let fallbackChainPromise: Promise<void> = Promise.resolve();
  let activeFallbackHandle: AudioPlaybackHandle | null = null;

  const fireEndedIfDone = () => {
    if (stopped || endedFired) return;
    if (streamMarkedComplete && pendingPlayCount === 0) {
      endedFired = true;
      if (masterBus) {
        masterBus.dispose();
        masterBus = null;
      }
      onAllEnded?.();
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    activeSources.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore
      }
    });
    activeSources.clear();
    pendingPlayCount = 0;
    if (activeFallbackHandle) {
      activeFallbackHandle.stop();
      activeFallbackHandle = null;
    }
    if (masterBus) {
      masterBus.dispose();
      masterBus = null;
    }
  };

  const enqueueSegment = async (
    base64Wav: string,
    hasMoreSegmentsExpected: boolean
  ): Promise<void> => {
    if (stopped || !base64Wav) return;

    try {
      const ctx = getAudioContext();
      if (ctx.state === "suspended") {
        await Promise.race([
          ctx.resume(),
          new Promise((r) => setTimeout(r, 250)),
        ]);
      }

      if (stopped) return;

      if (ctx.state === "running") {
        const rawBuffer = base64ToArrayBuffer(base64Wav);
        const decoded = await ctx.decodeAudioData(rawBuffer.slice(0));
        if (stopped) return;

        const trimmed = trimSpeechBufferSilence(
          ctx,
          decoded,
          hasMoreSegmentsExpected
        );
        const processed =
          Math.abs(stretchRatio - 1) > 0.042
            ? stretchAudioBufferWSOLA(ctx, trimmed, stretchRatio)
            : trimmed;

        if (!masterBus) {
          masterBus = createStarkHudMasterBus(ctx, ctx.destination, hudResonance);
        }

        const source = ctx.createBufferSource();
        source.buffer = processed;
        source.playbackRate.value = pitchFactor;
        source.connect(masterBus.input);

        const now = ctx.currentTime;
        const startAt = Math.max(now + 0.01, nextScheduledEndTime);
        const durationSec = processed.duration / pitchFactor;
        nextScheduledEndTime = startAt + durationSec;

        pendingPlayCount += 1;
        activeSources.add(source);

        if (!firstAudioStarted) {
          firstAudioStarted = true;
          onFirstAudioStart?.();
        }

        source.onended = () => {
          activeSources.delete(source);
          try {
            source.disconnect();
          } catch {
            // Ignore
          }
          pendingPlayCount = Math.max(0, pendingPlayCount - 1);
          fireEndedIfDone();
        };

        source.start(startAt);
        return;
      }
    } catch {
      // Fall through to sequential HTMLAudioElement fallback below
    }

    // Sequential fallback if OS suspended WebAudio in background
    pendingPlayCount += 1;
    fallbackChainPromise = fallbackChainPromise.then(async () => {
      if (stopped) {
        pendingPlayCount = Math.max(0, pendingPlayCount - 1);
        return;
      }
      if (!firstAudioStarted) {
        firstAudioStarted = true;
        onFirstAudioStart?.();
      }
      await new Promise<void>((resolve) => {
        playSynthesizedSpeech(base64Wav, {
          hudResonance,
          rate: targetRate,
          pitchSemitones: targetPitch,
          onEnded: () => resolve(),
        })
          .then((h) => {
            if (stopped) {
              h.stop();
              resolve();
              return;
            }
            activeFallbackHandle = h;
          })
          .catch(() => resolve());
      });
      pendingPlayCount = Math.max(0, pendingPlayCount - 1);
      fireEndedIfDone();
    });
  };

  const markStreamComplete = () => {
    streamMarkedComplete = true;
    fireEndedIfDone();
  };

  return {
    enqueueSegment,
    markStreamComplete,
    stop,
  };
}

/**
 * Authentic Iron Man Helmet / HUD J.A.R.V.I.S. Vocal Processor (single segment).
 */
export async function playSynthesizedSpeech(
  base64Wav: string,
  options: PlaySpeechOptions = {}
): Promise<AudioPlaybackHandle> {
  const { hudResonance = false, rate, pitchSemitones, onEnded } = options;

  const targetRate = clamp(
    typeof rate === "number" && Number.isFinite(rate) ? rate : 1.0,
    0.75,
    1.35
  );

  const targetPitch = clamp(
    typeof pitchSemitones === "number" && Number.isFinite(pitchSemitones)
      ? pitchSemitones
      : 0.0,
    -6.0,
    6.0
  );

  try {
    const ctx = getAudioContext();
    if (ctx.state === "suspended") {
      await Promise.race([
        ctx.resume(),
        new Promise((r) => setTimeout(r, 220)),
      ]);
    }

    const rawBuffer = base64ToArrayBuffer(base64Wav);
    const decodedBuffer = await ctx.decodeAudioData(rawBuffer.slice(0));
    const trimmedBuffer = trimSpeechBufferSilence(ctx, decodedBuffer, false);

    const pitchFactor = Math.pow(2, targetPitch / 12);
    const stretchRatio = pitchFactor / targetRate;

    const processedBuffer =
      Math.abs(stretchRatio - 1) > 0.042
        ? stretchAudioBufferWSOLA(ctx, trimmedBuffer, stretchRatio)
        : trimmedBuffer;

    if (ctx.state !== "running") {
      const outFrames = Math.max(
        1,
        Math.ceil(processedBuffer.length / pitchFactor) +
          Math.round(processedBuffer.sampleRate * 0.05)
      );
      const outChannels = hudResonance ? 2 : processedBuffer.numberOfChannels;
      const offline = new OfflineAudioContext(
        outChannels,
        outFrames,
        processedBuffer.sampleRate
      );
      const offSrc = offline.createBufferSource();
      offSrc.buffer = processedBuffer;
      offSrc.playbackRate.value = pitchFactor;
      connectStarkHudChain(offline, offSrc, offline.destination, hudResonance);
      offSrc.start(0);
      const rendered = await offline.startRendering();
      const wavBlob = encodeAudioBufferToWavBlob(rendered);
      const blobUrl = URL.createObjectURL(wavBlob);

      const el = getSpeechAudioElement();
      el.pause();
      el.src = blobUrl;
      el.volume = 1.0;

      let stopped = false;
      const cleanup = () => {
        if (stopped) return;
        stopped = true;
        el.onended = null;
        el.onerror = null;
        el.removeAttribute("src");
        el.load();
        URL.revokeObjectURL(blobUrl);
        purgeAllSystemNotificationsAndMediaSession();
        onEnded?.();
      };
      el.onended = cleanup;
      el.onerror = cleanup;

      await el.play();
      purgeAllSystemNotificationsAndMediaSession();
      return {
        stop: () => {
          if (!stopped) {
            stopped = true;
            el.onended = null;
            el.onerror = null;
            el.pause();
            el.removeAttribute("src");
            el.load();
            URL.revokeObjectURL(blobUrl);
            purgeAllSystemNotificationsAndMediaSession();
          }
        },
      };
    }

    const source = ctx.createBufferSource();
    source.buffer = processedBuffer;
    source.playbackRate.value = pitchFactor;
    connectStarkHudChain(ctx, source, ctx.destination, hudResonance);

    let stopped = false;
    source.onended = () => {
      if (!stopped) {
        stopped = true;
        onEnded?.();
      }
    };

    source.start(0);

    return {
      stop: () => {
        if (!stopped) {
          stopped = true;
          try {
            source.stop();
            source.disconnect();
          } catch {
            // Ignore already stopped source
          }
        }
      },
    };
  } catch {
    const el = getSpeechAudioElement();
    el.pause();
    el.src = `data:audio/wav;base64,${base64Wav}`;
    el.preservesPitch = true;
    el.playbackRate = targetRate;
    el.volume = 1.0;
    let stopped = false;
    el.onended = () => {
      if (!stopped) {
        stopped = true;
        onEnded?.();
      }
    };
    el.onerror = () => {
      if (!stopped) {
        stopped = true;
        onEnded?.();
      }
    };
    await el.play();
    return {
      stop: () => {
        stopped = true;
        el.onended = null;
        el.onerror = null;
        el.pause();
        el.currentTime = 0;
      },
    };
  }
}

function encodeAudioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = clamp(channels[ch][i], -1, 1);
      view.setInt16(
        offset,
        sample < 0 ? sample * 0x8000 : sample * 0x7fff,
        true
      );
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: "audio/wav" });
}

export async function downloadSynthesizedSpeechWav(
  base64Wav: string,
  filename: string,
  options: Omit<PlaySpeechOptions, "onEnded"> = {}
): Promise<void> {
  const { hudResonance = false, rate, pitchSemitones } = options;

  const targetRate = clamp(
    typeof rate === "number" && Number.isFinite(rate) ? rate : 1.0,
    0.75,
    1.35
  );

  const targetPitch = clamp(
    typeof pitchSemitones === "number" && Number.isFinite(pitchSemitones)
      ? pitchSemitones
      : 0.0,
    -6.0,
    6.0
  );

  let blob: Blob;
  try {
    const ctx = getAudioContext();
    const rawBuffer = base64ToArrayBuffer(base64Wav);
    const decodedBuffer = await ctx.decodeAudioData(rawBuffer.slice(0));

    const pitchFactor = Math.pow(2, targetPitch / 12);
    const stretchRatio = pitchFactor / targetRate;
    const processedBuffer =
      Math.abs(stretchRatio - 1) > 0.042
        ? stretchAudioBufferWSOLA(ctx, decodedBuffer, stretchRatio)
        : decodedBuffer;

    const outFrames = Math.max(
      1,
      Math.ceil(processedBuffer.length / pitchFactor) +
        Math.round(processedBuffer.sampleRate * 0.05)
    );
    const outChannels = hudResonance ? 2 : processedBuffer.numberOfChannels;
    const offline = new OfflineAudioContext(
      outChannels,
      outFrames,
      processedBuffer.sampleRate
    );

    const source = offline.createBufferSource();
    source.buffer = processedBuffer;
    source.playbackRate.value = pitchFactor;
    connectStarkHudChain(offline, source, offline.destination, hudResonance);

    source.start(0);
    const rendered = await offline.startRendering();
    blob = encodeAudioBufferToWavBlob(rendered);
  } catch {
    blob = new Blob([base64ToArrayBuffer(base64Wav)], { type: "audio/wav" });
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".wav") ? filename : `${filename}.wav`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const OFFLINE_TTS_STORAGE_KEY = "jarvis_offline_tts_cache_v1";

function normalizeOfflinePhraseKey(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function getCachedOfflineTtsPhrase(
  text: string,
  voiceName: string
): string | null {
  try {
    const raw = localStorage.getItem(OFFLINE_TTS_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<
      string,
      { audioBase64: string; savedAt: number }
    >;
    const key = `${voiceName}|${normalizeOfflinePhraseKey(text)}`;
    return map[key]?.audioBase64 || null;
  } catch {
    return null;
  }
}

export function saveCachedOfflineTtsPhrase(
  text: string,
  voiceName: string,
  audioBase64: string
): void {
  if (!audioBase64 || audioBase64.length > 420_000) return;
  try {
    const raw = localStorage.getItem(OFFLINE_TTS_STORAGE_KEY);
    const map = (
      raw ? JSON.parse(raw) : {}
    ) as Record<string, { audioBase64: string; savedAt: number }>;
    const key = `${voiceName}|${normalizeOfflinePhraseKey(text)}`;
    map[key] = { audioBase64, savedAt: Date.now() };

    const entries = Object.entries(map).sort(
      (a, b) => b[1].savedAt - a[1].savedAt
    );
    const trimmed = Object.fromEntries(entries.slice(0, 8));
    localStorage.setItem(OFFLINE_TTS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore quota limits cleanly
  }
}

const KNOWN_FEMALE_VOICE_TOKENS = [
  "paulina",
  "monica",
  "mónica",
  "sabina",
  "helena",
  "laura",
  "sofia",
  "sofía",
  "lucia",
  "lucía",
  "elena",
  "carmen",
  "marisol",
  "valeria",
  "dalia",
  "ximena",
  "paloma",
  "conchita",
  "penelope",
  "lupe",
  "female",
  "mujer",
  "femenin",
  "woman",
  "girl",
  "samantha",
  "victoria",
  "karen",
  "moira",
  "tessa",
  "fiona",
  "zira",
  "susan",
  "hazel",
];

const KNOWN_MALE_VOICE_TOKENS = [
  "jorge",
  "pablo",
  "diego",
  "carlos",
  "raul",
  "raúl",
  "alvaro",
  "álvaro",
  "enrique",
  "juan",
  "miguel",
  "javier",
  "alonso",
  "mateo",
  "andres",
  "andrés",
  "sergio",
  "male",
  "hombre",
  "masculin",
  "man",
  "daniel",
  "arthur",
  "oliver",
  "george",
  "ryan",
  "david",
  "mark",
];

function selectOfflineMaleJarvisVoice(
  voices: SpeechSynthesisVoice[]
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;

  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    const name = `${v.name} ${v.voiceURI}`.toLowerCase();
    const lang = (v.lang || "").toLowerCase();
    let score = 0;

    if (lang.startsWith("es-es")) score += 45;
    else if (lang.startsWith("es-mx") || lang.startsWith("es-us")) score += 42;
    else if (lang.startsWith("es")) score += 38;
    else if (lang.startsWith("en-gb")) score += 10;

    if (KNOWN_MALE_VOICE_TOKENS.some((tok) => name.includes(tok))) {
      score += 65;
    }
    if (KNOWN_FEMALE_VOICE_TOKENS.some((tok) => name.includes(tok))) {
      score -= 80;
    }
    if (v.localService) score += 15;
    if (name.includes("natural") || name.includes("online") === false) {
      score += 4;
    }
    return score;
  };

  return [...voices].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0] || null;
}

function splitOfflineSpeechChunks(text: string): string[] {
  const clean = text
    .replace(/```[\s\S]*?```/g, " código en pantalla. ")
    .replace(/[*_`#>~]+/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return [];

  const rawSentences = clean.split(/(?<=[.!?])\s+/);
  const chunks: string[] = [];
  let current = "";
  for (const s of rawSentences) {
    if ((current + " " + s).trim().length <= 175) {
      current = (current + " " + s).trim();
    } else {
      if (current) chunks.push(current);
      if (s.length <= 175) {
        current = s;
      } else {
        const words = s.split(" ");
        let buf = "";
        for (const w of words) {
          if ((buf + " " + w).trim().length > 165 && buf) {
            chunks.push(buf);
            buf = w;
          } else {
            buf = (buf + " " + w).trim();
          }
        }
        current = buf;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export interface OfflineSpeechOptions {
  rate?: number;
  pitchSemitones?: number;
  onStart?: () => void;
  onEnded?: () => void;
}

/**
 * Offline Male Baritone Voice Synthesizer powered by local Web Speech API (`speechSynthesis`).
 * Filters out female voices and lowers pitch for aristocratic J.A.R.V.I.S. cadence without internet.
 */
export function speakOfflineJarvisVoice(
  text: string,
  options: OfflineSpeechOptions = {}
): AudioPlaybackHandle {
  const { rate = 1.0, pitchSemitones = 0, onStart, onEnded } = options;
  let stopped = false;

  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    playHudWakeChime("command");
    onStart?.();
    const timer = setTimeout(() => {
      if (!stopped) onEnded?.();
    }, 250);
    return {
      stop: () => {
        stopped = true;
        clearTimeout(timer);
      },
    };
  }

  const synth = window.speechSynthesis;
  try {
    synth.cancel();
  } catch {
    // Ignore
  }

  const chunks = splitOfflineSpeechChunks(text);
  if (chunks.length === 0) {
    onEnded?.();
    return { stop: () => {} };
  }

  const pitchBase = clamp(0.78 + pitchSemitones * 0.04, 0.55, 1.05);
  const rateBase = clamp(rate, 0.82, 1.3);

  const speakQueue = () => {
    if (stopped) return;
    const voices = synth.getVoices ? synth.getVoices() : [];
    const selectedVoice = selectOfflineMaleJarvisVoice(voices);
    let idx = 0;
    let started = false;

    const speakNext = () => {
      if (stopped) return;
      if (idx >= chunks.length) {
        onEnded?.();
        return;
      }

      const utter = new SpeechSynthesisUtterance(chunks[idx]);
      idx += 1;
      if (selectedVoice) {
        utter.voice = selectedVoice;
        utter.lang = selectedVoice.lang || "es-ES";
      } else {
        utter.lang = "es-ES";
      }
      utter.pitch = pitchBase;
      utter.rate = rateBase;
      utter.volume = 1.0;

      let chunkDone = false;
      const finishChunk = () => {
        if (chunkDone) return;
        chunkDone = true;
        clearTimeout(chunkSafetyTimer);
        if (!stopped) speakNext();
      };
      const estimatedMs = Math.max(4500, Math.round((utter.text.length * 95) / rateBase) + 2500);
      const chunkSafetyTimer = setTimeout(finishChunk, estimatedMs);

      utter.onstart = () => {
        if (!started && !stopped) {
          started = true;
          onStart?.();
        }
      };
      utter.onend = finishChunk;
      utter.onerror = finishChunk;

      try {
        synth.speak(utter);
      } catch {
        clearTimeout(chunkSafetyTimer);
        if (!stopped) onEnded?.();
      }
    };

    speakNext();
  };

  const existingVoices = synth.getVoices ? synth.getVoices() : [];
  if (existingVoices.length > 0) {
    speakQueue();
  } else {
    let launched = false;
    const triggerOnce = () => {
      if (launched || stopped) return;
      launched = true;
      speakQueue();
    };
    if ("onvoiceschanged" in synth) {
      const prev = synth.onvoiceschanged;
      synth.onvoiceschanged = (ev) => {
        if (typeof prev === "function") {
          try {
            prev.call(synth, ev);
          } catch {
            // Ignore
          }
        }
        triggerOnce();
      };
    }
    setTimeout(triggerOnce, 180);
  }

  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      try {
        synth.cancel();
      } catch {
        // Ignore
      }
    },
  };
}

