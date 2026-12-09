import { useCallback, useEffect, useRef, useState } from "react";
import {
  createUnthrottledTicker,
  isPipSupported,
  playHudWakeChime,
  purgeAllSystemNotificationsAndMediaSession,
  requestSilentWindowActivationFromOutside,
  startBackgroundAudioKeepAlive,
  stopBackgroundAudioKeepAlive,
  stopJarvisPipHud,
  toggleJarvisPipHud,
} from "../utils/jarvisAudio";

export type WakeListenerStatus =
  | "off"
  | "needs_gesture"
  | "listening"
  | "capturing"
  | "transcribing"
  | "armed"
  | "responding"
  | "error";

export type WakeSensitivity = "high" | "medium" | "low";
export type WakeListenMode = "wake_word" | "continuous";

export interface AudioInputDeviceItem {
  deviceId: string;
  label: string;
}

interface UseBackgroundWakeWordOptions {
  assistantName: string;
  isBusySpeakingOrStreaming: boolean;
  onWakeGreeting: (calledFromOutside: boolean) => Promise<void> | void;
  onWakeCommand: (commandText: string, calledFromOutside: boolean) => void;
  onActivateFromOutside?: () => void;
  onInterrupt: () => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

const STORAGE_WAKE_PERSISTENT_KEY = "jarvis_wake_explicit_v3";
const LEGACY_WAKE_PERSISTENT_KEY = "jarvis_wake_persistent_v1";
const STORAGE_WAKE_SENSITIVITY_KEY = "jarvis_wake_sensitivity_v1";
const STORAGE_WAKE_MODE_KEY = "jarvis_wake_mode_v1";
const STORAGE_WAKE_MIC_ID_KEY = "jarvis_wake_mic_id_v1";
const STORAGE_STAY_IN_BG_KEY = "jarvis_stay_in_bg_on_wake_v1";
const STORAGE_ALWAYS_ON_BOOT_KEY = "jarvis_always_on_after_boot_v1";

function loadStayInBgSetting(): boolean {
  try {
    const val = localStorage.getItem(STORAGE_STAY_IN_BG_KEY);
    return val === null ? true : val !== "0";
  } catch {
    return true;
  }
}

function loadAlwaysOnBootSetting(): boolean {
  try {
    return localStorage.getItem(STORAGE_ALWAYS_ON_BOOT_KEY) === "1";
  } catch {
    return false;
  }
}

const TARGET_VAD_SAMPLE_RATE = 16000;
const PRE_ROLL_SAMPLES = Math.round(TARGET_VAD_SAMPLE_RATE * 0.45); // 450ms pre-speech ring buffer

const SENSITIVITY_CONFIG: Record<
  WakeSensitivity,
  { minRms: number; maxRms: number; multiplier: number }
> = {
  high: { minRms: 0.0085, maxRms: 0.045, multiplier: 2.35 },
  medium: { minRms: 0.013, maxRms: 0.055, multiplier: 2.75 },
  low: { minRms: 0.021, maxRms: 0.07, multiplier: 3.25 },
};

function normalizeForMatch(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\bj\.?\s*a\.?\s*r\.?\s*v\.?\s*i\.?\s*s\.?\b/g, "jarvis")
    .replace(/[¡!¿?,.;:"'()[\]«»—–-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const temp = dp[i];
      if (a[i - 1] === b[j - 1]) {
        dp[i] = prev;
      } else {
        dp[i] = 1 + Math.min(prev, dp[i], dp[i - 1]);
      }
      prev = temp;
    }
  }
  return dp[a.length];
}

const FUZZY_STOPLIST = new Set([
  "paris",
  "abrir",
  "abres",
  "aviso",
  "antes",
  "sabes",
  "partes",
  "tardes",
  "martes",
  "jueves",
  "gratis",
  "varios",
  "varias",
  "servir",
]);

function buildWakeAliases(assistantName: string): string[] {
  const aliases = new Set<string>([
    "jarvis",
    "yarvis",
    "llarvis",
    "harvis",
    "jarbis",
    "yarbis",
    "jarvi",
    "yarvi",
    "jarviz",
    "yarviz",
    "jairvis",
  ]);

  const cleanAssistant = normalizeForMatch(assistantName);
  if (cleanAssistant && cleanAssistant.length >= 3) {
    aliases.add(cleanAssistant);
    const firstWord = cleanAssistant.split(" ")[0];
    if (firstWord && firstWord.length >= 3) {
      aliases.add(firstWord);
    }
  }
  return Array.from(aliases);
}

const CALL_PREFIX_WORDS = new Set([
  "oye",
  "hola",
  "hey",
  "ey",
  "ok",
  "okay",
  "buenas",
  "disculpa",
  "atencion",
  "escucha",
  "despierta",
]);

const INTERRUPT_PATTERNS = [
  /\b(?:detente|para|silencio|callate|basta|espera|pausa)\s+(?:jarvis|yarvis|llarvis|harvis|por favor)\b/i,
  /\b(?:jarvis|yarvis|llarvis|harvis)\s+(?:detente|para|silencio|callate|basta|espera|pausa)\b/i,
  /^(?:detente|para de hablar|silencio jarvis|callate jarvis)$/i,
];

const GREETING_ONLY_PATTERNS = [
  /^(?:estas ahi|estas en linea|me escuchas|me oyes|hola|buenas|buenos dias|buenas tardes|buenas noches|que tal|despierta|en linea|activo|alerta|presente|escuchas)$/,
];

function findFuzzyWakeSpan(
  normTokens: string[],
  aliases: string[],
  primaryTarget: string
): { startTokenIdx: number; endTokenIdx: number } | null {
  const aliasSet = new Set(aliases);

  for (let i = 0; i < normTokens.length; i++) {
    const tok = normTokens[i];
    const prevTok = i > 0 ? normTokens[i - 1] : "";
    const hasCallPrefix = CALL_PREFIX_WORDS.has(prevTok);

    let isMatch = aliasSet.has(tok);

    if (
      !isMatch &&
      tok.length >= 5 &&
      tok.length <= 8 &&
      !FUZZY_STOPLIST.has(tok) &&
      (hasCallPrefix || /^(?:j|y|h|ll)/.test(tok))
    ) {
      const dist = levenshteinDistance(tok, primaryTarget);
      if (dist <= 1) {
        isMatch = true;
      }
    }

    if (!isMatch && hasCallPrefix && (tok === "javi" || tok === "yavi")) {
      isMatch = true;
    }

    if (isMatch) {
      const startIdx = hasCallPrefix ? i - 1 : i;
      return { startTokenIdx: startIdx, endTokenIdx: i };
    }
  }

  return null;
}

export function extractWakeIntent(
  rawTranscript: string,
  aliases: string[],
  assistantName = "Jarvis"
):
  | { kind: "interrupt" }
  | { kind: "wake_only" }
  | { kind: "command"; command: string }
  | null {
  const trimmedOrig = rawTranscript.trim();
  if (!trimmedOrig) return null;

  const norm = normalizeForMatch(trimmedOrig);
  if (!norm) return null;

  for (const pat of INTERRUPT_PATTERNS) {
    if (pat.test(norm)) {
      return { kind: "interrupt" };
    }
  }

  const primaryTarget =
    normalizeForMatch(assistantName).split(" ")[0] || "jarvis";
  const normTokens = norm.split(" ").filter(Boolean);
  const span = findFuzzyWakeSpan(normTokens, aliases, primaryTarget);
  if (!span) return null;

  const beforeTokens = normTokens.slice(0, span.startTokenIdx);
  const afterTokens = normTokens.slice(span.endTokenIdx + 1);

  // Clean filler courtesy words right after wake word
  const cleanedAfterNorm = afterTokens
    .join(" ")
    .replace(/^(?:por favor\s+|senor\s+|oye\s+|dime\s+si\s+estas\s+ahi\s*)/i, "")
    .trim();

  // Also check if user placed the command BEFORE the wake word (e.g. "Abre YouTube, Jarvis")
  const cleanedBeforeNorm = beforeTokens
    .filter((w, idx) => !(idx === 0 && CALL_PREFIX_WORDS.has(w)))
    .join(" ")
    .trim();

  const candidateNorm =
    cleanedAfterNorm.length >= 3 ? cleanedAfterNorm : cleanedBeforeNorm;

  if (
    !candidateNorm ||
    candidateNorm.length < 3 ||
    GREETING_ONLY_PATTERNS.some((p) => p.test(candidateNorm))
  ) {
    return { kind: "wake_only" };
  }

  // Try to preserve original accents/casing from rawTranscript when possible
  const escapedAliases = aliases.map((a) =>
    a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  );
  const origNormedJarvis = trimmedOrig.replace(
    /\bJ\.?\s*A\.?\s*R\.?\s*V\.?\s*I\.?\s*S\.?\b/gi,
    "Jarvis"
  );

  let finalCommand = candidateNorm;

  if (cleanedAfterNorm.length >= 3) {
    const afterRegex = new RegExp(
      `(?:^|\\b)(?:oye\\s+|hola\\s+|hey\\s+|ey\\s+|ok\\s+|disculpa\\s+|atencion\\s+)?(?:${escapedAliases.join("|")})[\\s,.:;!?¡¿-]*(.+)$`,
      "i"
    );
    const m = afterRegex.exec(
      origNormedJarvis.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    );
    if (m && m[1]) {
      const tailLen = m[1].trim().length;
      const sliced = origNormedJarvis
        .slice(Math.max(0, origNormedJarvis.length - tailLen))
        .replace(/^[\s,.:;!?¡¿-]+/, "")
        .replace(/^(?:por favor\s+)/i, "")
        .trim();
      if (sliced.length >= 3) {
        finalCommand = sliced;
      }
    }
  } else if (cleanedBeforeNorm.length >= 3) {
    const beforeRegex = new RegExp(
      `^(.+?)[\\s,.:;!?¡¿-]*(?:oye\\s+|hola\\s+)?(?:${escapedAliases.join("|")})[\\s,.:;!?¡¿-]*$`,
      "i"
    );
    const m = beforeRegex.exec(
      origNormedJarvis.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    );
    if (m && m[1]) {
      const headLen = m[1].trim().length;
      const sliced = origNormedJarvis
        .slice(0, headLen)
        .replace(/^[¡¿\s,.:;-]+|[\s,.:;-]+$/g, "")
        .trim();
      if (sliced.length >= 3) {
        finalCommand = sliced;
      }
    }
  }

  return {
    kind: "command",
    command: finalCommand.charAt(0).toUpperCase() + finalCommand.slice(1),
  };
}

function downsampleFloat32(
  input: Float32Array,
  inSampleRate: number,
  outSampleRate: number
): Float32Array {
  if (inSampleRate === outSampleRate) {
    return input.slice(0);
  }
  const ratio = inSampleRate / outSampleRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const result = new Float32Array(outLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.min(
      input.length,
      Math.round((offsetResult + 1) * ratio)
    );
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

/**
 * Encodes 16kHz Float32 chunks into a 16-bit mono RIFF WAV Base64 string
 * with automatic peak gain normalization (up to 18x boost targeting -1.4 dBFS)
 * so quiet or far-field wake calls ("Oye Jarvis") arrive loud and crisp at STT.
 */
function encodeNormalizedMono16BitWavBase64(
  chunks: Float32Array[],
  sampleRate: number
): string {
  let totalSamples = 0;
  let maxPeak = 0;
  for (const c of chunks) {
    totalSamples += c.length;
    for (let i = 0; i < c.length; i++) {
      const abs = Math.abs(c[i]);
      if (abs > maxPeak) maxPeak = abs;
    }
  }

  // Gently normalize genuine speech (cap at 4.2x so quiet room hiss is never amplified into static)
  const gain =
    maxPeak > 0.012 && maxPeak < 0.8 ? Math.min(4.2, 0.8 / maxPeak) : 1.0;

  const dataBytes = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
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
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const s = Math.max(-1, Math.min(1, chunk[i] * gain));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  const bytes = new Uint8Array(buffer);
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function loadSavedSensitivity(): WakeSensitivity {
  try {
    const val = localStorage.getItem(STORAGE_WAKE_SENSITIVITY_KEY);
    if (val === "high" || val === "medium" || val === "low") return val;
  } catch {
    // Ignore storage read error
  }
  return "high";
}

function loadSavedListenMode(): WakeListenMode {
  try {
    const val = localStorage.getItem(STORAGE_WAKE_MODE_KEY);
    if (val === "wake_word" || val === "continuous") return val;
  } catch {
    // Ignore storage read error
  }
  return "wake_word";
}

function loadSavedDeviceId(): string {
  try {
    return localStorage.getItem(STORAGE_WAKE_MIC_ID_KEY) || "";
  } catch {
    return "";
  }
}

export function useBackgroundWakeWord({
  assistantName,
  isBusySpeakingOrStreaming,
  onWakeGreeting,
  onWakeCommand,
  onActivateFromOutside,
  onInterrupt,
}: UseBackgroundWakeWordOptions) {
  // Strictly OFF by default: the microphone NEVER turns on by itself unless the user explicitly presses a mic button or opens /?wake=1 or /?voice=1
  const [enabled, setEnabled] = useState<boolean>(false);
  const [status, setStatus] = useState<WakeListenerStatus>("off");
  const [livePreview, setLivePreview] = useState<string>("");
  const [lastUnmatchedSpeech, setLastUnmatchedSpeech] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [sensitivity, setSensitivityState] =
    useState<WakeSensitivity>(loadSavedSensitivity);
  const [listenMode, setListenModeState] =
    useState<WakeListenMode>(loadSavedListenMode);
  const [audioDevices, setAudioDevices] = useState<AudioInputDeviceItem[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] =
    useState<string>(loadSavedDeviceId);
  const [isPipActive, setIsPipActive] = useState<boolean>(false);
  const [canUsePip] = useState<boolean>(() => isPipSupported());
  const [stayInBackgroundOnWake, setStayInBackgroundOnWakeState] =
    useState<boolean>(loadStayInBgSetting);
  const [alwaysOnAfterBoot, setAlwaysOnAfterBootState] = useState<boolean>(
    loadAlwaysOnBootSetting
  );

  const enabledRef = useRef(false);
  const statusRef = useRef<WakeListenerStatus>("off");
  const isBusyRef = useRef(isBusySpeakingOrStreaming);
  const sensitivityRef = useRef<WakeSensitivity>(sensitivity);
  const listenModeRef = useRef<WakeListenMode>(listenMode);
  const selectedDeviceIdRef = useRef<string>(selectedDeviceId);
  const stayInBackgroundOnWakeRef = useRef<boolean>(stayInBackgroundOnWake);
  const alwaysOnAfterBootRef = useRef<boolean>(alwaysOnAfterBoot);

  const armedUntilRef = useRef<number>(0);
  const armedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const interimCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const lastDispatchedNormRef = useRef<{ text: string; at: number }>({
    text: "",
    at: 0,
  });
  const ignoreInputUntilRef = useRef<number>(0);

  // Optional Desktop Foreground SpeechRecognition helper (never blocks VAD!)
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const speechRecPermanentlyDisabledRef = useRef<boolean>(false);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  // Unified Always-On 16kHz Ring-Buffer VAD state (works in iframes, mobile, Safari, Firefox, and background!)
  const micStreamRef = useRef<MediaStream | null>(null);
  const micAudioCtxRef = useRef<AudioContext | null>(null);
  const micScriptNodeRef = useRef<ScriptProcessorNode | null>(null);
  const workerTickerRef = useRef<{ stop: () => void } | null>(null);
  const acquiringMicRef = useRef<boolean>(false);

  const callbacksRef = useRef({
    assistantName,
    onWakeGreeting,
    onWakeCommand,
    onActivateFromOutside,
    onInterrupt,
  });

  const updateStatus = useCallback((next: WakeListenerStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const syncIdleListeningStatus = useCallback(() => {
    if (!enabledRef.current) {
      updateStatus("off");
      return;
    }
    if (isBusyRef.current) {
      updateStatus("responding");
      return;
    }
    const hasLiveTrack = (micStreamRef.current?.getAudioTracks() || []).some(
      (t) => t.readyState === "live"
    );
    const ctxRunning = micAudioCtxRef.current?.state === "running";
    if (!hasLiveTrack || !ctxRunning) {
      updateStatus("needs_gesture");
      return;
    }
    if (Date.now() < armedUntilRef.current) {
      updateStatus("armed");
    } else {
      updateStatus("listening");
    }
  }, [updateStatus]);

  useEffect(() => {
    callbacksRef.current = {
      assistantName,
      onWakeGreeting,
      onWakeCommand,
      onActivateFromOutside,
      onInterrupt,
    };
  }, [
    assistantName,
    onWakeGreeting,
    onWakeCommand,
    onActivateFromOutside,
    onInterrupt,
  ]);

  useEffect(() => {
    const wasBusy = isBusyRef.current;
    isBusyRef.current = isBusySpeakingOrStreaming;
    if (wasBusy && !isBusySpeakingOrStreaming) {
      // Guard 550ms after JARVIS finishes speaking so room reverb never leaks into STT
      ignoreInputUntilRef.current = Math.max(
        ignoreInputUntilRef.current,
        Date.now() + 550
      );
    }
    if (enabledRef.current) {
      syncIdleListeningStatus();
    }
  }, [isBusySpeakingOrStreaming, syncIdleListeningStatus]);

  const setSensitivity = useCallback((next: WakeSensitivity) => {
    sensitivityRef.current = next;
    setSensitivityState(next);
    try {
      localStorage.setItem(STORAGE_WAKE_SENSITIVITY_KEY, next);
    } catch {
      // Ignore storage error
    }
  }, []);

  const setListenMode = useCallback((next: WakeListenMode) => {
    listenModeRef.current = next;
    setListenModeState(next);
    if (next === "continuous") {
      setLastUnmatchedSpeech("");
    }
    try {
      localStorage.setItem(STORAGE_WAKE_MODE_KEY, next);
    } catch {
      // Ignore storage error
    }
  }, []);

  const refreshAudioDevices = useCallback(async () => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.enumerateDevices
    ) {
      return;
    }
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const inputs = all
        .filter((d) => d.kind === "audioinput")
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label:
            d.label?.trim() ||
            (d.deviceId === "default"
              ? "Micrófono predeterminado del sistema"
              : `Micrófono ${idx + 1}`),
        }));
      setAudioDevices(inputs);
    } catch {
      // Ignore device enumeration errors
    }
  }, []);

  const clearArmedWindow = useCallback(() => {
    armedUntilRef.current = 0;
    if (armedTimerRef.current) {
      clearTimeout(armedTimerRef.current);
      armedTimerRef.current = null;
    }
    syncIdleListeningStatus();
  }, [syncIdleListeningStatus]);

  const openArmedWindow = useCallback(
    (durationMs = 20_000) => {
      armedUntilRef.current = Date.now() + durationMs;
      if (enabledRef.current && !isBusyRef.current) {
        updateStatus("armed");
      }
      if (armedTimerRef.current) clearTimeout(armedTimerRef.current);
      armedTimerRef.current = setTimeout(() => {
        armedUntilRef.current = 0;
        syncIdleListeningStatus();
      }, durationMs);
    },
    [syncIdleListeningStatus, updateStatus]
  );

  const armFollowUpWindow = useCallback(
    (durationMs = 10_000) => {
      if (!enabledRef.current) return;
      ignoreInputUntilRef.current = Math.max(
        ignoreInputUntilRef.current,
        Date.now() + 550
      );
      openArmedWindow(durationMs);
    },
    [openArmedWindow]
  );

  const acquireScreenWakeLock = useCallback(async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: {
          request: (
            type: "screen"
          ) => Promise<{ release: () => Promise<void> }>;
        };
      };
      if (nav.wakeLock && document.visibilityState === "visible") {
        wakeLockRef.current = await nav.wakeLock.request("screen");
      }
    } catch {
      // Optional in environments that restrict WakeLock
    }
  }, []);

  const releaseScreenWakeLock = useCallback(() => {
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
  }, []);

  const processTranscript = useCallback(
    (transcript: string, isFinal: boolean) => {
      const clean = transcript.trim();
      if (!clean) return;

      const now = Date.now();
      if (now < ignoreInputUntilRef.current) return;

      const norm = normalizeForMatch(clean);
      if (!norm) return;

      // Deduplicate rapid overlapping transcripts between engines
      if (
        lastDispatchedNormRef.current.text &&
        (norm === lastDispatchedNormRef.current.text ||
          norm.startsWith(lastDispatchedNormRef.current.text) ||
          lastDispatchedNormRef.current.text.startsWith(norm)) &&
        now - lastDispatchedNormRef.current.at < 3800
      ) {
        return;
      }

      const currentAssistantName = callbacksRef.current.assistantName;
      const aliases = buildWakeAliases(currentAssistantName);
      const wakeIntent = extractWakeIntent(
        clean,
        aliases,
        currentAssistantName
      );

      // 1. Voice interrupt ("Detente Jarvis" / "Silencio Jarvis") works even while speaking
      if (wakeIntent?.kind === "interrupt") {
        lastDispatchedNormRef.current = { text: norm, at: now };
        clearArmedWindow();
        setLivePreview("");
        setLastUnmatchedSpeech("");
        playHudWakeChime("sleep");
        callbacksRef.current.onInterrupt();
        return;
      }

      // 2. Ignore speaker echo while J.A.R.V.I.S. is currently speaking/streaming
      if (isBusyRef.current) {
        return;
      }

      const isCurrentlyArmed = now < armedUntilRef.current;
      const isOutsideApp =
        typeof document !== "undefined" &&
        (document.visibilityState === "hidden" || !document.hasFocus());

      const shouldRevealAppExplicitly =
        /\b(abre\s+(?:la\s+app|jarvis)|muestrate|en\s+pantalla|abre\s+la\s+ventana)\b/i.test(
          norm
        );

      if (wakeIntent?.kind === "command") {
        lastDispatchedNormRef.current = { text: norm, at: now };
        clearArmedWindow();
        setLastUnmatchedSpeech("");
        setLivePreview(wakeIntent.command);
        setTimeout(() => setLivePreview(""), 2600);
        playHudWakeChime("command");
        ignoreInputUntilRef.current = Date.now() + 750;
        if (
          isOutsideApp &&
          (!stayInBackgroundOnWakeRef.current || shouldRevealAppExplicitly)
        ) {
          requestSilentWindowActivationFromOutside("/?wake=1");
          callbacksRef.current.onActivateFromOutside?.();
        }
        callbacksRef.current.onWakeCommand(wakeIntent.command, isOutsideApp);
        return;
      }

      if (wakeIntent?.kind === "wake_only") {
        if (!isFinal) return;
        lastDispatchedNormRef.current = { text: norm, at: now };
        setLastUnmatchedSpeech("");
        setLivePreview("");
        playHudWakeChime("wake");
        ignoreInputUntilRef.current = Date.now() + 620;
        openArmedWindow(14_000);
        if (
          isOutsideApp &&
          (!stayInBackgroundOnWakeRef.current || shouldRevealAppExplicitly)
        ) {
          requestSilentWindowActivationFromOutside("/?wake=1");
          callbacksRef.current.onActivateFromOutside?.();
        }

        void Promise.resolve(
          callbacksRef.current.onWakeGreeting(isOutsideApp)
        ).finally(() => {
          if (enabledRef.current) {
            ignoreInputUntilRef.current = Date.now() + 550;
            openArmedWindow(14_000);
          }
        });
        return;
      }

      // 3. Direct conversation when armed OR when Continuous Mode is enabled
      const isContinuousActive = listenModeRef.current === "continuous";

      if (
        (isCurrentlyArmed || isContinuousActive) &&
        isFinal &&
        clean.length >= 2
      ) {
        lastDispatchedNormRef.current = { text: norm, at: now };
        clearArmedWindow();
        setLastUnmatchedSpeech("");
        setLivePreview(clean);
        setTimeout(() => setLivePreview(""), 2600);
        playHudWakeChime("command");
        ignoreInputUntilRef.current = Date.now() + 750;
        if (
          isOutsideApp &&
          (!stayInBackgroundOnWakeRef.current || shouldRevealAppExplicitly)
        ) {
          requestSilentWindowActivationFromOutside("/?wake=1");
          callbacksRef.current.onActivateFromOutside?.();
        }
        callbacksRef.current.onWakeCommand(
          clean.charAt(0).toUpperCase() + clean.slice(1),
          isOutsideApp
        );
        return;
      }

      // 4. In strict wake-word mode, surface heard speech so user gets clear visual confirmation
      // that their microphone works and can send it in 1 click or switch to Continuous Mode!
      if (
        isFinal &&
        clean.length >= 3 &&
        typeof document !== "undefined" &&
        document.visibilityState === "visible"
      ) {
        setLastUnmatchedSpeech(clean);
      }
    },
    [clearArmedWindow, openArmedWindow]
  );

  const teardownMicPipeline = useCallback(() => {
    if (workerTickerRef.current) {
      workerTickerRef.current.stop();
      workerTickerRef.current = null;
    }
    if (micScriptNodeRef.current) {
      try {
        micScriptNodeRef.current.onaudioprocess = null;
        micScriptNodeRef.current.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      micScriptNodeRef.current = null;
    }
    if (micAudioCtxRef.current) {
      try {
        void micAudioCtxRef.current.close().catch(() => {});
      } catch {
        // Ignore close errors
      }
      micAudioCtxRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    setMicLevel(0);
  }, []);

  const stopAllListeners = useCallback(() => {
    enabledRef.current = false;

    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (interimCommitTimerRef.current) {
      clearTimeout(interimCommitTimerRef.current);
      interimCommitTimerRef.current = null;
    }
    if (armedTimerRef.current) {
      clearTimeout(armedTimerRef.current);
      armedTimerRef.current = null;
    }
    armedUntilRef.current = 0;

    if (recognitionRef.current) {
      try {
        recognitionRef.current.onstart = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.abort();
      } catch {
        // Ignore abort errors
      }
      recognitionRef.current = null;
    }

    teardownMicPipeline();
    stopJarvisPipHud();
    setIsPipActive(false);
    releaseScreenWakeLock();
    stopBackgroundAudioKeepAlive();
    setLivePreview("");
    setLastUnmatchedSpeech("");
    updateStatus("off");
  }, [releaseScreenWakeLock, teardownMicPipeline, updateStatus]);

  /**
   * Opens and holds the unified Always-On getUserMedia + 16kHz Ring-Buffer VAD pipeline.
   * Works reliably in both foreground AND background, inside AI Studio iframes, Safari, Firefox,
   * Android, and iOS—with zero SpeechRecognition mic contention!
   */
  const ensurePersistentMicPipeline = useCallback(
    async (forceReopen = false): Promise<boolean> => {
      if (!enabledRef.current) return false;

      if (!forceReopen) {
        const existingTracks = micStreamRef.current?.getAudioTracks() || [];
        const hasLiveTrack = existingTracks.some(
          (t) => t.readyState === "live"
        );
        if (hasLiveTrack && micAudioCtxRef.current) {
          if (micAudioCtxRef.current.state === "suspended") {
            try {
              await Promise.race([
                micAudioCtxRef.current.resume(),
                new Promise((r) => setTimeout(r, 260)),
              ]);
            } catch {
              // Ignore if outside gesture
            }
          }
          syncIdleListeningStatus();
          return micAudioCtxRef.current.state === "running";
        }
      }

      if (acquiringMicRef.current) return false;
      acquiringMicRef.current = true;

      try {
        if (
          typeof navigator === "undefined" ||
          !navigator.mediaDevices?.getUserMedia
        ) {
          setErrorMessage(
            "Tu navegador actual bloquea el acceso al micrófono. Abre la aplicación en una pestaña directa con HTTPS."
          );
          updateStatus("error");
          return false;
        }

        teardownMicPipeline();

        const preferredDeviceId = selectedDeviceIdRef.current;
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              ...(preferredDeviceId
                ? { deviceId: { exact: preferredDeviceId } }
                : {}),
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              channelCount: 1,
            },
          });
        } catch (firstErr) {
          // If a saved deviceId was unplugged, fall back cleanly to default system microphone
          if (preferredDeviceId) {
            selectedDeviceIdRef.current = "";
            setSelectedDeviceId("");
            stream = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
                channelCount: 1,
              },
            });
          } else {
            throw firstErr;
          }
        }

        if (!enabledRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return false;
        }

        micStreamRef.current = stream;
        setErrorMessage(null);
        void refreshAudioDevices();

        const audioCtx = new AudioContext();
        micAudioCtxRef.current = audioCtx;
        if (audioCtx.state === "suspended") {
          try {
            await Promise.race([
              audioCtx.resume(),
              new Promise((r) => setTimeout(r, 320)),
            ]);
          } catch {
            // Will stay needs_gesture until next user interaction
          }
        }

        const source = audioCtx.createMediaStreamSource(stream);
        const processor = audioCtx.createScriptProcessor(2048, 1, 1);
        const silentSink = audioCtx.createGain();
        // Zero-gain connection to audioCtx.destination ensures Chromium/Android/Safari
        // keep firing onaudioprocess 24/7 even when the user leaves the app, WITHOUT
        // creating any <audio> element or OS MediaSession notification card!
        silentSink.gain.value = 0;

        source.connect(processor);
        processor.connect(silentSink);
        silentSink.connect(audioCtx.destination);
        micScriptNodeRef.current = processor;

        // 650ms rolling pre-speech buffer so initial "Oye" / "Jarvis" is never clipped
        let preRollChunks: Float32Array[] = [];
        let preRollSamples = 0;

        let recordingChunks: Float32Array[] = [];
        let recordingSamples = 0;
        let voicedFrameCount = 0;
        let isCapturingUtterance = false;
        let speechStartedAt = 0;
        let lastVoiceAt = 0;
        let noiseFloor = 0.0022;
        let inFlightRequests = 0;
        let lastMeterEmitAt = 0;
        let smoothedLevel = 0;
        let pipelineOpenedAt = Date.now();
        let everSawNonZeroSignal = false;
        let showedMutedHint = false;

        const flushUtteranceToServer = () => {
          if (!isCapturingUtterance) return;
          isCapturingUtterance = false;

          const captured = recordingChunks;
          const totalSamples = recordingSamples;
          const activeFrames = voicedFrameCount;
          recordingChunks = [];
          recordingSamples = 0;
          voicedFrameCount = 0;

          // Require sustained vocal frames (>= 3 frames & >= 250ms) so transient clicks/taps/coughs never upload
          if (
            activeFrames < 3 ||
            totalSamples < TARGET_VAD_SAMPLE_RATE * 0.25 ||
            !enabledRef.current ||
            inFlightRequests >= 2
          ) {
            syncIdleListeningStatus();
            return;
          }

          if (typeof navigator !== "undefined" && !navigator.onLine) {
            syncIdleListeningStatus();
            return;
          }

          const wavBase64 = encodeNormalizedMono16BitWavBase64(
            captured,
            TARGET_VAD_SAMPLE_RATE
          );
          inFlightRequests += 1;
          if (!isBusyRef.current) {
            updateStatus("transcribing");
          }

          void fetch("/api/ai/transcribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              audioBase64: wavBase64,
              mimeType: "audio/wav",
              assistantName: callbacksRef.current.assistantName,
            }),
          })
            .then((r) => r.json().then((j) => ({ ok: r.ok, json: j })))
            .then(({ ok, json }) => {
              if (ok && json?.text && enabledRef.current) {
                processTranscript(String(json.text), true);
              }
            })
            .catch(() => {
              // Ignore transient network blip in continuous listener
            })
            .finally(() => {
              inFlightRequests = Math.max(0, inFlightRequests - 1);
              if (inFlightRequests === 0 && !isCapturingUtterance) {
                syncIdleListeningStatus();
              }
            });
        };

        processor.onaudioprocess = (ev: AudioProcessingEvent) => {
          if (!enabledRef.current) return;

          const inputData = ev.inputBuffer.getChannelData(0);
          const downsampled = downsampleFloat32(
            inputData,
            audioCtx.sampleRate,
            TARGET_VAD_SAMPLE_RATE
          );

          let sumSq = 0;
          let peakAbs = 0;
          for (let i = 0; i < downsampled.length; i++) {
            const v = downsampled[i];
            const abs = Math.abs(v);
            sumSq += v * v;
            if (abs > peakAbs) peakAbs = abs;
          }
          const rms = Math.sqrt(sumSq / downsampled.length);
          const now = Date.now();

          if (peakAbs > 0.00015) {
            everSawNonZeroSignal = true;
            if (showedMutedHint) {
              showedMutedHint = false;
              setErrorMessage(null);
            }
          } else if (
            !everSawNonZeroSignal &&
            !showedMutedHint &&
            now - pipelineOpenedAt > 5200 &&
            document.visibilityState === "visible"
          ) {
            showedMutedHint = true;
            setErrorMessage(
              "Tu micrófono actual envía silencio total. Revisa que no esté silenciado en el sistema o elige otro micrófono en Ajustes de voz."
            );
          }

          // Smooth UI voice level meter (0..100) while tab is visible
          if (
            document.visibilityState === "visible" &&
            now - lastMeterEmitAt >= 85
          ) {
            lastMeterEmitAt = now;
            const scaled = Math.min(100, Math.round(Math.pow(rms * 18, 0.72) * 100));
            smoothedLevel =
              scaled > smoothedLevel
                ? scaled
                : Math.round(smoothedLevel * 0.62);
            setMicLevel(smoothedLevel < 2 ? 0 : smoothedLevel);
          }

          // Clear pre-roll while J.A.R.V.I.S. is speaking or cooling down from speaker echo
          // so JARVIS's own output NEVER leaks into the next transcription!
          if (isBusyRef.current || now < ignoreInputUntilRef.current) {
            if (isCapturingUtterance) {
              isCapturingUtterance = false;
              recordingChunks = [];
              recordingSamples = 0;
              voicedFrameCount = 0;
            }
            if (preRollChunks.length > 0) {
              preRollChunks = [];
              preRollSamples = 0;
            }
            return;
          }

          const sens = SENSITIVITY_CONFIG[sensitivityRef.current];
          const adaptiveThreshold = Math.max(
            sens.minRms,
            Math.min(sens.maxRms, noiseFloor * sens.multiplier)
          );

          const isSpeechFrame = rms >= adaptiveThreshold;

          if (isSpeechFrame) {
            lastVoiceAt = now;
            voicedFrameCount += 1;
            if (!isCapturingUtterance) {
              isCapturingUtterance = true;
              speechStartedAt = now;
              recordingChunks = [...preRollChunks, downsampled];
              recordingSamples = preRollSamples + downsampled.length;
              preRollChunks = [];
              preRollSamples = 0;
              updateStatus("capturing");
            } else {
              recordingChunks.push(downsampled);
              recordingSamples += downsampled.length;
            }
          } else {
            if (!isCapturingUtterance) {
              noiseFloor = noiseFloor * 0.985 + rms * 0.015;
              preRollChunks.push(downsampled);
              preRollSamples += downsampled.length;
              while (
                preRollSamples > PRE_ROLL_SAMPLES &&
                preRollChunks.length > 1
              ) {
                const removed = preRollChunks.shift()!;
                preRollSamples -= removed.length;
              }
            } else {
              recordingChunks.push(downsampled);
              recordingSamples += downsampled.length;
              if (now - lastVoiceAt >= 620 || now - speechStartedAt >= 12_000) {
                flushUtteranceToServer();
              }
            }
          }
        };

        // Unthrottled Worker watchdog keeps AudioContext running & flushes utterances even in background apps
        workerTickerRef.current = createUnthrottledTicker(140, () => {
          if (!enabledRef.current) return;
          if (
            micAudioCtxRef.current?.state === "suspended" &&
            document.visibilityState === "hidden"
          ) {
            void micAudioCtxRef.current.resume().catch(() => {});
          }
          const now = Date.now();
          if (
            isCapturingUtterance &&
            (now - lastVoiceAt >= 660 || now - speechStartedAt >= 12_000)
          ) {
            flushUtteranceToServer();
          }
          const live = (micStreamRef.current?.getAudioTracks() || []).some(
            (t) => t.readyState === "live"
          );
          if (
            !live &&
            document.visibilityState === "visible" &&
            !acquiringMicRef.current
          ) {
            void ensurePersistentMicPipeline(true);
          }
        });

        syncIdleListeningStatus();
        return audioCtx.state === "running";
      } catch (err) {
        const errName = err instanceof Error ? err.name : String(err);
        if (document.visibilityState === "visible") {
          if (
            errName === "NotAllowedError" ||
            errName === "PermissionDeniedError" ||
            errName === "SecurityError"
          ) {
            setErrorMessage(
              "Permiso de micrófono bloqueado. Pulsa el icono del candado o micrófono en la barra de tu navegador y selecciona «Permitir»."
            );
          } else if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
            setErrorMessage(
              "No se detectó ningún micrófono conectado en este dispositivo."
            );
          } else if (errName === "NotReadableError" || errName === "TrackStartError") {
            setErrorMessage(
              "Otra aplicación está bloqueando el micrófono en modo exclusivo. Ciérrala o elige otro micrófono."
            );
          } else {
            setErrorMessage(
              "No se pudo iniciar el micrófono. Pulsa «Reactivar» e inténtalo de nuevo."
            );
          }
          updateStatus("error");
        }
        return false;
      } finally {
        acquiringMicRef.current = false;
      }
    },
    [
      processTranscript,
      refreshAudioDevices,
      syncIdleListeningStatus,
      teardownMicPipeline,
      updateStatus,
    ]
  );

  /**
   * Online: route 100% of voice recognition through calibrated 16kHz PCM VAD + Gemini Transcribe
   * for maximum precision.
   * Offline: engage on-device browser SpeechRecognition (if device has offline speech pack)
   * so wake-word "JARVIS" still works without internet.
   */
  const startOptionalDesktopSpeechPreview = useCallback(() => {
    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;

    if (!isOffline) {
      speechRecPermanentlyDisabledRef.current = true;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.abort();
        } catch {
          // Ignore
        }
        recognitionRef.current = null;
      }
      return;
    }

    if (!enabledRef.current || recognitionRef.current) return;
    const winAny = window as unknown as {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    const SpeechRecCtor =
      winAny.SpeechRecognition || winAny.webkitSpeechRecognition;
    if (!SpeechRecCtor) return;

    try {
      const rec = new SpeechRecCtor();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = "es-MX";
      rec.maxAlternatives = 1;

      rec.onresult = (ev) => {
        if (!enabledRef.current) return;
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const res = ev.results[i];
          if (res?.isFinal && res[0]?.transcript) {
            processTranscript(String(res[0].transcript), true);
          }
        }
      };

      rec.onerror = (ev) => {
        if (ev?.error === "network" || ev?.error === "service-not-allowed") {
          speechRecPermanentlyDisabledRef.current = true;
          try {
            rec.onend = null;
            rec.abort();
          } catch {
            // Ignore
          }
          recognitionRef.current = null;
        }
      };

      rec.onend = () => {
        recognitionRef.current = null;
        if (
          enabledRef.current &&
          typeof navigator !== "undefined" &&
          !navigator.onLine &&
          !speechRecPermanentlyDisabledRef.current
        ) {
          restartTimerRef.current = setTimeout(() => {
            startOptionalDesktopSpeechPreview();
          }, 800);
        }
      };

      speechRecPermanentlyDisabledRef.current = false;
      recognitionRef.current = rec;
      rec.start();
    } catch {
      recognitionRef.current = null;
    }
  }, [processTranscript]);

  const activateHandsFree = useCallback(
    async (playChime: boolean) => {
      setErrorMessage(null);
      enabledRef.current = true;
      setEnabled(true);

      try {
        localStorage.setItem(STORAGE_WAKE_PERSISTENT_KEY, "1");
      } catch {
        // Ignore storage errors
      }

      if (playChime) {
        playHudWakeChime("wake");
      }

      await startBackgroundAudioKeepAlive(
        callbacksRef.current.assistantName,
        () => {
          playHudWakeChime("wake");
          openArmedWindow(30_000);
          void Promise.resolve(callbacksRef.current.onWakeGreeting(true));
        }
      );
      await acquireScreenWakeLock();

      // Dismiss ALL previously shown notifications & media player cards so only the green mic dot remains
      purgeAllSystemNotificationsAndMediaSession();

      const running = await ensurePersistentMicPipeline();
      if (running) {
        startOptionalDesktopSpeechPreview();
      }
      return running;
    },
    [
      acquireScreenWakeLock,
      ensurePersistentMicPipeline,
      openArmedWindow,
      startOptionalDesktopSpeechPreview,
    ]
  );

  const armImmediateVoiceCapture = useCallback(
    async (durationMs = 24_000) => {
      await activateHandsFree(true);
      ignoreInputUntilRef.current = Date.now() + 250;
      openArmedWindow(durationMs);
      setLivePreview("«Micrófono encendido · Di tu orden ahora...»");
    },
    [activateHandsFree, openArmedWindow]
  );

  const resumeAfterGesture = useCallback(async () => {
    if (!enabledRef.current) {
      await activateHandsFree(true);
      return;
    }
    setErrorMessage(null);
    playHudWakeChime("wake");
    await startBackgroundAudioKeepAlive(callbacksRef.current.assistantName);
    if (micAudioCtxRef.current && micAudioCtxRef.current.state === "suspended") {
      try {
        await micAudioCtxRef.current.resume();
      } catch {
        // Re-open below if needed
      }
    }
    const ok = await ensurePersistentMicPipeline();
    if (ok) {
      startOptionalDesktopSpeechPreview();
    }
  }, [
    activateHandsFree,
    ensurePersistentMicPipeline,
    startOptionalDesktopSpeechPreview,
  ]);

  const selectMicrophoneDevice = useCallback(
    async (deviceId: string) => {
      selectedDeviceIdRef.current = deviceId;
      setSelectedDeviceId(deviceId);
      try {
        if (deviceId) {
          localStorage.setItem(STORAGE_WAKE_MIC_ID_KEY, deviceId);
        } else {
          localStorage.removeItem(STORAGE_WAKE_MIC_ID_KEY);
        }
      } catch {
        // Ignore storage error
      }

      if (recognitionRef.current && deviceId) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore
        }
        recognitionRef.current = null;
      }

      if (enabledRef.current) {
        await ensurePersistentMicPipeline(true);
      }
    },
    [ensurePersistentMicPipeline]
  );

  const toggleBackgroundListening = useCallback(async () => {
    if (enabledRef.current) {
      playHudWakeChime("sleep");
      try {
        localStorage.setItem(STORAGE_WAKE_PERSISTENT_KEY, "0");
      } catch {
        // Ignore storage errors
      }
      setEnabled(false);
      stopAllListeners();
      return;
    }

    await activateHandsFree(true);
  }, [activateHandsFree, stopAllListeners]);

  const togglePipHud = useCallback(async () => {
    const active = await toggleJarvisPipHud(
      () => ({
        title: callbacksRef.current.assistantName,
        subtitle:
          statusRef.current === "armed"
            ? "Micrófono abierto · Habla ahora..."
            : statusRef.current === "capturing"
              ? "Captando tu voz en vivo..."
              : statusRef.current === "transcribing"
                ? "Procesando tu orden..."
                : statusRef.current === "responding"
                  ? "Respondiendo en voz alta..."
                  : "Di «JARVIS» sin abrir la app",
        mode: statusRef.current,
      }),
      (nextActive) => setIsPipActive(nextActive)
    );
    setIsPipActive(active);
  }, []);

  const setStayInBackgroundOnWake = useCallback((next: boolean) => {
    stayInBackgroundOnWakeRef.current = next;
    setStayInBackgroundOnWakeState(next);
    try {
      localStorage.setItem(STORAGE_STAY_IN_BG_KEY, next ? "1" : "0");
    } catch {
      // Ignore storage error
    }
  }, []);

  const setAlwaysOnAfterBoot = useCallback(
    async (next: boolean) => {
      alwaysOnAfterBootRef.current = next;
      setAlwaysOnAfterBootState(next);
      try {
        localStorage.setItem(STORAGE_ALWAYS_ON_BOOT_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage error
      }
      if (next && !enabledRef.current) {
        await activateHandsFree(true);
      }
    },
    [activateHandsFree]
  );

  // Purge legacy flag; only auto-start if the user explicitly enabled persistent "always-on" mode
  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_WAKE_PERSISTENT_KEY);
      localStorage.setItem(STORAGE_WAKE_PERSISTENT_KEY, "0");
    } catch {
      // Ignore storage errors
    }

    if (alwaysOnAfterBootRef.current) {
      void activateHandsFree(false);
    }
  }, [activateHandsFree]);

  // If browser requires 1 screen tap after phone boot/restart while always-on is active,
  // auto-resume silently on the user's very first touch/click anywhere.
  useEffect(() => {
    if (!enabled || status !== "needs_gesture") return;
    const handleAutoUnlock = () => {
      void resumeAfterGesture();
    };
    window.addEventListener("pointerdown", handleAutoUnlock, {
      once: true,
      passive: true,
    });
    window.addEventListener("touchstart", handleAutoUnlock, {
      once: true,
      passive: true,
    });
    window.addEventListener("keydown", handleAutoUnlock, {
      once: true,
      passive: true,
    });
    return () => {
      window.removeEventListener("pointerdown", handleAutoUnlock);
      window.removeEventListener("touchstart", handleAutoUnlock);
      window.removeEventListener("keydown", handleAutoUnlock);
    };
  }, [enabled, status, resumeAfterGesture]);

  // Seamless handoff across app switches ONLY when the user explicitly turned the microphone ON
  useEffect(() => {
    const handleVisibilityOrFocus = () => {
      if (!enabledRef.current && alwaysOnAfterBootRef.current) {
        void activateHandsFree(false);
        return;
      }
      if (!enabledRef.current) return;

      void startBackgroundAudioKeepAlive(callbacksRef.current.assistantName);

      if (document.visibilityState === "visible") {
        void acquireScreenWakeLock();
        void ensurePersistentMicPipeline();
        startOptionalDesktopSpeechPreview();
      } else {
        if (micAudioCtxRef.current?.state === "suspended") {
          void micAudioCtxRef.current.resume().catch(() => {});
        }
      }
    };

    const handleConnectivityChange = () => {
      if (enabledRef.current) {
        startOptionalDesktopSpeechPreview();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    window.addEventListener("pageshow", handleVisibilityOrFocus);
    window.addEventListener("online", handleConnectivityChange);
    window.addEventListener("offline", handleConnectivityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      window.removeEventListener("pageshow", handleVisibilityOrFocus);
      window.removeEventListener("online", handleConnectivityChange);
      window.removeEventListener("offline", handleConnectivityChange);
    };
  }, [
    acquireScreenWakeLock,
    activateHandsFree,
    ensurePersistentMicPipeline,
    startOptionalDesktopSpeechPreview,
  ]);

  // Refresh audio input list only if user already enabled the microphone
  useEffect(() => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.addEventListener
    ) {
      return;
    }
    const onDeviceChange = () => {
      if (enabledRef.current) {
        void refreshAudioDevices();
      }
    };
    navigator.mediaDevices.addEventListener("devicechange", onDeviceChange);
    return () => {
      navigator.mediaDevices.removeEventListener("devicechange", onDeviceChange);
    };
  }, [refreshAudioDevices]);

  useEffect(() => {
    return () => {
      stopAllListeners();
    };
  }, [stopAllListeners]);

  return {
    isWakeListening: enabled,
    wakeStatus: status,
    wakeLivePreview: livePreview,
    lastUnmatchedSpeech,
    wakeError: errorMessage,
    micLevel,
    sensitivity,
    setSensitivity,
    listenMode,
    setListenMode,
    stayInBackgroundOnWake,
    setStayInBackgroundOnWake,
    alwaysOnAfterBoot,
    setAlwaysOnAfterBoot,
    audioDevices,
    selectedDeviceId,
    selectMicrophoneDevice,
    refreshAudioDevices,
    isPipActive,
    canUsePip,
    clearWakeError: () => setErrorMessage(null),
    clearUnmatchedSpeech: () => setLastUnmatchedSpeech(""),
    toggleBackgroundListening,
    resumeAfterGesture,
    armFollowUpWindow,
    armImmediateVoiceCapture,
    togglePipHud,
  };
}
