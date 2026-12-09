/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Brain,
  Check,
  Copy,
  Download,
  Grid,
  Loader2,
  LocateFixed,
  Menu,
  PackageCheck,
  Plus,
  Radar,
  RotateCcw,
  Settings2,
  Smartphone,
  Square,
  Volume2,
  WifiOff,
  X,
} from "lucide-react";
import {
  type AIPersona,
  type AppActionInput,
  type AppDiagnosticEntry,
  type AppDiagnosticReport,
  type AppMatchCandidate,
  type AppSuggestionPrompt,
  type Attachment,
  type ChatMessage,
  type Conversation,
  type ExecutedAppAction,
  type GroundingSource,
  type InstalledAppRecord,
  type PhoneTrackingReport,
  type QuickContact,
  type VirtualMemoryCategory,
  type VirtualMemoryItem,
  ReasoningDepth,
} from "./types";
import { DEFAULT_PERSONAS } from "./constants/personas";
import { Sidebar } from "./components/Sidebar";
import { ChatComposer } from "./components/ChatComposer";
import { MarkdownRenderer } from "./components/MarkdownRenderer";
import { PersonaModal } from "./components/PersonaModal";
import { InstallModal } from "./components/InstallModal";
import { AppActionCard } from "./components/AppActionCard";
import { AppSuggestionCard } from "./components/AppSuggestionCard";
import { AppDiagnosticCard } from "./components/AppDiagnosticCard";
import { AppsHubModal } from "./components/AppsHubModal";
import { HandsFreeModal } from "./components/HandsFreeModal";
import { PhoneReportCard } from "./components/PhoneReportCard";
import { PhoneTrackerModal } from "./components/PhoneTrackerModal";
import { VirtualMemoryModal } from "./components/VirtualMemoryModal";
import {
  autoExtractLightweightMemoriesFromTurn,
  deleteVirtualMemoryByQuery,
  handleDirectVirtualMemoryCommand,
  loadVirtualMemories,
  persistVirtualMemories,
  retrieveCrossConversationEpisodes,
  retrieveRelevantVirtualMemory,
  upsertVirtualMemory,
} from "./utils/virtualMemory";
import { useOnlineStatus, usePWAInstall } from "./hooks/usePWAInstall";
import { useBackgroundWakeWord } from "./hooks/useBackgroundWakeWord";
import {
  analyzePhoneNumberDeterministically,
  detectUserDefaultCountry,
  extractPhoneTrackingIntent,
} from "./utils/phoneIntelligence";
import { acquireBestGpsPosition } from "./utils/highPrecisionGps";
import {
  createGaplessSpeechSession,
  downloadSynthesizedSpeechWav,
  getCachedOfflineTtsPhrase,
  installGlobalAudioAutoUnlock,
  playHudWakeChime,
  playSynthesizedSpeech,
  saveCachedOfflineTtsPhrase,
  speakOfflineJarvisVoice,
  unlockAudioEngine,
  type AudioPlaybackHandle,
} from "./utils/jarvisAudio";
import {
  buildOfflineSatelliteGpsReport,
  runOfflineJarvisTurn,
  saveLastKnownGpsReport,
  subscribeOfflineTimerAlerts,
} from "./utils/offlineJarvisEngine";
import {
  buildExecutedAppAction,
  executeClientSideAppAction,
  loadAutoExecutePreference,
  loadCommandHistory,
  loadInstalledApps,
  loadQuickContacts,
  loadUninstalledAppIds,
  normalizeAppIdentifier,
  resolveCatalogOrCustomApp,
  resolveInstantLocalCommand,
  runInstalledAppsDiagnostic,
  saveAutoExecutePreference,
  saveCommandHistory,
  saveInstalledApps,
  saveQuickContacts,
  saveUninstalledAppIds,
} from "./utils/appActions";
import {
  extractDirectAppQueryIntent,
  getNativeAnchorTarget,
  launchNativeOsUri,
  resolveAlternatePackageOptions,
  resolveNativeInstalledLaunchUri,
  resolveNativeOsUninstallUri,
  resolveNativeStoreInstallUri,
} from "./utils/nativeAppLauncher";
import {
  matchAppNameWithFuzzySuggestions,
  parseAppDiagnosticIntent,
  parsePendingSuggestionReply,
} from "./utils/appFuzzyMatcher";

const STORAGE_PERSONAS_KEY = "jarvis_ai_personas_v17";
const PREV_PERSONAS_KEYS = [
  "jarvis_ai_personas_v16",
  "jarvis_ai_personas_v15",
  "jarvis_ai_personas_v14",
  "jarvis_ai_personas_v13",
  "jarvis_ai_personas_v12",
  "jarvis_ai_personas_v11",
  "jarvis_ai_personas_v10",
  "jarvis_ai_personas_v9",
  "jarvis_ai_personas_v8",
  "jarvis_ai_personas_v7",
  "jarvis_ai_personas_v6",
  "jarvis_ai_personas_v5",
  "jarvis_ai_personas_v4",
  "jarvis_ai_personas_v3",
  "jarvis_ai_personas_v2",
  "jarvis_ai_personas_v1",
  "lumina_ai_personas_v1",
];
const STORAGE_CONVERSATIONS_KEY = "jarvis_ai_conversations_v1";
const LEGACY_CONVERSATIONS_KEY = "lumina_ai_conversations_v1";
const STORAGE_AUTO_SPEAK_KEY = "jarvis_auto_speak_v2";

function reasoningLabel(depth?: ReasoningDepth): string {
  if (depth === ReasoningDepth.LOW) return "Rápido";
  if (depth === ReasoningDepth.HIGH) return "Profundo";
  return "Equilibrado";
}

function formatPitchLabel(pitch?: number): string {
  if (typeof pitch !== "number" || !Number.isFinite(pitch)) return "";
  const rounded = Math.round(pitch * 10) / 10;
  if (Object.is(rounded, -0) || rounded === 0) return "0.0 st";
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)} st`;
}

function formatMessageTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
  });
}


function cleanSpeechSegment(raw: string): string {
  return raw
    .replace(/```[a-zA-Z0-9_-]*\s*\n?/g, " ")
    .replace(/```/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^-{3,}$/gm, " ")
    .replace(/[*_~>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractSpeakableChunk(
  pending: string,
  isFirstChunk: boolean,
  flushAll: boolean
): { chunk: string | null; rest: string } {
  let working = pending;

  while (true) {
    working = working.replace(/^\s+/, "");
    if (!working) {
      return { chunk: null, rest: "" };
    }

    if (flushAll) {
      const finalClean = cleanSpeechSegment(working);
      return { chunk: finalClean.length > 0 ? finalClean : null, rest: "" };
    }

    // Hold briefly if the stream is currently mid-Markdown-link `[label](https://...`
    if (
      working.length < 520 &&
      (/\[[^\]]*$/.test(working) || /\[[^\]]+\]\([^)]*$/.test(working))
    ) {
      return { chunk: null, rest: working };
    }

    // Concurrent Real-Time Streaming Speech Chunks:
    // Chunk 0 (10-115 chars) dispatches on the very first clause (~150ms)
    // Chunks 1+ (25-180 chars) dispatch as clauses appear so speech runs concurrently with streaming text!
    const minLen = isFirstChunk ? 10 : 25;
    const maxLen = isFirstChunk ? 115 : 180;

    if (working.length < minLen) {
      return { chunk: null, rest: working };
    }

    const sentenceBoundaryRegex = /([.!?…]+(?=\s|$)|\n+|[,:;]\s)/g;
    let chosenEnd = -1;
    let match: RegExpExecArray | null;

    while ((match = sentenceBoundaryRegex.exec(working)) !== null) {
      const endIdx = match.index + match[0].length;
      if (endIdx >= minLen && endIdx <= maxLen) {
        chosenEnd = endIdx;
        if (isFirstChunk) break;
      } else if (endIdx > maxLen && chosenEnd === -1) {
        break;
      }
    }

    if (chosenEnd === -1 && working.length >= maxLen) {
      // Fallback split on newline, comma, colon, or space when a single clause exceeds maxLen
      const windowSlice = working.slice(0, maxLen);
      const newlineIdx = windowSlice.lastIndexOf("\n");
      const commaIdx = Math.max(
        windowSlice.lastIndexOf(", "),
        windowSlice.lastIndexOf(": ")
      );
      const spaceIdx = windowSlice.lastIndexOf(" ");

      if (newlineIdx >= minLen) {
        chosenEnd = newlineIdx + 1;
      } else if (commaIdx >= minLen) {
        chosenEnd = commaIdx + 2;
      } else if (spaceIdx >= minLen) {
        chosenEnd = spaceIdx + 1;
      } else {
        chosenEnd = maxLen;
      }
    }

    if (chosenEnd === -1) {
      return { chunk: null, rest: working };
    }

    const rawSlice = working.slice(0, chosenEnd);
    const remaining = working.slice(chosenEnd);
    const cleaned = cleanSpeechSegment(rawSlice);

    if (cleaned.length > 0) {
      return { chunk: cleaned, rest: remaining };
    }

    working = remaining;
  }
}

function splitFullTextIntoSpeechSegments(fullText: string): string[] {
  const segments: string[] = [];
  let remaining = fullText;
  while (remaining.length > 0) {
    const { chunk, rest } = extractSpeakableChunk(
      remaining,
      segments.length === 0,
      false
    );
    if (chunk) {
      segments.push(chunk);
      remaining = rest;
    } else {
      const flushed = extractSpeakableChunk(
        remaining,
        segments.length === 0,
        true
      );
      if (flushed.chunk) {
        segments.push(flushed.chunk);
      }
      break;
    }
  }
  return segments;
}

function loadSavedPersonas(): AIPersona[] {
  try {
    const currentRaw = localStorage.getItem(STORAGE_PERSONAS_KEY);
    let raw = currentRaw;
    if (!raw) {
      for (const k of PREV_PERSONAS_KEYS) {
        const candidate = localStorage.getItem(k);
        if (candidate) {
          raw = candidate;
          break;
        }
      }
    }
    if (!raw) return DEFAULT_PERSONAS;
    const parsed = JSON.parse(raw) as AIPersona[];
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_PERSONAS;
    return parsed.map((p) => {
      if (p.id === "lumina-core" || p.id === "kora-core") {
        return DEFAULT_PERSONAS[0];
      }
      if (p.id === "jarvis-core") {
        // Ensure J.A.R.V.I.S. keeps his authentic Marvel MCU male voice + Stark HUD resonance
        // and migrates core reasoning/instructions when stepping up from previous local schema versions.
        return {
          ...DEFAULT_PERSONAS[0],
          ...p,
          ...(!currentRaw
            ? {
                tagline: DEFAULT_PERSONAS[0].tagline,
                systemInstruction: DEFAULT_PERSONAS[0].systemInstruction,
                starterPrompts: DEFAULT_PERSONAS[0].starterPrompts,
                defaultReasoning: DEFAULT_PERSONAS[0].defaultReasoning,
              }
            : {}),
          voiceName: "Jarvis",
          voiceStyle: DEFAULT_PERSONAS[0].voiceStyle,
          voiceRate: DEFAULT_PERSONAS[0].voiceRate,
          voicePitch: DEFAULT_PERSONAS[0].voicePitch,
          hudResonance: true,
        };
      }
      return p;
    });
  } catch {
    return DEFAULT_PERSONAS;
  }
}

function loadSavedConversations(): Conversation[] {
  try {
    const raw =
      localStorage.getItem(STORAGE_CONVERSATIONS_KEY) ||
      localStorage.getItem(LEGACY_CONVERSATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Conversation[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((c) =>
      c.personaId === "lumina-core" || c.personaId === "kora-core"
        ? { ...c, personaId: "jarvis-core" }
        : c
    );
  } catch {
    return [];
  }
}

function isSelfJarvisInstallRequest(rawText: string): boolean {
  const cleaned = rawText
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[¡!¿?.,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned || cleaned.length > 90) return false;

  return (
    /\b(?:instalalo|instalate|instalarlo|instalame\s+jarvis|instala\s+jarvis|instalar\s+jarvis|descarga\s+jarvis|descargar\s+jarvis)\b/.test(
      cleaned
    ) ||
    /^(?:oye\s+jarvis\s+|jarvis\s+)?(?:instala|instalar|instalalo|instalate|agrega|agregar)(?:\s+esta)?\s+(?:como\s+)?(?:app|aplicacion)(?:\s+en\s+mi\s+(?:telefono|celular|movil|pc|computadora|dispositivo))?$/.test(
      cleaned
    )
  );
}

function isHandsFreeWithoutEnteringRequest(rawText: string): boolean {
  const cleaned = rawText
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[¡!¿?.,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned || cleaned.length > 130) return false;

  return (
    (/\b(?:microfono|escucha|voz)\b/.test(cleaned) &&
      /\b(?:sin\s+(?:tener\s+que\s+|tener\s+q\s+)?(?:entrar|abrir)|fuera\s+de\s+la\s+app|segundo\s+plano|con\s+la\s+app\s+cerrada)\b/.test(
        cleaned
      )) ||
    /\bsolo\s+con\s+decir\s+jarvis\b/.test(cleaned)
  );
}

export default function App() {
  const [personas, setPersonas] = useState<AIPersona[]>(loadSavedPersonas);
  const [activePersonaId, setActivePersonaId] = useState<string>(
    () => loadSavedPersonas()[0]?.id || DEFAULT_PERSONAS[0].id
  );
  const [conversations, setConversations] = useState<Conversation[]>(
    loadSavedConversations
  );
  const [activeConversationId, setActiveConversationId] = useState<
    string | null
  >(null);

  const activePersona =
    personas.find((p) => p.id === activePersonaId) || personas[0];
  const activeConversation =
    conversations.find((c) => c.id === activeConversationId) || null;

  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [useWebSearch, setUseWebSearch] = useState<boolean>(
    activePersona?.defaultWebSearch ?? false
  );
  const [autoSpeak, setAutoSpeak] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_AUTO_SPEAK_KEY);
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });
  const [reasoningDepth, setReasoningDepth] = useState<ReasoningDepth>(
    activePersona?.defaultReasoning ?? ReasoningDepth.LOW
  );

  const [isStreaming, setIsStreaming] = useState(false);
  const [isSidebarOpenMobile, setIsSidebarOpenMobile] = useState(false);

  // Persona, Apps Hub & Install Modal States
  const [modalMode, setModalMode] = useState<"closed" | "create" | "edit">(
    "closed"
  );
  const [editingPersona, setEditingPersona] = useState<AIPersona | null>(null);
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);
  const [isAppsModalOpen, setIsAppsModalOpen] = useState(false);
  const [isMemoryModalOpen, setIsMemoryModalOpen] = useState(false);
  const [isHandsFreeModalOpen, setIsHandsFreeModalOpen] = useState(false);
  const [isPhoneTrackerModalOpen, setIsPhoneTrackerModalOpen] = useState(false);
  const [phoneTrackerInitialTab, setPhoneTrackerInitialTab] = useState<
    "lookup" | "self_gps"
  >("lookup");
  const [activePhoneTrackerReport, setActivePhoneTrackerReport] =
    useState<PhoneTrackingReport | null>(null);
  const [pendingUrlVoiceTrigger, setPendingUrlVoiceTrigger] = useState(false);
  const [pendingUrlWakeTrigger, setPendingUrlWakeTrigger] = useState(false);
  const [pendingUrlCommand, setPendingUrlCommand] = useState<string | null>(
    null
  );
  const [quickContacts, setQuickContacts] =
    useState<QuickContact[]>(loadQuickContacts);
  const [autoExecuteApps, setAutoExecuteApps] = useState<boolean>(
    loadAutoExecutePreference
  );
  const [installedApps, setInstalledApps] =
    useState<InstalledAppRecord[]>(loadInstalledApps);
  const [uninstalledAppIds, setUninstalledAppIds] =
    useState<string[]>(loadUninstalledAppIds);
  const [commandHistory, setCommandHistory] =
    useState<ExecutedAppAction[]>(loadCommandHistory);
  const [virtualMemories, setVirtualMemories] = useState<VirtualMemoryItem[]>(
    loadVirtualMemories
  );

  // Native OS Installed Application Handoff States
  const [pendingTouchAction, setPendingTouchAction] =
    useState<ExecutedAppAction | null>(null);
  const [missingDeviceAppNotice, setMissingDeviceAppNotice] = useState<{
    appId: string;
    appName: string;
    storeUri: string;
    storeName: string;
  } | null>(null);
  const [dismissedIframeBar, setDismissedIframeBar] = useState(false);

  const nativeAnchorTarget = getNativeAnchorTarget();

  const quickContactsRef = useRef<QuickContact[]>(quickContacts);
  quickContactsRef.current = quickContacts;
  const autoExecuteAppsRef = useRef<boolean>(autoExecuteApps);
  autoExecuteAppsRef.current = autoExecuteApps;
  const installedAppsRef = useRef<InstalledAppRecord[]>(installedApps);
  installedAppsRef.current = installedApps;
  const uninstalledAppIdsRef = useRef<string[]>(uninstalledAppIds);
  uninstalledAppIdsRef.current = uninstalledAppIds;
  const virtualMemoriesRef = useRef<VirtualMemoryItem[]>(virtualMemories);
  virtualMemoriesRef.current = virtualMemories;

  const pwa = usePWAInstall();
  const isOnline = useOnlineStatus();

  // Copy & Audio TTS States
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [loadingAudioMessageId, setLoadingAudioMessageId] = useState<
    string | null
  >(null);
  const [downloadingAudioMessageId, setDownloadingAudioMessageId] = useState<
    string | null
  >(null);
  const [playingMessageId, setPlayingMessageId] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const activeAudioRef = useRef<AudioPlaybackHandle | null>(null);
  const speechSessionIdRef = useRef<number>(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const cachedWakeGreetingsRef = useRef<Map<string, string>>(new Map());
  const wakeIsListeningRef = useRef<boolean>(false);
  const wakeFollowUpRef = useRef<((durationMs?: number) => void) | null>(null);
  const wakeArmImmediateRef = useRef<
    ((durationMs?: number) => Promise<void>) | null
  >(null);
  const lastAttemptedLaunchRef = useRef<{
    appId: string;
    appName: string;
    at: number;
  } | null>(null);
  const pendingAppSuggestionRef = useRef<{
    conversationId: string;
    messageId: string;
    prompt: AppSuggestionPrompt;
  } | null>(null);

  const stopAllSpeech = () => {
    speechSessionIdRef.current += 1;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
    if (activeAudioRef.current) {
      activeAudioRef.current.stop();
      activeAudioRef.current = null;
    }
    setPlayingMessageId(null);
    setLoadingAudioMessageId(null);
  };

  const activePersonaRef = useRef<AIPersona>(activePersona);
  activePersonaRef.current = activePersona;
  const activeConversationIdRef = useRef<string | null>(activeConversationId);
  activeConversationIdRef.current = activeConversationId;
  const conversationsRef = useRef<Conversation[]>(conversations);
  conversationsRef.current = conversations;
  const synthesizeAndPlayAudioRef = useRef<
    ((msgId: string, text: string, persona: AIPersona) => Promise<void>) | null
  >(null);

  // Persist personas & autoSpeak preference + install global gesture audio unlock
  useEffect(() => {
    installGlobalAudioAutoUnlock();
  }, []);

  // Offline & online countdown timer expiration handler with voice announcement
  useEffect(() => {
    return subscribeOfflineTimerAlerts((expiredTimer) => {
      const alertText = `Señor, su temporizador de **${expiredTimer.label}** ha finalizado.`;
      const spokenText = `Señor, su temporizador de ${expiredTimer.label} ha finalizado.`;
      const alertMsg: ChatMessage = {
        id: `msg-${Date.now()}-timer`,
        role: "model",
        content: alertText,
        createdAt: Date.now(),
      };
      const targetId = activeConversationIdRef.current;
      if (targetId) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetId
              ? {
                  ...c,
                  updatedAt: Date.now(),
                  messages: [...c.messages, alertMsg],
                }
              : c
          )
        );
      }
      if (synthesizeAndPlayAudioRef.current) {
        void synthesizeAndPlayAudioRef.current(
          alertMsg.id,
          spokenText,
          activePersonaRef.current
        );
      } else {
        speakOfflineJarvisVoice(spokenText, {
          rate: activePersonaRef.current.voiceRate,
          pitchSemitones: activePersonaRef.current.voicePitch,
        });
      }
    });
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_AUTO_SPEAK_KEY, String(autoSpeak));
    } catch {
      // Ignore storage errors
    }
  }, [autoSpeak]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PERSONAS_KEY, JSON.stringify(personas));
    } catch {
      // Ignore storage quota issues
    }
  }, [personas]);

  useEffect(() => {
    persistVirtualMemories(virtualMemories);
  }, [virtualMemories]);

  // Persist conversations safely (trim bulky base64 payloads if quota exceeded)
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_CONVERSATIONS_KEY,
        JSON.stringify(conversations)
      );
    } catch {
      try {
        const lightweight = conversations.slice(0, 25).map((conv) => ({
          ...conv,
          messages: conv.messages.map((m) => ({
            ...m,
            attachments: m.attachments?.map((a) => ({
              ...a,
              base64Data: "",
            })),
          })),
        }));
        localStorage.setItem(
          STORAGE_CONVERSATIONS_KEY,
          JSON.stringify(lightweight)
        );
      } catch {
        // Ignore storage failure
      }
    }
  }, [conversations]);

  // Auto-scroll when messages update
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeConversation?.messages, isStreaming]);

  const markAppDeviceVerification = (
    rawAppId: string,
    status: "verified" | "not_found",
    rawAppName?: string
  ) => {
    const targetId = normalizeAppIdentifier(rawAppId, rawAppName);
    const now = Date.now();
    setInstalledApps((prev) => {
      const idx = prev.findIndex((a) => a.id === targetId);
      let updated: InstalledAppRecord[];
      if (idx >= 0) {
        updated = prev.map((a, i) =>
          i === idx ? { ...a, deviceVerified: status, verifiedAt: now } : a
        );
      } else {
        const resolved = resolveCatalogOrCustomApp(targetId, rawAppName);
        updated = [
          { ...resolved, deviceVerified: status, verifiedAt: now },
          ...prev,
        ];
      }
      saveInstalledApps(updated);
      installedAppsRef.current = updated;
      return updated;
    });
  };

  // Cleanup audio on unmount + detect OS app switch, missing-package hash fallback, & Service Worker 2nd-plane notification handoff
  useEffect(() => {
    const checkMissingAppHash = () => {
      const hash = window.location.hash || "";
      if (!hash.startsWith("#jarvis-missing=")) return;
      const params = new URLSearchParams(hash.slice(1));
      const missingId = params.get("jarvis-missing") || "";
      const missingName = params.get("name") || missingId || "Aplicación";
      lastAttemptedLaunchRef.current = null;
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search
      );
      if (missingId) {
        markAppDeviceVerification(missingId, "not_found", missingName);
        const { storeUri, storeName } = resolveNativeStoreInstallUri(
          missingId,
          missingName
        );
        setMissingDeviceAppNotice({
          appId: missingId,
          appName: missingName,
          storeUri,
          storeName,
        });
      }
    };

    const handleVisibilityDeviceVerification = () => {
      if (document.visibilityState !== "hidden") return;
      const attempt = lastAttemptedLaunchRef.current;
      if (!attempt) return;
      if (Date.now() - attempt.at > 2_500) {
        lastAttemptedLaunchRef.current = null;
        return;
      }
      if ((window.location.hash || "").startsWith("#jarvis-missing=")) return;
      lastAttemptedLaunchRef.current = null;
      markAppDeviceVerification(attempt.appId, "verified", attempt.appName);
    };

    const checkBackgroundNotificationLaunchQuery = () => {
      const search = window.location.search || "";
      if (!search.includes("jarvis_bg_launch=1")) return;
      const params = new URLSearchParams(search);
      const appId = params.get("appId") || "whatsapp";
      const appName = params.get("appName") || appId;
      const uri = params.get("uri") || "";
      const pkg = params.get("pkg") || "";
      window.history.replaceState(
        null,
        "",
        window.location.pathname + (window.location.hash || "")
      );
      const resolvedUri =
        uri ||
        resolveNativeInstalledLaunchUri(appId, appName, {
          dynamicAndroidPackage: pkg || undefined,
        }).primaryNativeUri;
      if (resolvedUri) {
        setPendingTouchAction({
          id: `bg-url-${Date.now()}`,
          appId,
          appName,
          category: "system",
          actionType: "open",
          summary: `Solicitud en 2º plano lista: entrar a ${appName}`,
          primaryLabel: `Entrar a ${appName}`,
          nativeLaunchUri: resolvedUri,
          androidPackage: pkg || undefined,
          needsTouchToLaunch: true,
        });
      }
    };

    const checkAppUrlTriggers = () => {
      const search = window.location.search || "";
      if (!search) return;
      const params = new URLSearchParams(search);
      const wantsInstall = params.get("install") === "1";
      const wantsVoice = params.get("voice") === "1";
      const wantsWake = params.get("wake") === "1";
      const wantsTrack = params.get("track") === "1";
      const rawUrlCommand = params.get("cmd")?.trim() || "";
      const cleanedCmd = rawUrlCommand
        .replace(
          /^(?:oye\s+|hola\s+|hey\s+|ok\s+)?(?:j\.?\s*a\.?\s*r\.?\s*v\.?\s*i\.?\s*s\.?|jarvis|yarvis|harvis|llarvis)[\s,.:;!?¡¿-]*/i,
          ""
        )
        .trim();
      const shortcutAction = params.get("action");

      if (
        !wantsInstall &&
        !wantsVoice &&
        !wantsWake &&
        !wantsTrack &&
        !rawUrlCommand &&
        !shortcutAction
      ) {
        return;
      }

      params.delete("install");
      params.delete("voice");
      params.delete("wake");
      params.delete("track");
      params.delete("cmd");
      params.delete("action");
      const remaining = params.toString();
      window.history.replaceState(
        null,
        "",
        window.location.pathname +
          (remaining ? `?${remaining}` : "") +
          (window.location.hash || "")
      );

      if (wantsTrack || shortcutAction === "track") {
        setPhoneTrackerInitialTab("lookup");
        setActivePhoneTrackerReport(null);
        setIsPhoneTrackerModalOpen(true);
      } else if (wantsInstall) {
        setIsInstallModalOpen(true);
      } else if (cleanedCmd) {
        setPendingUrlCommand(cleanedCmd);
      } else if (wantsWake) {
        setPendingUrlWakeTrigger(true);
      } else if (wantsVoice || shortcutAction === "voice") {
        setPendingUrlVoiceTrigger(true);
      } else if (shortcutAction === "apps") {
        setIsAppsModalOpen(true);
      } else if (shortcutAction === "new") {
        setActiveConversationId(null);
      }
    };

    const handleServiceWorkerMessage = (event: MessageEvent) => {
      const raw = event.data as
        | {
            type?: string;
            payload?: {
              appId?: string;
              appName?: string;
              nativeLaunchUri?: string;
              secondaryNativeUri?: string;
              androidPackage?: string;
            };
            appId?: string;
            appName?: string;
            nativeLaunchUri?: string;
            secondaryNativeUri?: string;
            androidPackage?: string;
          }
        | undefined;
      if (!raw) return;

      if (raw.type === "JARVIS_SW_WAKE_ACTIVATED") {
        setAutoSpeak(true);
        void wakeArmImmediateRef.current?.(30_000);
        return;
      }

      if (raw.type !== "JARVIS_BG_NOTIFICATION_LAUNCH") return;
      const data = raw.payload || raw;
      const appId = data.appId || "whatsapp";
      const appName = data.appName || appId;
      const resolvedUri =
        data.nativeLaunchUri ||
        resolveNativeInstalledLaunchUri(appId, appName, {
          dynamicAndroidPackage: data.androidPackage,
        }).primaryNativeUri;

      if (resolvedUri) {
        setPendingTouchAction({
          id: `bg-sw-${Date.now()}`,
          appId,
          appName,
          category: "system",
          actionType: "open",
          summary: `Solicitud en 2º plano lista: entrar a ${appName}`,
          primaryLabel: `Entrar a ${appName}`,
          nativeLaunchUri: resolvedUri,
          secondaryNativeUri: data.secondaryNativeUri || undefined,
          androidPackage: data.androidPackage || undefined,
          needsTouchToLaunch: true,
        });
      }
    };

    checkMissingAppHash();
    checkBackgroundNotificationLaunchQuery();
    checkAppUrlTriggers();
    window.addEventListener("hashchange", checkMissingAppHash);
    document.addEventListener(
      "visibilitychange",
      handleVisibilityDeviceVerification
    );
    navigator.serviceWorker?.addEventListener(
      "message",
      handleServiceWorkerMessage
    );

    return () => {
      activeAudioRef.current?.stop();
      window.removeEventListener("hashchange", checkMissingAppHash);
      document.removeEventListener(
        "visibilitychange",
        handleVisibilityDeviceVerification
      );
      navigator.serviceWorker?.removeEventListener(
        "message",
        handleServiceWorkerMessage
      );
    };
  }, []);

  const applyPersonaDefaults = (persona: AIPersona) => {
    setUseWebSearch(persona.defaultWebSearch);
    setReasoningDepth(persona.defaultReasoning);
  };

  const handleSelectPersona = (personaId: string) => {
    const found = personas.find((p) => p.id === personaId);
    if (!found) return;
    setActivePersonaId(found.id);
    applyPersonaDefaults(found);
    setActiveConversationId(null);
  };

  const handleNewConversation = () => {
    if (isStreaming) {
      abortControllerRef.current?.abort();
      setIsStreaming(false);
    }
    setActiveConversationId(null);
    setInput("");
    setAttachments([]);
    if (activePersona) {
      applyPersonaDefaults(activePersona);
    }
  };

  const handleSelectConversation = (conversationId: string) => {
    const conv = conversations.find((c) => c.id === conversationId);
    if (!conv) return;
    if (isStreaming) {
      abortControllerRef.current?.abort();
      setIsStreaming(false);
    }
    setActiveConversationId(conv.id);
    const convPersona = personas.find((p) => p.id === conv.personaId);
    if (convPersona) {
      setActivePersonaId(convPersona.id);
      applyPersonaDefaults(convPersona);
    }
  };

  const handleDeleteConversation = (conversationId: string) => {
    setConversations((prev) => prev.filter((c) => c.id !== conversationId));
    if (activeConversationId === conversationId) {
      setActiveConversationId(null);
    }
  };

  const handleSavePersona = (saved: AIPersona) => {
    setPersonas((prev) => {
      const exists = prev.some((p) => p.id === saved.id);
      if (exists) {
        return prev.map((p) => (p.id === saved.id ? saved : p));
      }
      return [saved, ...prev];
    });
    setActivePersonaId(saved.id);
    applyPersonaDefaults(saved);
    setModalMode("closed");
    setEditingPersona(null);
  };

  const handleDeletePersona = (personaId: string) => {
    const remaining = personas.filter((p) => p.id !== personaId);
    const nextList = remaining.length > 0 ? remaining : DEFAULT_PERSONAS;
    setPersonas(nextList);
    if (activePersonaId === personaId) {
      setActivePersonaId(nextList[0].id);
      applyPersonaDefaults(nextList[0]);
      setActiveConversationId(null);
    }
    setModalMode("closed");
    setEditingPersona(null);
  };

  const handleAddQuickContact = (newContact: QuickContact) => {
    setQuickContacts((prev) => {
      const filtered = prev.filter(
        (c) => c.name.toLowerCase() !== newContact.name.toLowerCase()
      );
      const updated = [newContact, ...filtered];
      saveQuickContacts(updated);
      return updated;
    });
  };

  const handleDeleteQuickContact = (contactId: string) => {
    setQuickContacts((prev) => {
      const updated = prev.filter((c) => c.id !== contactId);
      saveQuickContacts(updated);
      return updated;
    });
  };

  const handleToggleAutoExecuteApps = (next: boolean) => {
    setAutoExecuteApps(next);
    saveAutoExecutePreference(next);
  };

  const recordActionInHistory = (action: ExecutedAppAction) => {
    setCommandHistory((prev) => {
      const updated = [action, ...prev.filter((item) => item.id !== action.id)].slice(
        0,
        40
      );
      saveCommandHistory(updated);
      return updated;
    });
  };

  const handleClearCommandHistory = () => {
    setCommandHistory([]);
    saveCommandHistory([]);
  };

  const handleAddManualMemory = (
    content: string,
    category: VirtualMemoryCategory,
    pinned: boolean
  ) => {
    const { items } = upsertVirtualMemory(virtualMemoriesRef.current, {
      content,
      category,
      pinned,
      importance: pinned ? 3 : 2,
      sourceConversationId: activeConversationIdRef.current || undefined,
    });
    virtualMemoriesRef.current = items;
    setVirtualMemories(items);
  };

  const handleTogglePinMemory = (id: string) => {
    setVirtualMemories((prev) => {
      const next = prev
        .map((m) =>
          m.id === id ? { ...m, pinned: !m.pinned, updatedAt: Date.now() } : m
        )
        .sort(
          (a, b) =>
            Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
            b.updatedAt - a.updatedAt
        );
      virtualMemoriesRef.current = next;
      return next;
    });
  };

  const handleDeleteMemoryById = (id: string) => {
    setVirtualMemories((prev) => {
      const next = prev.filter((m) => m.id !== id);
      virtualMemoriesRef.current = next;
      return next;
    });
  };

  const handleClearAllMemories = () => {
    virtualMemoriesRef.current = [];
    setVirtualMemories([]);
  };

  const handleConsolidateMemories = async (): Promise<number> => {
    const current = virtualMemoriesRef.current;
    if (current.length < 2) return 0;

    const validCategories = new Set<VirtualMemoryCategory>([
      "identity",
      "preference",
      "project",
      "instruction",
      "fact",
    ]);

    if (typeof navigator === "undefined" || navigator.onLine) {
      try {
        const res = await fetch("/api/ai/memory-consolidate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            memories: current.map((m) => ({
              category: m.category,
              content: m.content,
              pinned: Boolean(m.pinned),
              importance: m.importance,
            })),
          }),
        });
        const data = (await res.json()) as {
          memories?: Array<{
            category?: string;
            content?: string;
            importance?: number;
            pinned?: boolean;
            tags?: string[];
          }>;
        };
        if (res.ok && Array.isArray(data.memories) && data.memories.length > 0) {
          let rebuilt: VirtualMemoryItem[] = [];
          for (const entry of data.memories) {
            if (!entry.content || !entry.content.trim()) continue;
            const cat = validCategories.has(
              entry.category as VirtualMemoryCategory
            )
              ? (entry.category as VirtualMemoryCategory)
              : undefined;
            const imp =
              entry.importance === 1 ||
              entry.importance === 2 ||
              entry.importance === 3
                ? entry.importance
                : 2;
            rebuilt = upsertVirtualMemory(rebuilt, {
              content: entry.content,
              category: cat,
              pinned: Boolean(entry.pinned),
              importance: imp,
              tags: Array.isArray(entry.tags) ? entry.tags : undefined,
            }).items;
          }
          if (rebuilt.length > 0) {
            virtualMemoriesRef.current = rebuilt;
            setVirtualMemories(rebuilt);
            return Math.max(0, current.length - rebuilt.length);
          }
        }
      } catch {
        // Fall through to deterministic local deduplication
      }
    }

    let localDeduped: VirtualMemoryItem[] = [];
    for (const item of current) {
      localDeduped = upsertVirtualMemory(localDeduped, {
        content: item.content,
        category: item.category,
        tags: item.tags,
        importance: item.importance,
        pinned: item.pinned,
        sourceConversationId: item.sourceConversationId,
      }).items;
    }
    virtualMemoriesRef.current = localDeduped;
    setVirtualMemories(localDeduped);
    return Math.max(0, current.length - localDeduped.length);
  };

  const launchInstalledActionDirectly = (action: ExecutedAppAction) => {
    setPendingTouchAction(null);
    setMissingDeviceAppNotice(null);
    if (action.nativeLaunchUri) {
      lastAttemptedLaunchRef.current = {
        appId: action.appId,
        appName: action.appName,
        at: Date.now(),
      };
      launchNativeOsUri(action.nativeLaunchUri);
      return;
    }
    const rebuilt = buildExecutedAppAction(
      action.rawInput || {
        appId: action.appId,
        appName: action.appName,
        actionType: "open",
      },
      quickContactsRef.current
    );
    if (rebuilt.nativeLaunchUri) {
      lastAttemptedLaunchRef.current = {
        appId: rebuilt.appId,
        appName: rebuilt.appName,
        at: Date.now(),
      };
      launchNativeOsUri(rebuilt.nativeLaunchUri);
    }
  };

  const handleInstallApp = (
    rawAppId: string,
    rawAppName?: string,
    customUrl?: string,
    triggerNativeStore = false,
    dynamicAndroidPackage?: string,
    dynamicCustomSchemeUri?: string
  ) => {
    const resolved = resolveCatalogOrCustomApp(
      rawAppId,
      rawAppName,
      customUrl,
      dynamicAndroidPackage,
      dynamicCustomSchemeUri
    );
    setInstalledApps((prev) => {
      const filtered = prev.filter((a) => a.id !== resolved.id);
      const updated = [resolved, ...filtered];
      saveInstalledApps(updated);
      installedAppsRef.current = updated;
      return updated;
    });
    setUninstalledAppIds((prev) => {
      const updated = prev.filter((id) => id !== resolved.id);
      saveUninstalledAppIds(updated);
      uninstalledAppIdsRef.current = updated;
      return updated;
    });

    if (triggerNativeStore) {
      const { storeUri } = resolveNativeStoreInstallUri(
        resolved.id,
        resolved.name,
        resolved.androidPackage
      );
      launchNativeOsUri(storeUri);
    }
  };

  const handleUninstallApp = (
    rawAppId: string,
    rawAppName: string,
    triggerOsUninstall = true,
    dynamicAndroidPackage?: string
  ) => {
    const targetId = normalizeAppIdentifier(rawAppId, rawAppName);
    if (targetId === "play_store") return;

    const existingPkg =
      dynamicAndroidPackage ||
      installedAppsRef.current.find((a) => a.id === targetId)?.androidPackage;

    setInstalledApps((prev) => {
      const updated = prev.filter((a) => a.id !== targetId);
      saveInstalledApps(updated);
      installedAppsRef.current = updated;
      return updated;
    });
    setUninstalledAppIds((prev) => {
      if (prev.includes(targetId)) return prev;
      const updated = [...prev, targetId];
      saveUninstalledAppIds(updated);
      uninstalledAppIdsRef.current = updated;
      return updated;
    });

    if (triggerOsUninstall) {
      const { uninstallUri } = resolveNativeOsUninstallUri(
        targetId,
        rawAppName,
        existingPkg
      );
      if (uninstallUri) {
        launchNativeOsUri(uninstallUri);
      }
    }
  };

  const processExecutedActionLifecycle = async (
    rawInput: AppActionInput,
    alreadyLaunchedAppId?: string | null
  ): Promise<ExecutedAppAction> => {
    const savedAppRecord = installedAppsRef.current.find(
      (a) =>
        a.id ===
        normalizeAppIdentifier(
          rawInput.appId,
          rawInput.appName || rawInput.query
        )
    );
    const enrichedInput: AppActionInput = {
      ...rawInput,
      androidPackage: rawInput.androidPackage || savedAppRecord?.androidPackage,
      customSchemeUri:
        rawInput.customSchemeUri || savedAppRecord?.customSchemeUri,
    };

    let builtAction = buildExecutedAppAction(
      enrichedInput,
      quickContactsRef.current
    );
    const wasAlreadyLaunched = Boolean(
      alreadyLaunchedAppId && alreadyLaunchedAppId === builtAction.appId
    );

    if (builtAction.savedContact) {
      handleAddQuickContact(builtAction.savedContact);
    }

    if (builtAction.actionType === "install_app") {
      handleInstallApp(
        builtAction.appId,
        builtAction.appName,
        enrichedInput.url,
        false,
        enrichedInput.androidPackage,
        enrichedInput.customSchemeUri
      );
      const execRes = await executeClientSideAppAction(builtAction, {
        allowAutoOpen: autoExecuteAppsRef.current,
        alreadyLaunched: wasAlreadyLaunched,
      });
      const enriched: ExecutedAppAction = {
        ...builtAction,
        autoTriggered: execRes.launched,
        bridgeTriggered: execRes.bridgeTriggered,
        needsTouchToLaunch: execRes.needsTouchToLaunch,
        installStatus: "installed",
      };
      if (execRes.needsTouchToLaunch && !execRes.bridgeTriggered) {
        setPendingTouchAction(enriched);
      }
      recordActionInHistory(enriched);
      return enriched;
    }

    if (builtAction.actionType === "uninstall_app") {
      handleUninstallApp(
        builtAction.appId,
        builtAction.appName,
        false,
        enrichedInput.androidPackage
      );
      const execRes = await executeClientSideAppAction(builtAction, {
        allowAutoOpen: autoExecuteAppsRef.current,
        alreadyLaunched: wasAlreadyLaunched,
      });
      const enriched: ExecutedAppAction = {
        ...builtAction,
        autoTriggered: execRes.launched,
        bridgeTriggered: execRes.bridgeTriggered,
        needsTouchToLaunch: execRes.needsTouchToLaunch,
        installStatus: "uninstalled",
      };
      if (execRes.needsTouchToLaunch && !execRes.bridgeTriggered) {
        setPendingTouchAction(enriched);
      }
      recordActionInHistory(enriched);
      return enriched;
    }

    // Respect explicit user uninstallation until re-enabled / reinstalled
    if (uninstalledAppIdsRef.current.includes(builtAction.appId)) {
      builtAction = {
        ...builtAction,
        installStatus: "blocked_uninstalled",
        autoTriggered: false,
        summary: `«${builtAction.appName}» fue marcada como desinstalada. Pulsa para volver a habilitarla o instalarla.`,
      };
      recordActionInHistory(builtAction);
      return builtAction;
    }

    const isSystemUtility =
      builtAction.appId === "save_contact" ||
      builtAction.appId === "system_clipboard" ||
      builtAction.appId === "system_share" ||
      builtAction.appId === "system_download";

    if (
      !isSystemUtility &&
      !installedAppsRef.current.some((a) => a.id === builtAction.appId)
    ) {
      handleInstallApp(
        builtAction.appId,
        builtAction.appName,
        enrichedInput.url,
        false,
        enrichedInput.androidPackage,
        enrichedInput.customSchemeUri
      );
    }

    if (builtAction.nativeLaunchUri) {
      lastAttemptedLaunchRef.current = {
        appId: builtAction.appId,
        appName: builtAction.appName,
        at: Date.now(),
      };
    }

    const { launched, bridgeTriggered, needsTouchToLaunch } =
      await executeClientSideAppAction(builtAction, {
        allowAutoOpen: autoExecuteAppsRef.current,
        alreadyLaunched: wasAlreadyLaunched,
      });

    const enriched: ExecutedAppAction = {
      ...builtAction,
      autoTriggered: launched,
      bridgeTriggered,
      needsTouchToLaunch,
    };

    if (needsTouchToLaunch && !bridgeTriggered && enriched.nativeLaunchUri) {
      setPendingTouchAction(enriched);
    }

    recordActionInHistory(enriched);
    return enriched;
  };

  const handleRunDirectInputAction = (inputAction: AppActionInput) => {
    void processExecutedActionLifecycle(inputAction);
  };

  const streamAIResponse = async (
    targetConversationId: string,
    historyMessages: ChatMessage[],
    persona: AIPersona,
    searchEnabled: boolean,
    depth: ReasoningDepth,
    forceSpeak = false,
    alreadyLaunchedAppId?: string | null
  ) => {
    const shouldSpeak = autoSpeak || forceSpeak;
    const modelMsgId = `msg-${Date.now()}-model`;
    const lastUserMessage = [...historyMessages]
      .reverse()
      .find((m) => m.role === "user");
    const streamPhoneIntent =
      lastUserMessage && !lastUserMessage.attachments?.length
        ? extractPhoneTrackingIntent(lastUserMessage.content)
        : { kind: "none" as const };
    const instantPreviewReport =
      streamPhoneIntent.kind === "track_number"
        ? analyzePhoneNumberDeterministically(
            streamPhoneIntent.phoneCandidate,
            detectUserDefaultCountry()
          )
        : undefined;

    const placeholderModelMessage: ChatMessage = {
      id: modelMsgId,
      role: "model",
      content: "",
      createdAt: Date.now(),
      reasoningUsed: depth,
      webSearchUsed: searchEnabled,
      ...(instantPreviewReport?.isValid
        ? { phoneReport: instantPreviewReport }
        : {}),
    };

    setConversations((prev) =>
      prev.map((c) =>
        c.id === targetConversationId
          ? {
              ...c,
              updatedAt: Date.now(),
              messages: [...historyMessages, placeholderModelMessage],
            }
          : c
      )
    );

    setIsStreaming(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const createProgressiveAutoReader = (
      targetMessageId: string,
      targetPersona: AIPersona,
      onComplete?: () => void
    ) => {
      stopAllSpeech();
      const sessionId = speechSessionIdRef.current;

      const gaplessSession = createGaplessSpeechSession({
        hudResonance: Boolean(targetPersona.hudResonance),
        rate: targetPersona.voiceRate,
        pitchSemitones: targetPersona.voicePitch,
        onFirstAudioStart: () => {
          if (speechSessionIdRef.current !== sessionId) return;
          setLoadingAudioMessageId((curr) =>
            curr === targetMessageId ? null : curr
          );
          setPlayingMessageId(targetMessageId);
        },
        onAllEnded: () => {
          if (speechSessionIdRef.current !== sessionId) return;
          activeAudioRef.current = null;
          setPlayingMessageId(null);
          setLoadingAudioMessageId((curr) =>
            curr === targetMessageId ? null : curr
          );
          onComplete?.();
        },
      });

      activeAudioRef.current = gaplessSession;
      setLoadingAudioMessageId(targetMessageId);

      const textSegments: string[] = [];
      const slotPromises: Array<Promise<string | null> | undefined> = [];
      let startedFetchCount = 0;
      let inFlightFetches = 0;
      let nextEnqueueIdx = 0;
      let inputFinished = false;
      let feederRunning = false;
      let enqueuedAnyAudio = false;
      const MAX_CONCURRENT_TTS = 4;

      const fetchTtsWithRetry = async (
        chunkText: string
      ): Promise<string | null> => {
        const cached = getCachedOfflineTtsPhrase(
          chunkText,
          targetPersona.voiceName
        );
        if (cached) return cached;
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          return null;
        }
        for (let attempt = 0; attempt < 4; attempt++) {
          if (speechSessionIdRef.current !== sessionId) return null;
          if (typeof navigator !== "undefined" && !navigator.onLine) {
            return null;
          }
          try {
            const res = await fetch("/api/ai/tts", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                text: chunkText,
                voiceName: targetPersona.voiceName,
                voiceStyle: targetPersona.voiceStyle,
              }),
            });
            const data = await res.json();
            if (res.ok && data?.audioBase64) {
              return data.audioBase64 as string;
            }
          } catch {
            // Will retry below
          }
          if (attempt < 3) {
            await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
          }
        }
        return null;
      };

      const kickPrefetch = () => {
        while (
          startedFetchCount < textSegments.length &&
          inFlightFetches < MAX_CONCURRENT_TTS &&
          speechSessionIdRef.current === sessionId
        ) {
          const idx = startedFetchCount;
          startedFetchCount += 1;
          inFlightFetches += 1;
          slotPromises[idx] = fetchTtsWithRetry(textSegments[idx]).finally(
            () => {
              inFlightFetches = Math.max(0, inFlightFetches - 1);
              kickPrefetch();
            }
          );
        }
      };

      const runFeeder = async () => {
        if (feederRunning) return;
        feederRunning = true;
        try {
          while (nextEnqueueIdx < textSegments.length) {
            if (speechSessionIdRef.current !== sessionId) return;
            const idx = nextEnqueueIdx;
            kickPrefetch();
            const pendingPromise = slotPromises[idx];
            if (!pendingPromise) break;

            const wavBase64 = await pendingPromise;
            if (speechSessionIdRef.current !== sessionId) return;

            nextEnqueueIdx += 1;
            const hasMoreExpected =
              !inputFinished || nextEnqueueIdx < textSegments.length;

            if (wavBase64) {
              enqueuedAnyAudio = true;
              await gaplessSession.enqueueSegment(wavBase64, hasMoreExpected);
            }
          }

          if (
            inputFinished &&
            nextEnqueueIdx >= textSegments.length &&
            speechSessionIdRef.current === sessionId
          ) {
            setLoadingAudioMessageId((curr) =>
              curr === targetMessageId ? null : curr
            );
            if (!enqueuedAnyAudio && textSegments.length > 0) {
              gaplessSession.stop();
              const offlineHandle = speakOfflineJarvisVoice(
                textSegments.join(" "),
                {
                  rate: targetPersona.voiceRate,
                  pitchSemitones: targetPersona.voicePitch,
                  onStart: () => {
                    if (speechSessionIdRef.current !== sessionId) return;
                    setPlayingMessageId(targetMessageId);
                  },
                  onEnded: () => {
                    if (speechSessionIdRef.current !== sessionId) return;
                    activeAudioRef.current = null;
                    setPlayingMessageId(null);
                    onComplete?.();
                  },
                }
              );
              activeAudioRef.current = offlineHandle;
              return;
            }
            gaplessSession.markStreamComplete();
          }
        } finally {
          feederRunning = false;
        }
      };

      return {
        pushSegment: (seg: string) => {
          if (speechSessionIdRef.current !== sessionId || !seg) return;
          textSegments.push(seg);
          kickPrefetch();
          void runFeeder();
        },
        finishInput: () => {
          if (speechSessionIdRef.current !== sessionId) return;
          inputFinished = true;
          kickPrefetch();
          void runFeeder();
        },
      };
    };

    const autoReader = shouldSpeak
      ? createProgressiveAutoReader(modelMsgId, persona, () => {
          if (forceSpeak && wakeIsListeningRef.current) {
            wakeFollowUpRef.current?.(12_000);
          }
        })
      : null;

    let pendingSpeechText = "";
    let enqueuedChunkCount = 0;

    const pumpProgressiveSpeech = (flushAll: boolean) => {
      if (!autoReader) return;

      while (true) {
        const { chunk, rest } = extractSpeakableChunk(
          pendingSpeechText,
          enqueuedChunkCount === 0,
          flushAll
        );
        pendingSpeechText = rest;
        if (!chunk) break;

        enqueuedChunkCount += 1;
        autoReader.pushSegment(chunk);
        if (flushAll) break;
      }

      if (flushAll) {
        autoReader.finishInput();
      }
    };

    const executeOfflineResponseFlow = async () => {
      const offlineRes = await runOfflineJarvisTurn({
        userText: lastUserMessage?.content || "",
        hasAttachments: Boolean(lastUserMessage?.attachments?.length),
        quickContacts: quickContactsRef.current,
        installedApps: installedAppsRef.current,
        uninstalledAppIds: uninstalledAppIdsRef.current,
        conversations: conversationsRef.current,
        virtualMemories: virtualMemoriesRef.current,
        sourceConversationId: targetConversationId,
        wakeListening: wakeIsListeningRef.current,
        assistantName: persona.name,
        alreadyLaunchedAppId,
      });

      if (offlineRes.updatedVirtualMemories) {
        virtualMemoriesRef.current = offlineRes.updatedVirtualMemories;
        setVirtualMemories(offlineRes.updatedVirtualMemories);
      }

      if (offlineRes.addedContact) {
        const added = offlineRes.addedContact;
        setQuickContacts((prev) => [
          added,
          ...prev.filter((c) => c.phone !== added.phone),
        ]);
      }

      let executedActions: ExecutedAppAction[] = [];
      if (offlineRes.appAction) {
        const enriched = await processExecutedActionLifecycle(
          offlineRes.appAction,
          alreadyLaunchedAppId
        );
        executedActions = [enriched];
      }

      if (offlineRes.openModal === "apps") setIsAppsModalOpen(true);
      else if (offlineRes.openModal === "memory") setIsMemoryModalOpen(true);
      else if (offlineRes.openModal === "tracker") {
        setPhoneTrackerInitialTab("lookup");
        setIsPhoneTrackerModalOpen(true);
      } else if (offlineRes.openModal === "handsfree") {
        setIsHandsFreeModalOpen(true);
      } else if (offlineRes.openModal === "install") {
        setIsInstallModalOpen(true);
      }

      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConversationId
            ? {
                ...c,
                updatedAt: Date.now(),
                messages: c.messages.map((m) =>
                  m.id === modelMsgId
                    ? {
                        ...m,
                        content: offlineRes.replyContent,
                        ...(executedActions.length > 0
                          ? { actions: executedActions }
                          : {}),
                        ...(offlineRes.phoneReport
                          ? { phoneReport: offlineRes.phoneReport }
                          : {}),
                        isError: false,
                      }
                    : m
                ),
              }
            : c
        )
      );

      if (autoReader) {
        autoReader.pushSegment(
          offlineRes.spokenContent || offlineRes.replyContent.replace(/\*\*/g, "")
        );
        autoReader.finishInput();
      }
    };

    let accumulatedText = "";

    try {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await executeOfflineResponseFlow();
        return;
      }

      // Passive zero-cost client memory extraction + working/episodic context preparation
      let workingMemories = virtualMemoriesRef.current;
      const inlineCapturedUpdates: Array<{
        action: "saved" | "deleted";
        summary: string;
      }> = [];

      if (lastUserMessage?.content) {
        const quickExtract = autoExtractLightweightMemoriesFromTurn(
          lastUserMessage.content,
          workingMemories,
          targetConversationId
        );
        if (quickExtract.newlyAdded.length > 0) {
          workingMemories = quickExtract.items;
          virtualMemoriesRef.current = workingMemories;
          setVirtualMemories(workingMemories);
          for (const added of quickExtract.newlyAdded) {
            inlineCapturedUpdates.push({
              action: "saved",
              summary: added.content,
            });
          }
        }
      }

      const relevantMemories = retrieveRelevantVirtualMemory(
        workingMemories,
        lastUserMessage?.content || "",
        16
      );
      const crossChatEpisodes = retrieveCrossConversationEpisodes(
        conversationsRef.current,
        targetConversationId,
        lastUserMessage?.content || "",
        5
      );
      const earlierTurns =
        historyMessages.length > 24 ? historyMessages.slice(0, -24) : [];
      const earlierSummary =
        earlierTurns.length > 0
          ? earlierTurns
              .slice(-12)
              .map(
                (m) =>
                  `${m.role === "user" ? "Usuario" : "JARVIS"}: ${m.content.replace(/\s+/g, " ").slice(0, 180)}`
              )
              .join("\n")
          : "";

      const clientLocalTime = `${new Date().toLocaleString("es-ES", {
        dateStyle: "full",
        timeStyle: "short",
      })} (${new Date().toISOString()})`;
      const clientTimezone =
        Intl.DateTimeFormat().resolvedOptions().timeZone || "";
      const clientDefaultCountry = detectUserDefaultCountry(clientTimezone);

      const response = await fetch("/api/ai/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          messages: historyMessages.slice(-24).map((m) => ({
            role: m.role,
            content: m.content,
            attachments: m.attachments?.map((a) => ({
              name: a.name,
              mimeType: a.mimeType,
              base64Data: a.base64Data,
            })),
          })),
          systemInstruction: persona.systemInstruction,
          useWebSearch: searchEnabled,
          thinkingLevel: depth,
          quickContacts: quickContactsRef.current,
          installedApps: installedAppsRef.current.map((a) => a.name),
          uninstalledApps: uninstalledAppIdsRef.current,
          virtualMemories: relevantMemories.map((m) => ({
            category: m.category,
            content: m.content,
            pinned: m.pinned,
          })),
          crossChatEpisodes,
          ...(earlierSummary ? { earlierSummary } : {}),
          clientLocalTime,
          clientTimezone,
          clientDefaultCountry,
        }),
      });

      if (!response.ok || !response.body) {
        throw new Error("No se pudo establecer conexión con el servidor de IA.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let latestSources: GroundingSource[] = [];
      let latestActions: ExecutedAppAction[] = [];
      let latestMemoryUpdates: Array<{
        action: "saved" | "deleted";
        summary: string;
      }> = [...inlineCapturedUpdates];

      if (latestMemoryUpdates.length > 0) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConversationId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === modelMsgId
                      ? { ...m, memoryUpdates: latestMemoryUpdates }
                      : m
                  ),
                }
              : c
          )
        );
      }

      const validMemoryCategories = new Set<VirtualMemoryCategory>([
        "identity",
        "preference",
        "project",
        "instruction",
        "fact",
      ]);

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() || "";

        for (const rawEvent of events) {
          const line = rawEvent
            .split("\n")
            .find((l) => l.startsWith("data: "));
          if (!line) continue;

          try {
            const payload = JSON.parse(line.slice(6));
            if (payload.type === "text" && typeof payload.content === "string") {
              accumulatedText += payload.content;
              pendingSpeechText += payload.content;
              pumpProgressiveSpeech(false);

              setConversations((prev) =>
                prev.map((c) =>
                  c.id === targetConversationId
                    ? {
                        ...c,
                        updatedAt: Date.now(),
                        messages: c.messages.map((m) =>
                          m.id === modelMsgId
                            ? { ...m, content: accumulatedText }
                            : m
                        ),
                      }
                    : c
                )
              );
            } else if (
              payload.type === "app_action" &&
              payload.action &&
              typeof payload.action === "object"
            ) {
              const enrichedAction = await processExecutedActionLifecycle(
                payload.action as AppActionInput,
                alreadyLaunchedAppId
              );
              latestActions = [...latestActions, enrichedAction];

              setConversations((prev) =>
                prev.map((c) =>
                  c.id === targetConversationId
                    ? {
                        ...c,
                        updatedAt: Date.now(),
                        messages: c.messages.map((m) =>
                          m.id === modelMsgId
                            ? { ...m, actions: latestActions }
                            : m
                        ),
                      }
                    : c
                )
              );
            } else if (payload.type === "memory_op") {
              if (
                payload.op === "save" &&
                payload.memory &&
                typeof payload.memory.content === "string" &&
                payload.memory.content.trim()
              ) {
                const rawCat = payload.memory.category as VirtualMemoryCategory;
                const cat = validMemoryCategories.has(rawCat)
                  ? rawCat
                  : undefined;
                const imp =
                  payload.memory.importance === 1 ||
                  payload.memory.importance === 2 ||
                  payload.memory.importance === 3
                    ? (payload.memory.importance as 1 | 2 | 3)
                    : undefined;
                const { items, savedItem } = upsertVirtualMemory(
                  virtualMemoriesRef.current,
                  {
                    content: payload.memory.content,
                    category: cat,
                    importance: imp,
                    pinned:
                      typeof payload.memory.pinned === "boolean"
                        ? payload.memory.pinned
                        : undefined,
                    tags: Array.isArray(payload.memory.tags)
                      ? payload.memory.tags
                      : undefined,
                    sourceConversationId: targetConversationId,
                  }
                );
                virtualMemoriesRef.current = items;
                setVirtualMemories(items);
                latestMemoryUpdates = [
                  ...latestMemoryUpdates,
                  { action: "saved", summary: savedItem.content },
                ];
              } else if (
                payload.op === "delete" &&
                typeof payload.query === "string" &&
                payload.query.trim()
              ) {
                const { items, removed } = deleteVirtualMemoryByQuery(
                  virtualMemoriesRef.current,
                  payload.query
                );
                if (removed.length > 0) {
                  virtualMemoriesRef.current = items;
                  setVirtualMemories(items);
                  latestMemoryUpdates = [
                    ...latestMemoryUpdates,
                    {
                      action: "deleted",
                      summary: removed.map((r) => r.content).join("; "),
                    },
                  ];
                }
              }

              if (latestMemoryUpdates.length > 0) {
                setConversations((prev) =>
                  prev.map((c) =>
                    c.id === targetConversationId
                      ? {
                          ...c,
                          messages: c.messages.map((m) =>
                            m.id === modelMsgId
                              ? { ...m, memoryUpdates: latestMemoryUpdates }
                              : m
                          ),
                        }
                      : c
                  )
                );
              }
            } else if (
              payload.type === "phone_report" &&
              payload.report &&
              typeof payload.report === "object"
            ) {
              const incomingReport = payload.report as PhoneTrackingReport;
              setConversations((prev) =>
                prev.map((c) =>
                  c.id === targetConversationId
                    ? {
                        ...c,
                        updatedAt: Date.now(),
                        messages: c.messages.map((m) =>
                          m.id === modelMsgId
                            ? { ...m, phoneReport: incomingReport }
                            : m
                        ),
                      }
                    : c
                )
              );
            } else if (
              payload.type === "sources" &&
              Array.isArray(payload.sources)
            ) {
              latestSources = payload.sources;
              setConversations((prev) =>
                prev.map((c) =>
                  c.id === targetConversationId
                    ? {
                        ...c,
                        messages: c.messages.map((m) =>
                          m.id === modelMsgId
                            ? { ...m, sources: latestSources }
                            : m
                        ),
                      }
                    : c
                )
              );
            } else if (payload.type === "error") {
              throw new Error(
                payload.message || "Error al generar la respuesta."
              );
            }
          } catch (innerErr) {
            if (
              innerErr instanceof Error &&
              innerErr.message &&
              !innerErr.message.includes("JSON")
            ) {
              throw innerErr;
            }
          }
        }
      }

      pumpProgressiveSpeech(true);

      // Non-blocking background Virtual Memory distillation so J.A.R.V.I.S. learns subtle durable context
      if (
        lastUserMessage?.content &&
        lastUserMessage.content.trim().length >= 16 &&
        accumulatedText.trim().length >= 20 &&
        (typeof navigator === "undefined" || navigator.onLine)
      ) {
        void fetch("/api/ai/memory-extract", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userMessage: lastUserMessage.content,
            assistantMessage: accumulatedText.slice(0, 400),
            existingMemories: virtualMemoriesRef.current
              .slice(0, 30)
              .map((m) => ({ category: m.category, content: m.content })),
          }),
        })
          .then((r) => r.json())
          .then(
            (data: {
              operations?: Array<{
                action?: string;
                content?: string;
                category?: string;
                importance?: number;
                pinned?: boolean;
                tags?: string[];
              }>;
            }) => {
              if (!Array.isArray(data?.operations) || data.operations.length === 0) {
                return;
              }
              let updated = virtualMemoriesRef.current;
              const appendedNotes: Array<{
                action: "saved" | "deleted";
                summary: string;
              }> = [];
              for (const op of data.operations) {
                if (!op.content || !op.content.trim()) continue;
                if (op.action === "delete") {
                  const del = deleteVirtualMemoryByQuery(updated, op.content);
                  if (del.removed.length > 0) {
                    updated = del.items;
                    appendedNotes.push({
                      action: "deleted",
                      summary: del.removed.map((r) => r.content).join("; "),
                    });
                  }
                } else {
                  const cat = validMemoryCategories.has(
                    op.category as VirtualMemoryCategory
                  )
                    ? (op.category as VirtualMemoryCategory)
                    : undefined;
                  const imp =
                    op.importance === 1 ||
                    op.importance === 2 ||
                    op.importance === 3
                      ? (op.importance as 1 | 2 | 3)
                      : undefined;
                  const up = upsertVirtualMemory(updated, {
                    content: op.content,
                    category: cat,
                    importance: imp,
                    pinned:
                      typeof op.pinned === "boolean" ? op.pinned : undefined,
                    tags: Array.isArray(op.tags) ? op.tags : undefined,
                    sourceConversationId: targetConversationId,
                  });
                  updated = up.items;
                  if (!up.isUpdate) {
                    appendedNotes.push({
                      action: "saved",
                      summary: up.savedItem.content,
                    });
                  }
                }
              }
              if (updated !== virtualMemoriesRef.current) {
                virtualMemoriesRef.current = updated;
                setVirtualMemories(updated);
              }
              if (appendedNotes.length > 0) {
                setConversations((prev) =>
                  prev.map((c) =>
                    c.id === targetConversationId
                      ? {
                          ...c,
                          messages: c.messages.map((m) =>
                            m.id === modelMsgId
                              ? {
                                  ...m,
                                  memoryUpdates: [
                                    ...(m.memoryUpdates || []),
                                    ...appendedNotes,
                                  ],
                                }
                              : m
                          ),
                        }
                      : c
                  )
                );
              }
            }
          )
          .catch(() => {});
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        // User intentionally stopped generation
        return;
      }

      if (!accumulatedText.trim()) {
        try {
          await executeOfflineResponseFlow();
          return;
        } catch {
          // Fall through to standard error formatting
        }
      }

      pumpProgressiveSpeech(true);
      const errMessage =
        err instanceof Error
          ? err.message
          : "Ocurrió un error al consultar el modelo.";

      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConversationId
            ? {
                ...c,
                messages: c.messages.map((m) =>
                  m.id === modelMsgId
                    ? {
                        ...m,
                        content: m.content
                          ? `${m.content}\n\n---\n*Nota: ${errMessage}*`
                          : errMessage,
                        isError: !m.content,
                      }
                    : m
                ),
              }
            : c
        )
      );
    } finally {
      setIsStreaming(false);
      abortControllerRef.current = null;
    }
  };

  const appendConversationTurn = (
    userMsg: ChatMessage,
    modelMsg: ChatMessage
  ): string => {
    let resolvedConvId = activeConversationId;
    if (!resolvedConvId) {
      resolvedConvId = `conv-${Date.now()}`;
      const newConv: Conversation = {
        id: resolvedConvId,
        title: (userMsg.content || "Conversación").slice(0, 54),
        personaId: activePersona.id,
        messages: [userMsg, modelMsg],
        updatedAt: Date.now(),
      };
      setConversations((prev) => [newConv, ...prev]);
      setActiveConversationId(resolvedConvId);
    } else {
      const targetId = resolvedConvId;
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetId
            ? {
                ...c,
                updatedAt: Date.now(),
                messages: [...c.messages, userMsg, modelMsg],
              }
            : c
        )
      );
    }
    return resolvedConvId;
  };

  const resolveSuggestionInConversation = (
    promptId: string,
    update: Partial<AppSuggestionPrompt>
  ) => {
    setConversations((prev) =>
      prev.map((c) => ({
        ...c,
        messages: c.messages.map((m) =>
          m.appSuggestion && m.appSuggestion.id === promptId
            ? {
                ...m,
                appSuggestion: {
                  ...m.appSuggestion,
                  ...update,
                },
              }
            : m
        ),
      }))
    );
  };

  const confirmAndExecuteSuggestion = async (
    prompt: AppSuggestionPrompt,
    candidate: AppMatchCandidate,
    options?: {
      appendUserText?: string;
      forceSpeak?: boolean;
    }
  ) => {
    pendingAppSuggestionRef.current = null;
    resolveSuggestionInConversation(prompt.id, {
      resolvedAppId: candidate.appId,
      dismissed: false,
    });

    const actionType =
      prompt.originalActionType === "install_app" ||
      prompt.originalActionType === "uninstall_app"
        ? prompt.originalActionType
        : "open";

    const actionInput: AppActionInput = {
      appId: candidate.appId,
      appName: candidate.appName,
      actionType,
      androidPackage: candidate.androidPackage,
    };

    let syncLaunchedId: string | null = null;
    if (autoExecuteAppsRef.current) {
      const builtPre = buildExecutedAppAction(
        actionInput,
        quickContactsRef.current
      );
      const isBlocked =
        actionType !== "install_app" &&
        actionType !== "uninstall_app" &&
        uninstalledAppIdsRef.current.includes(builtPre.appId);
      if (!isBlocked && builtPre.nativeLaunchUri) {
        lastAttemptedLaunchRef.current = {
          appId: builtPre.appId,
          appName: builtPre.appName,
          at: Date.now(),
        };
        const { attempted, hadUserActivation } = launchNativeOsUri(
          builtPre.nativeLaunchUri
        );
        if (attempted && hadUserActivation) {
          syncLaunchedId = builtPre.appId;
        }
      }
    }

    const enriched = await processExecutedActionLifecycle(
      actionInput,
      syncLaunchedId
    );

    const verbPhrase =
      actionType === "install_app"
        ? `Abriendo tienda para instalar **${candidate.appName}**`
        : actionType === "uninstall_app"
          ? `Preparando desinstalación de **${candidate.appName}**`
          : `Abriendo **${candidate.appName}**`;
    const replyContent = `Enseguida, señor. ${verbPhrase}.`;

    const modelMsg: ChatMessage = {
      id: `msg-${Date.now() + 1}-model`,
      role: "model",
      content: replyContent,
      createdAt: Date.now() + 1,
      actions: [enriched],
    };

    if (options?.appendUserText) {
      const userMsg: ChatMessage = {
        id: `msg-${Date.now()}-user`,
        role: "user",
        content: options.appendUserText,
        createdAt: Date.now(),
      };
      appendConversationTurn(userMsg, modelMsg);
    } else if (activeConversationId) {
      const targetId = activeConversationId;
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetId
            ? {
                ...c,
                updatedAt: Date.now(),
                messages: [...c.messages, modelMsg],
              }
            : c
        )
      );
    }

    if (autoSpeak || options?.forceSpeak) {
      void synthesizeAndPlayAudio(
        modelMsg.id,
        replyContent.replace(/\*\*/g, ""),
        activePersona
      );
    }
  };

  const dismissSuggestionPrompt = (
    prompt: AppSuggestionPrompt,
    options?: {
      appendUserText?: string;
      forceSpeak?: boolean;
    }
  ) => {
    pendingAppSuggestionRef.current = null;
    resolveSuggestionInConversation(prompt.id, { dismissed: true });

    const replyContent =
      "Entendido, señor. Indíqueme el nombre exacto de la aplicación que desea abrir o pídame ejecutar un diagnóstico.";
    const modelMsg: ChatMessage = {
      id: `msg-${Date.now() + 1}-model`,
      role: "model",
      content: replyContent,
      createdAt: Date.now() + 1,
    };

    if (options?.appendUserText) {
      const userMsg: ChatMessage = {
        id: `msg-${Date.now()}-user`,
        role: "user",
        content: options.appendUserText,
        createdAt: Date.now(),
      };
      appendConversationTurn(userMsg, modelMsg);
    } else if (activeConversationId) {
      const targetId = activeConversationId;
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetId
            ? {
                ...c,
                updatedAt: Date.now(),
                messages: [...c.messages, modelMsg],
              }
            : c
        )
      );
    }

    if (autoSpeak || options?.forceSpeak) {
      void synthesizeAndPlayAudio(
        modelMsg.id,
        replyContent,
        activePersona,
        () => {
          if (options?.forceSpeak && wakeIsListeningRef.current) {
            wakeFollowUpRef.current?.(12_000);
          }
        }
      );
    }
  };

  const handleSendMessage = async (
    overrideText?: string,
    options?: { forceSpeak?: boolean }
  ) => {
    const textToSend =
      typeof overrideText === "string" ? overrideText : input.trim();
    const currentAttachments =
      typeof overrideText === "string" ? [] : attachments;

    if ((!textToSend && currentAttachments.length === 0) || isStreaming) {
      return;
    }

    // Unlock WebAudio synchronously inside the user's send/click/key gesture so automatic speech never stalls!
    void unlockAudioEngine();

    setPendingTouchAction(null);
    setMissingDeviceAppNotice(null);

    // 0. Check if user is replying ("sí", "no", "la segunda") to a pending app confirmation prompt
    if (currentAttachments.length === 0 && pendingAppSuggestionRef.current) {
      const pending = pendingAppSuggestionRef.current;
      const replyDecision = parsePendingSuggestionReply(
        textToSend,
        pending.prompt.candidates
      );
      if (
        replyDecision.kind === "confirm" ||
        replyDecision.kind === "select_index"
      ) {
        if (typeof overrideText !== "string") {
          setInput("");
        }
        const idx = replyDecision.candidateIndex ?? 0;
        const chosen =
          pending.prompt.candidates[idx] || pending.prompt.candidates[0];
        if (chosen) {
          await confirmAndExecuteSuggestion(pending.prompt, chosen, {
            appendUserText: textToSend,
            forceSpeak: options?.forceSpeak,
          });
          return;
        }
      } else if (replyDecision.kind === "reject") {
        if (typeof overrideText !== "string") {
          setInput("");
        }
        dismissSuggestionPrompt(pending.prompt, {
          appendUserText: textToSend,
          forceSpeak: options?.forceSpeak,
        });
        return;
      } else {
        // Unrelated new topic: clear pending confirmation prompt and proceed
        pendingAppSuggestionRef.current = null;
      }
    }

    // Direct Self-Installation Command ("Instálalo como aplicación", "Instala JARVIS")
    if (currentAttachments.length === 0 && isSelfJarvisInstallRequest(textToSend)) {
      if (typeof overrideText !== "string") {
        setInput("");
      }
      if (pwa.isInstallable) {
        const accepted = await pwa.install();
        if (!accepted) {
          setIsInstallModalOpen(true);
        }
      } else {
        setIsInstallModalOpen(true);
      }

      const replyContent = pwa.isInstalled
        ? "Señor, JARVIS ya se encuentra instalado como aplicación independiente en este dispositivo."
        : pwa.isInIframe
          ? "Enseguida, señor. He abierto el instalador en pantalla: pulse **«Abrir instalador directo de JARVIS»** para abrirlo fuera de la vista previa y confirmar **«Instalar aplicación»** en un toque."
          : "Enseguida, señor. He desplegado el instalador directo de **JARVIS** en pantalla para agregarlo con su propio icono a su dispositivo.";

      const userMsg: ChatMessage = {
        id: `msg-${Date.now()}-user`,
        role: "user",
        content: textToSend,
        createdAt: Date.now(),
      };
      const modelMsg: ChatMessage = {
        id: `msg-${Date.now() + 1}-model`,
        role: "model",
        content: replyContent,
        createdAt: Date.now() + 1,
      };

      if (!activeConversationId) {
        const newId = `conv-${Date.now()}`;
        const newConv: Conversation = {
          id: newId,
          title: textToSend.slice(0, 54),
          personaId: activePersona.id,
          messages: [userMsg, modelMsg],
          updatedAt: Date.now(),
        };
        setConversations((prev) => [newConv, ...prev]);
        setActiveConversationId(newId);
      } else {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === activeConversationId
              ? {
                  ...c,
                  updatedAt: Date.now(),
                  messages: [...c.messages, userMsg, modelMsg],
                }
              : c
          )
        );
      }

      if (autoSpeak || options?.forceSpeak) {
        void synthesizeAndPlayAudio(
          modelMsg.id,
          replyContent.replace(/\*\*/g, ""),
          activePersona
        );
      }
      return;
    }

    // Direct Hands-Free Wake Setup Request ("Solo con decir JARVIS se prenda el micrófono sin entrar a la app")
    if (
      currentAttachments.length === 0 &&
      isHandsFreeWithoutEnteringRequest(textToSend)
    ) {
      if (typeof overrideText !== "string") {
        setInput("");
      }
      await wakeArmImmediateRef.current?.(24_000);
      setIsHandsFreeModalOpen(true);

      const replyContent =
        "Listo, señor. He dejado el micrófono calibrado y siempre atento a la palabra **«JARVIS»**:\n\n" +
        "1. **En segundo plano (automático)**: Ya puede salir a la pantalla de inicio o usar WhatsApp, YouTube o cualquier app y solo decir **«JARVIS»**; el micrófono se prenderá solo y me escuchará responderle sin volver a entrar aquí.\n" +
        "2. **Con la aplicación 100% cerrada**: He abierto en pantalla el panel **Voz manos libres «JARVIS»** donde puede descargar en un toque la macro directa de Android (o el atajo de iPhone) para que el teléfono prenda el micrófono incluso con JARVIS totalmente cerrado.";

      const userMsg: ChatMessage = {
        id: `msg-${Date.now()}-user`,
        role: "user",
        content: textToSend,
        createdAt: Date.now(),
      };
      const modelMsg: ChatMessage = {
        id: `msg-${Date.now() + 1}-model`,
        role: "model",
        content: replyContent,
        createdAt: Date.now() + 1,
      };

      if (!activeConversationId) {
        const newId = `conv-${Date.now()}`;
        const newConv: Conversation = {
          id: newId,
          title: textToSend.slice(0, 54),
          personaId: activePersona.id,
          messages: [userMsg, modelMsg],
          updatedAt: Date.now(),
        };
        setConversations((prev) => [newConv, ...prev]);
        setActiveConversationId(newId);
      } else {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === activeConversationId
              ? {
                  ...c,
                  updatedAt: Date.now(),
                  messages: [...c.messages, userMsg, modelMsg],
                }
              : c
          )
        );
      }

      if (autoSpeak || options?.forceSpeak) {
        void synthesizeAndPlayAudio(modelMsg.id, replyContent, activePersona);
      }
      return;
    }

    const detectedPhoneIntent =
      currentAttachments.length === 0
        ? extractPhoneTrackingIntent(textToSend)
        : { kind: "none" as const };

    // Direct Self Exact GPS Location Request ("Dame mi ubicación exacta", "Dónde estoy exactamente")
    if (detectedPhoneIntent.kind === "locate_self_gps") {
      if (typeof overrideText !== "string") {
        setInput("");
      }

      const userMsg: ChatMessage = {
        id: `msg-${Date.now()}-user`,
        role: "user",
        content: textToSend,
        createdAt: Date.now(),
      };
      const modelMsgId = `msg-${Date.now() + 1}-model`;
      const pendingModelMsg: ChatMessage = {
        id: modelMsgId,
        role: "model",
        content:
          "Triangulando señal GPS satelital de alta precisión y geocodificando su calle exacta, señor...",
        createdAt: Date.now() + 1,
      };

      let targetId = activeConversationId;
      if (!targetId) {
        targetId = `conv-${Date.now()}`;
        const newConv: Conversation = {
          id: targetId,
          title: textToSend.slice(0, 54),
          personaId: activePersona.id,
          messages: [userMsg, pendingModelMsg],
          updatedAt: Date.now(),
        };
        setConversations((prev) => [newConv, ...prev]);
        setActiveConversationId(targetId);
      } else {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetId
              ? {
                  ...c,
                  updatedAt: Date.now(),
                  messages: [...c.messages, userMsg, pendingModelMsg],
                }
              : c
          )
        );
      }

      if ("geolocation" in navigator) {
        void (async () => {
          try {
            const pos = await acquireBestGpsPosition({
              targetAccuracyMeters: 15,
              refinementWindowMs: 4_500,
              timeoutMs: 15_000,
            });

            let gpsReport: PhoneTrackingReport | null = null;
            if (typeof navigator === "undefined" || navigator.onLine) {
              try {
                const res = await fetch("/api/phone/reverse-geocode", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    latitude: pos.coords.latitude,
                    longitude: pos.coords.longitude,
                    accuracyMeters: pos.coords.accuracy,
                    label: "Mi ubicación GPS exacta",
                  }),
                });
                const data = await res.json();
                if (res.ok && data?.report) {
                  gpsReport = data.report as PhoneTrackingReport;
                  saveLastKnownGpsReport(gpsReport);
                }
              } catch {
                // Fall back to direct satellite GNSS report below when offline
              }
            }

            if (!gpsReport) {
              gpsReport = buildOfflineSatelliteGpsReport({
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
                accuracyMeters: pos.coords.accuracy,
                altitudeMeters: pos.coords.altitude,
                speedMps: pos.coords.speed,
              });
            }

            const isOfflineGps =
              typeof navigator !== "undefined" && !navigator.onLine;
            const finalReply = isOfflineGps
              ? `A su servicio, señor. He obtenido su **ubicación GPS por satélite sin conexión a internet**:\n\n- **Coordenadas satelitales:** \`${gpsReport.latitude.toFixed(6)}, ${gpsReport.longitude.toFixed(6)}\`\n- **Plus Code:** \`${gpsReport.locationDetails?.plusCode || ""}\`\n- **Precisión del sensor:** ±${Math.round(gpsReport.accuracyMeters || 10)} metros`
              : `A su servicio, señor. He obtenido su **ubicación GPS exacta en tiempo real**:\n\n- **Dirección exacta:** ${gpsReport.exactAddress}\n- **Coordenadas satelitales:** \`${gpsReport.latitude.toFixed(6)}, ${gpsReport.longitude.toFixed(6)}\`\n- **Precisión del sensor:** ±${Math.round(gpsReport.accuracyMeters || 5)} metros\n\nHe desplegado el mapa interactivo a nivel de calle y acceso directo a Street View 360° aquí mismo.`;

            setConversations((prev) =>
              prev.map((c) =>
                c.id === targetId
                  ? {
                      ...c,
                      updatedAt: Date.now(),
                      messages: c.messages.map((m) =>
                        m.id === modelMsgId
                          ? {
                              ...m,
                              content: finalReply,
                              phoneReport: gpsReport,
                            }
                          : m
                      ),
                    }
                  : c
              )
            );
            if (autoSpeak || options?.forceSpeak) {
              void synthesizeAndPlayAudio(
                modelMsgId,
                gpsReport.spokenSummary,
                activePersona
              );
            }
            return;
          } catch {
            const fallbackMsg =
              "Señor, necesito que autorice el permiso de **Ubicación GPS** en su navegador. He abierto el módulo de **Mi ubicación exacta (GPS)** en pantalla para que pueda activarlo con un toque.";
            setConversations((prev) =>
              prev.map((c) =>
                c.id === targetId
                  ? {
                      ...c,
                      messages: c.messages.map((m) =>
                        m.id === modelMsgId ? { ...m, content: fallbackMsg } : m
                      ),
                    }
                  : c
              )
            );
            setPhoneTrackerInitialTab("self_gps");
            setIsPhoneTrackerModalOpen(true);
            if (autoSpeak || options?.forceSpeak) {
              void synthesizeAndPlayAudio(
                modelMsgId,
                fallbackMsg.replace(/\*\*/g, ""),
                activePersona
              );
            }
          }
        })();
      } else {
        setPhoneTrackerInitialTab("self_gps");
        setIsPhoneTrackerModalOpen(true);
      }
      return;
    }

    // Direct Open Phone Tracker UI Request ("Jarvis, rastrea un número de teléfono" without digits yet)
    if (detectedPhoneIntent.kind === "open_tracker_ui") {
      if (typeof overrideText !== "string") {
        setInput("");
      }
      setPhoneTrackerInitialTab("lookup");
      setActivePhoneTrackerReport(null);
      setIsPhoneTrackerModalOpen(true);

      const replyContent =
        "Enseguida, señor. He abierto el **Localizador de Números en Tiempo Real**. Ingrese el número telefónico para visualizar directamente su ubicación en el mapa, municipio, código postal y coordenadas GPS.";

      const userMsg: ChatMessage = {
        id: `msg-${Date.now()}-user`,
        role: "user",
        content: textToSend,
        createdAt: Date.now(),
      };
      const modelMsg: ChatMessage = {
        id: `msg-${Date.now() + 1}-model`,
        role: "model",
        content: replyContent,
        createdAt: Date.now() + 1,
      };

      if (!activeConversationId) {
        const newId = `conv-${Date.now()}`;
        const newConv: Conversation = {
          id: newId,
          title: textToSend.slice(0, 54),
          personaId: activePersona.id,
          messages: [userMsg, modelMsg],
          updatedAt: Date.now(),
        };
        setConversations((prev) => [newConv, ...prev]);
        setActiveConversationId(newId);
      } else {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === activeConversationId
              ? {
                  ...c,
                  updatedAt: Date.now(),
                  messages: [...c.messages, userMsg, modelMsg],
                }
              : c
          )
        );
      }

      if (autoSpeak || options?.forceSpeak) {
        void synthesizeAndPlayAudio(
          modelMsg.id,
          replyContent.replace(/\*\*/g, ""),
          activePersona
        );
      }
      return;
    }

    // Direct Virtual Memory Command ("Recuerda que...", "Qué sabes de mí", "Olvida...") — works identically online & offline
    if (currentAttachments.length === 0) {
      const directMemRes = handleDirectVirtualMemoryCommand(
        textToSend,
        virtualMemoriesRef.current,
        activeConversationId || undefined
      );
      if (directMemRes.handled && directMemRes.replyContent) {
        if (typeof overrideText !== "string") {
          setInput("");
        }
        if (directMemRes.updatedMemories) {
          virtualMemoriesRef.current = directMemRes.updatedMemories;
          setVirtualMemories(directMemRes.updatedMemories);
        }
        if (directMemRes.openMemoryModal) {
          setIsMemoryModalOpen(true);
        }
        const userMsg: ChatMessage = {
          id: `msg-${Date.now()}-user`,
          role: "user",
          content: textToSend,
          createdAt: Date.now(),
        };
        const modelMsg: ChatMessage = {
          id: `msg-${Date.now() + 1}-model`,
          role: "model",
          content: directMemRes.replyContent,
          createdAt: Date.now() + 1,
        };
        appendConversationTurn(userMsg, modelMsg);
        if (autoSpeak || options?.forceSpeak) {
          void synthesizeAndPlayAudio(
            modelMsg.id,
            directMemRes.spokenContent ||
              directMemRes.replyContent.replace(/\*\*/g, ""),
            activePersona
          );
        }
        return;
      }
    }

    // Installed Application Diagnostic & Auto-Open Request
    // ("Haz un diagnóstico de qué aplicación tengo instalada y ábrela", "Revisa si tengo Instagram y ábrela")
    const diagIntent =
      currentAttachments.length === 0
        ? parseAppDiagnosticIntent(textToSend)
        : { isDiagnosticRequest: false, wantsAutoOpen: false };

    if (diagIntent.isDiagnosticRequest) {
      if (typeof overrideText !== "string") {
        setInput("");
      }

      if (diagIntent.targetAppQuery) {
        const targetMatch = matchAppNameWithFuzzySuggestions(
          diagIntent.targetAppQuery,
          installedAppsRef.current,
          uninstalledAppIdsRef.current
        );
        if (
          targetMatch.kind === "fuzzy" &&
          targetMatch.candidates.length > 0
        ) {
          const best = targetMatch.candidates[0];
          const promptObj: AppSuggestionPrompt = {
            id: `sugg-${Date.now()}`,
            spokenQuery: diagIntent.targetAppQuery,
            originalActionType: "open",
            originalText: textToSend,
            candidates: targetMatch.candidates,
          };
          const replyContent = `¿Esta es la aplicación que quiso decir, señor? Mencionó **«${diagIntent.targetAppQuery}»**; creo que se refiere a **${best.appName}**. Confirme con **«sí»** o toque el botón para verificarla y abrirla.`;
          const userMsg: ChatMessage = {
            id: `msg-${Date.now()}-user`,
            role: "user",
            content: textToSend,
            createdAt: Date.now(),
          };
          const modelMsg: ChatMessage = {
            id: `msg-${Date.now() + 1}-model`,
            role: "model",
            content: replyContent,
            createdAt: Date.now() + 1,
            appSuggestion: promptObj,
          };
          const convId = appendConversationTurn(userMsg, modelMsg);
          pendingAppSuggestionRef.current = {
            conversationId: convId,
            messageId: modelMsg.id,
            prompt: promptObj,
          };
          if (autoSpeak || options?.forceSpeak) {
            void synthesizeAndPlayAudio(
              modelMsg.id,
              `¿Esta es la aplicación que quiso decir, señor? Creo que se refiere a ${best.appName}.`,
              activePersona,
              () => {
                if (options?.forceSpeak || wakeIsListeningRef.current) {
                  wakeFollowUpRef.current?.(14_000);
                }
              }
            );
          }
          return;
        }
      }

      const diagReport: AppDiagnosticReport =
        await runInstalledAppsDiagnostic(
          installedAppsRef.current,
          uninstalledAppIdsRef.current,
          {
            targetAppQuery: diagIntent.targetAppQuery,
            wantsAutoOpen: diagIntent.wantsAutoOpen,
          }
        );

      let openedAction: ExecutedAppAction | undefined;
      if (
        diagIntent.wantsAutoOpen &&
        diagReport.autoOpenTargetAppId &&
        autoExecuteAppsRef.current
      ) {
        openedAction = await processExecutedActionLifecycle({
          appId: diagReport.autoOpenTargetAppId,
          appName: diagReport.autoOpenTargetAppName,
          actionType: "open",
        });
      }

      const replyContent = openedAction
        ? `Diagnóstico completado, señor. Confirmé **${openedAction.appName}** (${diagReport.verifiedCount} verificada(s), ${diagReport.readyCount} lista(s) en el dispositivo) y ya la estoy abriendo.`
        : diagIntent.wantsAutoOpen
          ? `Diagnóstico completado en su dispositivo, señor: detecté **${diagReport.readyCount} aplicación(es) lista(s)** para abrir y **${diagReport.verifiedCount} verificada(s)** en esta sesión. Como el navegador no puede inspeccionar apps privadas del sistema hasta el primer lanzamiento, pulse **«Probar y abrir»** en la aplicación que desee para abrirla al instante y dejarla verificada automáticamente para la próxima vez.`
          : `Diagnóstico de aplicaciones completado, señor: **${diagReport.verifiedCount} verificada(s)** en el dispositivo, **${diagReport.readyCount} lista(s)** para abrir y **${diagReport.notFoundCount} no detectada(s)**. Puede probar o abrir cualquiera directamente desde la lista.`;

      const userMsg: ChatMessage = {
        id: `msg-${Date.now()}-user`,
        role: "user",
        content: textToSend,
        createdAt: Date.now(),
      };
      const modelMsg: ChatMessage = {
        id: `msg-${Date.now() + 1}-model`,
        role: "model",
        content: replyContent,
        createdAt: Date.now() + 1,
        appDiagnostic: diagReport,
        ...(openedAction ? { actions: [openedAction] } : {}),
      };
      appendConversationTurn(userMsg, modelMsg);

      if (autoSpeak || options?.forceSpeak) {
        void synthesizeAndPlayAudio(
          modelMsg.id,
          replyContent.replace(/\*\*/g, ""),
          activePersona
        );
      }
      return;
    }

    // Synchronous App Fuzzy-Check & t = 0ms Exact Native Installed App Launch!
    // If the user misspells or mispronounces an app name ("abre watsap", "entra a yutub",
    // "pon espotifi"), NEVER fire a broken URI — ask "¿Esta es la aplicación que quiso decir, señor?"
    let synchronouslyLaunchedAppId: string | null = null;
    if (currentAttachments.length === 0) {
      const directQuery = extractDirectAppQueryIntent(textToSend);
      if (directQuery) {
        const fuzzyResult = matchAppNameWithFuzzySuggestions(
          directQuery.appQuery,
          installedAppsRef.current,
          uninstalledAppIdsRef.current
        );
        if (
          fuzzyResult.kind === "fuzzy" &&
          fuzzyResult.candidates.length > 0
        ) {
          if (typeof overrideText !== "string") {
            setInput("");
          }
          const best = fuzzyResult.candidates[0];
          const promptObj: AppSuggestionPrompt = {
            id: `sugg-${Date.now()}`,
            spokenQuery: directQuery.appQuery,
            originalActionType: directQuery.actionType,
            originalText: textToSend,
            candidates: fuzzyResult.candidates,
          };
          const verbInf =
            directQuery.actionType === "install_app"
              ? "instalarla"
              : directQuery.actionType === "uninstall_app"
                ? "desinstalarla"
                : "abrirla";
          const replyContent = `¿Esta es la aplicación que quiso decir, señor? Mencionó **«${directQuery.appQuery}»**; creo que se refiere a **${best.appName}**. Responda **«sí»** o toque el botón para ${verbInf}.`;

          const userMsg: ChatMessage = {
            id: `msg-${Date.now()}-user`,
            role: "user",
            content: textToSend,
            createdAt: Date.now(),
          };
          const modelMsg: ChatMessage = {
            id: `msg-${Date.now() + 1}-model`,
            role: "model",
            content: replyContent,
            createdAt: Date.now() + 1,
            appSuggestion: promptObj,
          };
          const convId = appendConversationTurn(userMsg, modelMsg);
          pendingAppSuggestionRef.current = {
            conversationId: convId,
            messageId: modelMsg.id,
            prompt: promptObj,
          };

          if (autoSpeak || options?.forceSpeak) {
            void synthesizeAndPlayAudio(
              modelMsg.id,
              `¿Esta es la aplicación que quiso decir, señor? Creo que quiso decir ${best.appName}.`,
              activePersona,
              () => {
                if (options?.forceSpeak || wakeIsListeningRef.current) {
                  wakeFollowUpRef.current?.(14_000);
                }
              }
            );
          }
          return;
        }
      }

      if (autoExecuteAppsRef.current) {
        const knownInstalledIds = new Set(
          installedAppsRef.current.map((a) => a.id)
        );
        const instantLocalInput = resolveInstantLocalCommand(
          textToSend,
          quickContactsRef.current,
          knownInstalledIds
        );
        if (instantLocalInput) {
          const savedRecord = installedAppsRef.current.find(
            (a) =>
              a.id ===
              normalizeAppIdentifier(
                instantLocalInput.appId,
                instantLocalInput.appName || instantLocalInput.query
              )
          );
          const instantBuilt = buildExecutedAppAction(
            {
              ...instantLocalInput,
              androidPackage:
                instantLocalInput.androidPackage || savedRecord?.androidPackage,
              customSchemeUri:
                instantLocalInput.customSchemeUri ||
                savedRecord?.customSchemeUri,
            },
            quickContactsRef.current
          );
          const isBlocked =
            instantBuilt.actionType !== "install_app" &&
            instantBuilt.actionType !== "uninstall_app" &&
            uninstalledAppIdsRef.current.includes(instantBuilt.appId);

          if (!isBlocked && instantBuilt.nativeLaunchUri) {
            lastAttemptedLaunchRef.current = {
              appId: instantBuilt.appId,
              appName: instantBuilt.appName,
              at: Date.now(),
            };
            const { attempted, hadUserActivation } = launchNativeOsUri(
              instantBuilt.nativeLaunchUri
            );
            if (attempted && hadUserActivation) {
              synchronouslyLaunchedAppId = instantBuilt.appId;
            }
          }
        }
      }
    }

    const userMessage: ChatMessage = {
      id: `msg-${Date.now()}-user`,
      role: "user",
      content: textToSend,
      createdAt: Date.now(),
      attachments:
        currentAttachments.length > 0 ? currentAttachments : undefined,
    };

    playHudWakeChime("command");

    if (typeof overrideText !== "string") {
      setInput("");
      setAttachments([]);
    }

    let targetConvId = activeConversationId;
    let updatedHistory: ChatMessage[] = [];

    if (!targetConvId) {
      targetConvId = `conv-${Date.now()}`;
      const derivedTitle =
        (textToSend || "Análisis de imagen").slice(0, 54) +
        ((textToSend || "").length > 54 ? "..." : "");

      const newConv: Conversation = {
        id: targetConvId,
        title: derivedTitle,
        personaId: activePersona.id,
        messages: [userMessage],
        updatedAt: Date.now(),
      };

      updatedHistory = [userMessage];
      setConversations((prev) => [newConv, ...prev]);
      setActiveConversationId(targetConvId);
    } else {
      const existing = conversations.find((c) => c.id === targetConvId);
      updatedHistory = [...(existing?.messages || []), userMessage];
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId
            ? { ...c, updatedAt: Date.now(), messages: updatedHistory }
            : c
        )
      );
    }

    await streamAIResponse(
      targetConvId,
      updatedHistory,
      activePersona,
      useWebSearch,
      reasoningDepth,
      Boolean(options?.forceSpeak),
      synchronouslyLaunchedAppId
    );
  };

  const handleRegenerateLast = async () => {
    if (!activeConversation || isStreaming) return;
    const msgs = activeConversation.messages;
    if (msgs.length === 0) return;

    const withoutLastModel =
      msgs[msgs.length - 1].role === "model" ? msgs.slice(0, -1) : msgs;
    if (withoutLastModel.length === 0) return;

    void unlockAudioEngine();
    await streamAIResponse(
      activeConversation.id,
      withoutLastModel,
      activePersona,
      useWebSearch,
      reasoningDepth
    );
  };

  const handleStopStreaming = () => {
    abortControllerRef.current?.abort();
    stopAllSpeech();
    setIsStreaming(false);
  };

  const playWakeGreetingReply = async (calledFromOutside = false) => {
    const greetingText = calledFromOutside
      ? "Sí, señor. Estoy en línea y activo."
      : "Sí, señor. Lo escucho.";
    const greetingKey = `v17|${calledFromOutside ? "outside" : "inside"}|${activePersona.voiceName}|${activePersona.voiceStyle || ""}`;
    stopAllSpeech();
    const sessionId = speechSessionIdRef.current;

    try {
      let wavBase64 =
        cachedWakeGreetingsRef.current.get(greetingKey) ||
        getCachedOfflineTtsPhrase(greetingText, activePersona.voiceName) ||
        "";

      if (
        !wavBase64 &&
        (typeof navigator === "undefined" || navigator.onLine)
      ) {
        const res = await fetch("/api/ai/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: greetingText,
            voiceName: activePersona.voiceName,
            voiceStyle: activePersona.voiceStyle,
          }),
        });
        const data = await res.json();
        if (res.ok && data.audioBase64) {
          wavBase64 = data.audioBase64 as string;
          cachedWakeGreetingsRef.current.set(greetingKey, wavBase64);
          saveCachedOfflineTtsPhrase(
            greetingText,
            activePersona.voiceName,
            wavBase64
          );
        }
      }

      if (speechSessionIdRef.current !== sessionId) return;

      if (!wavBase64) {
        setPlayingMessageId("wake-greeting");
        await new Promise<void>((resolve) => {
          const offlineHandle = speakOfflineJarvisVoice(greetingText, {
            rate: activePersona.voiceRate,
            pitchSemitones: activePersona.voicePitch,
            onEnded: () => {
              if (speechSessionIdRef.current === sessionId) {
                setPlayingMessageId(null);
                activeAudioRef.current = null;
              }
              resolve();
            },
          });
          activeAudioRef.current = offlineHandle;
        });
        return;
      }

      setPlayingMessageId("wake-greeting");
      await new Promise<void>((resolve) => {
        playSynthesizedSpeech(wavBase64, {
          hudResonance: Boolean(activePersona.hudResonance),
          rate: activePersona.voiceRate,
          pitchSemitones: activePersona.voicePitch,
          onEnded: () => {
            if (speechSessionIdRef.current === sessionId) {
              setPlayingMessageId(null);
              activeAudioRef.current = null;
            }
            resolve();
          },
        })
          .then((handle) => {
            if (speechSessionIdRef.current !== sessionId) {
              handle.stop();
              resolve();
              return;
            }
            activeAudioRef.current = handle;
          })
          .catch(() => resolve());
      });
    } catch {
      if (speechSessionIdRef.current === sessionId) {
        setPlayingMessageId("wake-greeting");
        await new Promise<void>((resolve) => {
          const offlineHandle = speakOfflineJarvisVoice(greetingText, {
            rate: activePersona.voiceRate,
            pitchSemitones: activePersona.voicePitch,
            onEnded: () => {
              if (speechSessionIdRef.current === sessionId) {
                setPlayingMessageId(null);
                activeAudioRef.current = null;
              }
              resolve();
            },
          });
          activeAudioRef.current = offlineHandle;
        });
      }
    }
  };

  const wakeListener = useBackgroundWakeWord({
    assistantName: activePersona.name,
    isBusySpeakingOrStreaming:
      isStreaming || Boolean(playingMessageId) || Boolean(loadingAudioMessageId),
    onWakeGreeting: (calledFromOutside) => {
      if (!autoSpeak) {
        setAutoSpeak(true);
      }
      return playWakeGreetingReply(calledFromOutside);
    },
    onWakeCommand: (commandText) => {
      if (!autoSpeak) {
        setAutoSpeak(true);
      }
      void handleSendMessage(commandText, { forceSpeak: true });
    },
    onActivateFromOutside: () => {
      if (!autoSpeak) {
        setAutoSpeak(true);
      }
    },
    onInterrupt: handleStopStreaming,
  });
  wakeIsListeningRef.current = wakeListener.isWakeListening;
  wakeFollowUpRef.current = wakeListener.armFollowUpWindow;
  wakeArmImmediateRef.current = wakeListener.armImmediateVoiceCapture;

  // Execute ?wake=1 (external OS call -> activate JARVIS + speak greeting + arm mic, zero notifications),
  // ?voice=1 (immediate mic activation), or ?cmd=... (spoken command from OS shortcut)
  useEffect(() => {
    if (pendingUrlWakeTrigger) {
      setPendingUrlWakeTrigger(false);
      if (!autoSpeak) setAutoSpeak(true);
      void wakeListener.armImmediateVoiceCapture(30_000).then(() => {
        void playWakeGreetingReply(true);
      });
    }
  }, [pendingUrlWakeTrigger, wakeListener]);

  useEffect(() => {
    if (pendingUrlVoiceTrigger) {
      setPendingUrlVoiceTrigger(false);
      void wakeListener.armImmediateVoiceCapture(25_000);
    }
  }, [pendingUrlVoiceTrigger, wakeListener]);

  useEffect(() => {
    if (pendingUrlCommand) {
      const cmd = pendingUrlCommand;
      setPendingUrlCommand(null);
      if (!autoSpeak) setAutoSpeak(true);
      void wakeListener.armImmediateVoiceCapture(25_000);
      void handleSendMessage(cmd, { forceSpeak: true });
    }
  }, [pendingUrlCommand]);

  // Pre-warm instant Marvel wake greeting audio (both inside & outside variants) in memory + localStorage for offline use
  useEffect(() => {
    const insideText = "Sí, señor. Lo escucho.";
    const outsideText = "Sí, señor. Estoy en línea y activo.";
    const insideKey = `v17|inside|${activePersona.voiceName}|${activePersona.voiceStyle || ""}`;
    const outsideKey = `v17|outside|${activePersona.voiceName}|${activePersona.voiceStyle || ""}`;
    let cancelled = false;

    const storedInside = getCachedOfflineTtsPhrase(
      insideText,
      activePersona.voiceName
    );
    if (storedInside) {
      cachedWakeGreetingsRef.current.set(insideKey, storedInside);
    } else if (
      !cachedWakeGreetingsRef.current.has(insideKey) &&
      (typeof navigator === "undefined" || navigator.onLine)
    ) {
      void fetch("/api/ai/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: insideText,
          voiceName: activePersona.voiceName,
          voiceStyle: activePersona.voiceStyle,
        }),
      })
        .then((r) => r.json())
        .then((data) => {
          if (!cancelled && data?.audioBase64) {
            const wav = data.audioBase64 as string;
            cachedWakeGreetingsRef.current.set(insideKey, wav);
            saveCachedOfflineTtsPhrase(insideText, activePersona.voiceName, wav);
          }
        })
        .catch(() => {});
    }

    const storedOutside = getCachedOfflineTtsPhrase(
      outsideText,
      activePersona.voiceName
    );
    if (storedOutside) {
      cachedWakeGreetingsRef.current.set(outsideKey, storedOutside);
    } else if (
      wakeListener.isWakeListening &&
      !cachedWakeGreetingsRef.current.has(outsideKey) &&
      (typeof navigator === "undefined" || navigator.onLine)
    ) {
      void fetch("/api/ai/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: outsideText,
          voiceName: activePersona.voiceName,
          voiceStyle: activePersona.voiceStyle,
        }),
      })
        .then((r) => r.json())
        .then((data) => {
          if (!cancelled && data?.audioBase64) {
            const wav = data.audioBase64 as string;
            cachedWakeGreetingsRef.current.set(outsideKey, wav);
            saveCachedOfflineTtsPhrase(outsideText, activePersona.voiceName, wav);
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [
    wakeListener.isWakeListening,
    activePersona.voiceName,
    activePersona.voiceStyle,
  ]);

  const handleCopyMessage = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedMessageId(msg.id);
      setTimeout(() => setCopiedMessageId(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const synthesizeAndPlayAudio = async (
    messageId: string,
    text: string,
    persona: AIPersona,
    onAllEndedCallback?: () => void
  ) => {
    void unlockAudioEngine();
    stopAllSpeech();
    const sessionId = speechSessionIdRef.current;

    const segments = splitFullTextIntoSpeechSegments(text);
    if (segments.length === 0) {
      onAllEndedCallback?.();
      return;
    }

    const gaplessSession = createGaplessSpeechSession({
      hudResonance: Boolean(persona.hudResonance),
      rate: persona.voiceRate,
      pitchSemitones: persona.voicePitch,
      onFirstAudioStart: () => {
        if (speechSessionIdRef.current !== sessionId) return;
        setLoadingAudioMessageId((curr) =>
          curr === messageId ? null : curr
        );
        setPlayingMessageId(messageId);
      },
      onAllEnded: () => {
        if (speechSessionIdRef.current !== sessionId) return;
        setPlayingMessageId(null);
        activeAudioRef.current = null;
        setLoadingAudioMessageId((curr) =>
          curr === messageId ? null : curr
        );
        onAllEndedCallback?.();
      },
    });

    activeAudioRef.current = gaplessSession;
    setLoadingAudioMessageId(messageId);

    const speakWithOfflineFallback = () => {
      if (speechSessionIdRef.current !== sessionId) return;
      gaplessSession.stop();
      setLoadingAudioMessageId((curr) => (curr === messageId ? null : curr));
      const offlineHandle = speakOfflineJarvisVoice(text, {
        rate: persona.voiceRate,
        pitchSemitones: persona.voicePitch,
        onStart: () => {
          if (speechSessionIdRef.current !== sessionId) return;
          setPlayingMessageId(messageId);
        },
        onEnded: () => {
          if (speechSessionIdRef.current !== sessionId) return;
          setPlayingMessageId(null);
          activeAudioRef.current = null;
          onAllEndedCallback?.();
        },
      });
      activeAudioRef.current = offlineHandle;
    };

    const cachedSingle = getCachedOfflineTtsPhrase(text, persona.voiceName);
    if (cachedSingle) {
      await gaplessSession.enqueueSegment(cachedSingle, false);
      if (speechSessionIdRef.current === sessionId) {
        setLoadingAudioMessageId((curr) =>
          curr === messageId ? null : curr
        );
        gaplessSession.markStreamComplete();
      }
      return;
    }

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      speakWithOfflineFallback();
      return;
    }

    const slotPromises: Array<Promise<string | null> | undefined> = [];
    let startedFetchCount = 0;
    let inFlightFetches = 0;
    const MAX_CONCURRENT_TTS = 4;

    const fetchWithRetry = async (chunkText: string): Promise<string | null> => {
      const cachedChunk = getCachedOfflineTtsPhrase(
        chunkText,
        persona.voiceName
      );
      if (cachedChunk) return cachedChunk;

      for (let attempt = 0; attempt < 4; attempt++) {
        if (speechSessionIdRef.current !== sessionId) return null;
        if (typeof navigator !== "undefined" && !navigator.onLine) return null;
        try {
          const res = await fetch("/api/ai/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              text: chunkText,
              voiceName: persona.voiceName,
              voiceStyle: persona.voiceStyle,
            }),
          });
          const data = await res.json();
          if (res.ok && data?.audioBase64) {
            return data.audioBase64 as string;
          }
        } catch {
          // Retry below
        }
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
        }
      }
      return null;
    };

    const kickPrefetch = () => {
      while (
        startedFetchCount < segments.length &&
        inFlightFetches < MAX_CONCURRENT_TTS &&
        speechSessionIdRef.current === sessionId
      ) {
        const idx = startedFetchCount;
        startedFetchCount += 1;
        inFlightFetches += 1;
        slotPromises[idx] = fetchWithRetry(segments[idx]).finally(() => {
          inFlightFetches = Math.max(0, inFlightFetches - 1);
          kickPrefetch();
        });
      }
    };

    let playedAnySegment = false;
    try {
      kickPrefetch();
      for (let i = 0; i < segments.length; i++) {
        if (speechSessionIdRef.current !== sessionId) return;
        kickPrefetch();
        const wavBase64 = await slotPromises[i];
        if (speechSessionIdRef.current !== sessionId) return;
        if (wavBase64) {
          playedAnySegment = true;
          await gaplessSession.enqueueSegment(wavBase64, i < segments.length - 1);
        }
      }
      if (speechSessionIdRef.current === sessionId) {
        if (!playedAnySegment) {
          speakWithOfflineFallback();
          return;
        }
        setLoadingAudioMessageId((curr) =>
          curr === messageId ? null : curr
        );
        gaplessSession.markStreamComplete();
      }
    } catch {
      if (speechSessionIdRef.current === sessionId) {
        if (!playedAnySegment) {
          speakWithOfflineFallback();
          return;
        }
        setPlayingMessageId(null);
        setLoadingAudioMessageId(null);
      }
    }
  };
  synthesizeAndPlayAudioRef.current = synthesizeAndPlayAudio;

  const handlePlayMessageAudio = async (msg: ChatMessage) => {
    if (playingMessageId === msg.id) {
      stopAllSpeech();
      return;
    }

    await synthesizeAndPlayAudio(msg.id, msg.content, activePersona);
  };

  const handleDownloadMessageAudio = async (msg: ChatMessage) => {
    if (downloadingAudioMessageId === msg.id) return;
    setDownloadingAudioMessageId(msg.id);
    try {
      const res = await fetch("/api/ai/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: msg.content,
          voiceName: activePersona.voiceName,
          voiceStyle: activePersona.voiceStyle,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || "Error al generar archivo de voz.");
      }
      await downloadSynthesizedSpeechWav(
        data.audioBase64,
        `jarvis-voz-${msg.id.slice(-6)}.wav`,
        {
          hudResonance: Boolean(activePersona.hudResonance),
          rate: activePersona.voiceRate,
          pitchSemitones: activePersona.voicePitch,
        }
      );
    } catch {
      // Handled quietly
    } finally {
      setDownloadingAudioMessageId(null);
    }
  };

  const handlePlayWelcomeSample = async () => {
    const sampleId = "welcome-voice-sample";
    if (playingMessageId === sampleId) {
      activeAudioRef.current?.stop();
      activeAudioRef.current = null;
      setPlayingMessageId(null);
      return;
    }

    await synthesizeAndPlayAudio(
      sampleId,
      "Buenas tardes, señor. Soy Jarvis. Todos los sistemas de la interfaz están en línea, calibrados y a su entera disposición.",
      activePersona
    );
  };

  const handleExportMarkdown = () => {
    if (!activeConversation || activeConversation.messages.length === 0) return;
    const lines = [
      `# ${activeConversation.title}`,
      `Asistente: ${activePersona.name}`,
      "",
      ...activeConversation.messages.map((m) => {
        const speaker = m.role === "user" ? "Usuario" : activePersona.name;
        return `### ${speaker} (${formatMessageTime(m.createdAt)})\n\n${m.content}\n`;
      }),
    ];
    const blob = new Blob([lines.join("\n")], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${activeConversation.title
      .toLowerCase()
      .replace(/[^a-z0-9áéíóúñ]+/gi, "-")
      .slice(0, 40)}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex h-screen w-full overflow-hidden bg-zinc-50 text-zinc-900">
      {/* Left Navigation Sidebar */}
      <Sidebar
        personas={personas}
        activePersonaId={activePersona.id}
        conversations={conversations}
        activeConversationId={activeConversationId}
        isOpenMobile={isSidebarOpenMobile}
        onCloseMobile={() => setIsSidebarOpenMobile(false)}
        onSelectPersona={handleSelectPersona}
        onNewConversation={handleNewConversation}
        onSelectConversation={handleSelectConversation}
        onDeleteConversation={handleDeleteConversation}
        onOpenCreatePersona={() => {
          setEditingPersona(null);
          setModalMode("create");
        }}
        onOpenEditPersona={(p) => {
          setEditingPersona(p);
          setModalMode("edit");
        }}
        onOpenAppsModal={() => setIsAppsModalOpen(true)}
        onOpenMemoryModal={() => setIsMemoryModalOpen(true)}
        virtualMemoriesCount={virtualMemories.length}
        onOpenPhoneTrackerModal={() => {
          setActivePhoneTrackerReport(null);
          setIsPhoneTrackerModalOpen(true);
        }}
        onOpenHandsFreeModal={() => setIsHandsFreeModalOpen(true)}
        onOpenInstallModal={() => setIsInstallModalOpen(true)}
        isInstalled={pwa.isInstalled}
      />

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col bg-white">
        {/* Top Bar: Breadcrumb on Left, Primary Actions on Right */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-zinc-200 bg-white px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setIsSidebarOpenMobile(true)}
              aria-label="Abrir navegación"
              className="rounded-lg p-1.5 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 lg:hidden cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>

            <nav
              aria-label="Ruta de contexto"
              className="flex min-w-0 items-center gap-2 text-xs text-zinc-500"
            >
              <span className="hidden sm:inline whitespace-nowrap shrink-0">
                Asistentes
              </span>
              <span
                aria-hidden="true"
                className="hidden sm:inline text-zinc-300"
              >
                /
              </span>
              <span className="font-semibold text-zinc-900 whitespace-nowrap shrink-0">
                {activePersona.name}
              </span>
              <span aria-hidden="true" className="text-zinc-300">
                /
              </span>
              <span className="truncate text-zinc-600 max-w-[150px] sm:max-w-[280px]">
                {activeConversation ? activeConversation.title : "Nueva sesión"}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Live Green Indicator Light ("lucecita verde") when microphone is active — zero notification banner */}
            <button
              type="button"
              onClick={() => setIsHandsFreeModalOpen(true)}
              aria-label={
                wakeListener.isWakeListening
                  ? "Micrófono encendido (configurar voz)"
                  : "Configurar micrófono «JARVIS»"
              }
              title={
                wakeListener.isWakeListening
                  ? "Micrófono activo («JARVIS»)"
                  : "Micrófono apagado — toca para configurar"
              }
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white transition-colors hover:bg-zinc-100 shrink-0 cursor-pointer"
            >
              <span
                className={`h-2.5 w-2.5 rounded-full transition-all duration-150 ${
                  !wakeListener.isWakeListening ||
                  wakeListener.wakeStatus === "off" ||
                  wakeListener.wakeStatus === "error"
                    ? "bg-zinc-300"
                    : wakeListener.wakeStatus === "needs_gesture"
                      ? "bg-emerald-500/45 ring-2 ring-emerald-500/20"
                      : wakeListener.micLevel > 8 ||
                          wakeListener.wakeStatus === "armed" ||
                          wakeListener.wakeStatus === "capturing"
                        ? "scale-110 bg-emerald-400 ring-4 ring-emerald-500/30"
                        : "bg-emerald-500 ring-3 ring-emerald-500/20"
                }`}
              />
            </button>

            <button
              type="button"
              onClick={() => setIsMemoryModalOpen(true)}
              title="Memoria Virtual persistente de J.A.R.V.I.S."
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Brain className="h-3.5 w-3.5 text-teal-700" />
              <span className="hidden md:inline">Memoria</span>
              {virtualMemories.length > 0 && (
                <span className="font-mono text-[11px] text-teal-700 tabular-nums">
                  {virtualMemories.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setPhoneTrackerInitialTab("lookup");
                setActivePhoneTrackerReport(null);
                setIsPhoneTrackerModalOpen(true);
              }}
              title="Centro de Rastreo Telefónico y Ubicación GPS Exacta"
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-700/35 bg-teal-50/80 px-2.5 py-1.5 text-xs font-semibold text-teal-950 transition-colors hover:bg-teal-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Radar className="h-3.5 w-3.5 text-teal-700" />
              <span>Rastreo GPS</span>
            </button>

            {!pwa.isInstalled && (
              <button
                type="button"
                onClick={async () => {
                  if (pwa.isInstallable) {
                    const accepted = await pwa.install();
                    if (!accepted) {
                      setIsInstallModalOpen(true);
                    }
                  } else {
                    setIsInstallModalOpen(true);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Instalar app</span>
              </button>
            )}

            {activeConversation && activeConversation.messages.length > 0 && (
              <button
                type="button"
                onClick={handleExportMarkdown}
                className="hidden md:inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-zinc-500" />
                <span>Exportar MD</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setEditingPersona(activePersona);
                setModalMode("edit");
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings2 className="h-3.5 w-3.5 text-zinc-500" />
              <span className="hidden sm:inline">Personalizar IA</span>
            </button>
          </div>
        </header>

        {/* Direct 1-Tap PWA / WebAPK Install Bar (hidden automatically once JARVIS is installed in standalone mode) */}
        {!pwa.isInstalled && !dismissedIframeBar && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-teal-700/25 bg-teal-50/90 px-4 py-2 text-xs text-teal-950 sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
              <Smartphone className="h-4 w-4 shrink-0 text-teal-700" />
              <span className="font-medium">
                {pwa.isInstallable
                  ? "JARVIS está listo para instalarse como aplicación independiente en tu dispositivo:"
                  : pwa.isInIframe
                    ? "Para instalar JARVIS como aplicación en tu teléfono o PC (y abrir tus apps sin restricciones), ábrelo directo:"
                    : "Instala JARVIS como aplicación en tu pantalla de inicio a pantalla completa:"}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {pwa.isInstallable ? (
                <button
                  type="button"
                  onClick={() => void pwa.install()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Instalar aplicación ahora</span>
                </button>
              ) : pwa.isInIframe ? (
                <>
                  <a
                    href={pwa.mobileShareInstallUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap cursor-pointer"
                  >
                    <span>Abrir e instalar como App</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </a>
                  <button
                    type="button"
                    onClick={() => setIsInstallModalOpen(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-teal-700/30 bg-white px-2.5 py-1.5 text-xs font-medium text-teal-900 transition-colors hover:bg-teal-100 whitespace-nowrap cursor-pointer"
                  >
                    <span>Pasos / Enlace</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsInstallModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Ver cómo instalar</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setDismissedIframeBar(true)}
                aria-label="Ocultar aviso"
                className="rounded p-1 text-teal-800 hover:bg-teal-100 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Main Chat Stage */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <main className="flex-1 overflow-y-auto">
          {!activeConversation || activeConversation.messages.length === 0 ? (
            /* Empty / Welcome State */
            <div className="mx-auto flex min-h-full max-w-3xl flex-col justify-center px-4 py-10 sm:px-6">
              <div className="mb-8">
                <div className="mb-4 flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-700 font-mono text-sm font-semibold text-white">
                    {activePersona.monogram}
                  </span>
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-zinc-500 tabular-nums">
                    <span>Voz {activePersona.voiceName}</span>
                    {typeof activePersona.voiceRate === "number" && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{activePersona.voiceRate.toFixed(2)}×</span>
                      </>
                    )}
                    {typeof activePersona.voicePitch === "number" && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatPitchLabel(activePersona.voicePitch)}</span>
                      </>
                    )}
                    {activePersona.hudResonance && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Acústica HUD activa</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>Razonamiento {reasoningLabel(reasoningDepth)}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {useWebSearch ? "Búsqueda web activa" : "Modo directo"}
                    </span>
                  </div>
                </div>

                <h1 className="font-display text-3xl font-bold tracking-tight text-zinc-950 sm:text-4xl [text-wrap:balance]">
                  {activePersona.name}
                </h1>
                <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-zinc-600">
                  {activePersona.tagline}. Envía una consulta compleja, adjunta
                  una imagen para inspección visual o escucha su saludo en tiempo
                  real.
                </p>

                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handlePlayWelcomeSample}
                    disabled={loadingAudioMessageId === "welcome-voice-sample"}
                    className="inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {loadingAudioMessageId === "welcome-voice-sample" ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Calibrando voz...</span>
                      </>
                    ) : playingMessageId === "welcome-voice-sample" ? (
                      <>
                        <Square className="h-3 w-3 fill-current" />
                        <span>Detener saludo</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3.5 w-3.5" />
                        <span>Escuchar voz de {activePersona.name}</span>
                      </>
                    )}
                  </button>

                  {(!wakeListener.isWakeListening ||
                    wakeListener.wakeStatus === "needs_gesture") && (
                    <button
                      type="button"
                      onClick={() =>
                        wakeListener.isWakeListening &&
                        wakeListener.wakeStatus === "needs_gesture"
                          ? void wakeListener.resumeAfterGesture()
                          : void wakeListener.toggleBackgroundListening()
                      }
                      className="inline-flex items-center gap-2 rounded-lg border border-teal-700/35 bg-teal-50/70 px-3.5 py-2 text-xs font-medium text-teal-900 transition-colors hover:bg-teal-100/70 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/60" />
                      <span>
                        {wakeListener.isWakeListening &&
                        wakeListener.wakeStatus === "needs_gesture"
                          ? "Toca una vez para activar «JARVIS»"
                          : "Activar micrófono («JARVIS»)"}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setIsHandsFreeModalOpen(true)}
                    className="inline-flex items-center gap-2 rounded-lg border border-teal-700/30 bg-teal-50/70 px-3.5 py-2 text-xs font-semibold text-teal-900 transition-colors hover:bg-teal-100/80 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Smartphone className="h-3.5 w-3.5 text-teal-700" />
                    <span>Usar «JARVIS» con la app cerrada</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPhoneTrackerInitialTab("lookup");
                      setActivePhoneTrackerReport(null);
                      setIsPhoneTrackerModalOpen(true);
                    }}
                    className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Radar className="h-3.5 w-3.5" />
                    <span>Rastrear número (Ubicación exacta)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPhoneTrackerInitialTab("self_gps");
                      setActivePhoneTrackerReport(null);
                      setIsPhoneTrackerModalOpen(true);
                    }}
                    className="inline-flex items-center gap-2 rounded-lg border border-teal-700/35 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-900 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <LocateFixed className="h-3.5 w-3.5 text-teal-700" />
                    <span>Mi ubicación exacta (GPS en vivo)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsAppsModalOpen(true)}
                    className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Grid className="h-3.5 w-3.5 text-teal-700" />
                    <span>Controlar aplicaciones (WhatsApp, YouTube, Gmail...)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsInstallModalOpen(true)}
                    className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5 text-teal-700" />
                    <span>Descargar / Instalar app</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setEditingPersona(null);
                      setModalMode("create");
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 underline decoration-teal-700/35 underline-offset-4 transition-colors hover:text-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Crear una nueva IA personalizada</span>
                  </button>
                </div>
              </div>

              {/* Starter Prompts Grid */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {activePersona.starterPrompts.map((promptText, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSendMessage(promptText)}
                    className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 text-left transition-colors hover:border-zinc-300 hover:bg-zinc-100/70 cursor-pointer"
                  >
                    <p className="text-sm leading-snug font-medium text-zinc-800 group-hover:text-zinc-950">
                      {promptText}
                    </p>
                    <div className="mt-3 flex items-center justify-between text-xs text-zinc-400 group-hover:text-teal-700">
                      <span>Probar consulta</span>
                      <ArrowUpRight className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            /* Populated Conversation Stream */
            <div className="mx-auto max-w-3xl space-y-8 px-4 py-8 sm:px-6">
              {activeConversation.messages.map((msg, index) => {
                const isLastModel =
                  msg.role === "model" &&
                  index === activeConversation.messages.length - 1;

                if (msg.role === "user") {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[88%] rounded-2xl border border-zinc-200/90 bg-zinc-100/90 px-4 py-3 text-zinc-900">
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="mb-2.5 flex flex-wrap gap-2">
                            {msg.attachments.map((att) => (
                              <img
                                key={att.id}
                                src={att.previewUrl}
                                alt={att.name}
                                referrerPolicy="no-referrer"
                                className="max-h-52 rounded-xl border border-zinc-200 object-contain bg-white"
                              />
                            ))}
                          </div>
                        )}
                        {msg.content && (
                          <p className="whitespace-pre-wrap text-[15px] leading-relaxed">
                            {msg.content}
                          </p>
                        )}
                        <div className="mt-1.5 text-right text-[11px] text-zinc-400 tabular-nums">
                          {formatMessageTime(msg.createdAt)}
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <article key={msg.id} className="space-y-2.5">
                    {/* Model Header Metadata (Unboxed Zero-Pill Discipline) */}
                    <div className="flex items-center gap-2 text-xs text-zinc-500 tabular-nums">
                      <span className="flex h-6 w-6 items-center justify-center rounded-md bg-teal-700 font-mono text-[10px] font-semibold text-white">
                        {activePersona.monogram}
                      </span>
                      <span className="font-semibold text-zinc-900">
                        {activePersona.name}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatMessageTime(msg.createdAt)}</span>
                      {msg.reasoningUsed && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            Razonamiento {reasoningLabel(msg.reasoningUsed)}
                          </span>
                        </>
                      )}
                    </div>

                    {/* Message Body, App Action Cards, or Streaming Skeleton */}
                    <div className="pl-8">
                      {msg.actions && msg.actions.length > 0 && (
                        <div>
                          {msg.actions.map((act) => (
                            <AppActionCard
                              key={act.id}
                              action={act}
                              onLaunchInstalledApp={
                                launchInstalledActionDirectly
                              }
                              onInstallApp={(appId, appName, openAfter) => {
                                if (openAfter) {
                                  handleInstallApp(
                                    appId,
                                    appName,
                                    act.rawInput?.url,
                                    false,
                                    act.androidPackage
                                  );
                                  const directAct = buildExecutedAppAction(
                                    {
                                      appId,
                                      appName,
                                      actionType: "open",
                                      androidPackage: act.androidPackage,
                                    },
                                    quickContactsRef.current
                                  );
                                  launchInstalledActionDirectly(directAct);
                                } else {
                                  handleInstallApp(
                                    appId,
                                    appName,
                                    act.rawInput?.url,
                                    true,
                                    act.androidPackage
                                  );
                                }
                              }}
                              onUninstallApp={(appId, appName) =>
                                handleUninstallApp(appId, appName, true)
                              }
                              onEditAndRun={handleRunDirectInputAction}
                            />
                          ))}
                        </div>
                      )}

                      {msg.phoneReport && (
                        <PhoneReportCard
                          report={msg.phoneReport}
                          compact
                          onOpenFullTracker={(rep) => {
                            setPhoneTrackerInitialTab("lookup");
                            setActivePhoneTrackerReport(rep);
                            setIsPhoneTrackerModalOpen(true);
                          }}
                          onSpeakReport={(spoken) =>
                            void synthesizeAndPlayAudio(
                              `phone-report-${msg.id}`,
                              spoken,
                              activePersona
                            )
                          }
                          onReportUpgradedWithExactGps={(upgraded) => {
                            setConversations((prev) =>
                              prev.map((c) =>
                                c.id === activeConversation.id
                                  ? {
                                      ...c,
                                      messages: c.messages.map((m) =>
                                        m.id === msg.id
                                          ? { ...m, phoneReport: upgraded }
                                          : m
                                      ),
                                    }
                                  : c
                              )
                            );
                          }}
                        />
                      )}

                      {msg.appSuggestion && (
                        <AppSuggestionCard
                          prompt={msg.appSuggestion}
                          onConfirmCandidate={(promptObj, candidate) => {
                            void confirmAndExecuteSuggestion(
                              promptObj,
                              candidate,
                              { forceSpeak: autoSpeak }
                            );
                          }}
                          onDismiss={(promptObj) =>
                            dismissSuggestionPrompt(promptObj, {
                              forceSpeak: autoSpeak,
                            })
                          }
                        />
                      )}

                      {msg.appDiagnostic && (
                        <AppDiagnosticCard
                          report={msg.appDiagnostic}
                          onVerifyAndOpenEntry={(entry: AppDiagnosticEntry, viaAnchor: boolean) => {
                            lastAttemptedLaunchRef.current = {
                              appId: entry.appId,
                              appName: entry.appName,
                              at: Date.now(),
                            };
                            const act = buildExecutedAppAction(
                              {
                                appId: entry.appId,
                                appName: entry.appName,
                                actionType: "open",
                                androidPackage: entry.androidPackage,
                              },
                              quickContactsRef.current
                            );
                            recordActionInHistory(act);
                            if (!viaAnchor) {
                              launchInstalledActionDirectly(act);
                            }
                          }}
                          onRerunDiagnostic={() => {
                            void handleSendMessage(
                              "Haz un diagnóstico de qué aplicaciones tengo instaladas",
                              { forceSpeak: autoSpeak }
                            );
                          }}
                          onOpenAppsHub={() => setIsAppsModalOpen(true)}
                        />
                      )}

                      {!msg.content &&
                      !msg.phoneReport &&
                      !msg.appSuggestion &&
                      !msg.appDiagnostic &&
                      (!msg.actions || msg.actions.length === 0) &&
                      isStreaming &&
                      isLastModel ? (
                        <div
                          className="space-y-2.5 py-2"
                          aria-label="Generando respuesta"
                        >
                          <div className="h-3.5 w-3/4 animate-pulse rounded bg-zinc-200/80" />
                          <div className="h-3.5 w-full animate-pulse rounded bg-zinc-200/70" />
                          <div className="h-3.5 w-2/3 animate-pulse rounded bg-zinc-200/60" />
                        </div>
                      ) : msg.isError ? (
                        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                          {msg.content}
                        </div>
                      ) : msg.content ? (
                        <MarkdownRenderer content={msg.content} />
                      ) : null}

                      {/* Grounding Web Sources (Informational titles, zero external links) */}
                      {msg.sources && msg.sources.length > 0 && (
                        <div className="mt-4 border-t border-zinc-100 pt-3">
                          <p className="mb-2 text-xs font-semibold text-zinc-500">
                            Fuentes verificadas ({msg.sources.length})
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {msg.sources.map((src, sIdx) => (
                              <span
                                key={sIdx}
                                className="inline-flex max-w-xs items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs text-zinc-700"
                              >
                                <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                                  {sIdx + 1}.
                                </span>
                                <span className="truncate">{src.title}</span>
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Subtle Virtual Memory Update Indicator */}
                      {msg.memoryUpdates && msg.memoryUpdates.length > 0 && (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setIsMemoryModalOpen(true)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-700/20 bg-teal-50/70 px-2.5 py-1 text-[11px] font-medium text-teal-900 transition-colors hover:bg-teal-100 cursor-pointer"
                          >
                            <Brain className="h-3 w-3 text-teal-700" />
                            <span>
                              Memoria Virtual actualizada ({msg.memoryUpdates.length})
                            </span>
                          </button>
                        </div>
                      )}

                      {/* Message Action Controls (also visible mid-stream when audio is actively playing) */}
                      {msg.content &&
                        (!isStreaming ||
                          !isLastModel ||
                          playingMessageId === msg.id ||
                          loadingAudioMessageId === msg.id) && (
                          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-zinc-500">
                            {(!isStreaming || !isLastModel) && (
                              <button
                                type="button"
                                onClick={() => handleCopyMessage(msg)}
                                className="inline-flex items-center gap-1.5 transition-colors hover:text-zinc-900 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                {copiedMessageId === msg.id ? (
                                  <>
                                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                                    <span className="text-emerald-700">Copiado</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5" />
                                    <span>Copiar</span>
                                  </>
                                )}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => handlePlayMessageAudio(msg)}
                              disabled={loadingAudioMessageId === msg.id}
                              className="inline-flex items-center gap-1.5 transition-colors hover:text-zinc-900 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              {loadingAudioMessageId === msg.id ? (
                                <>
                                  <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" />
                                  <span>Sintetizando...</span>
                                </>
                              ) : playingMessageId === msg.id ? (
                                <>
                                  <Square className="h-3 w-3 fill-teal-700 text-teal-700" />
                                  <span className="font-medium text-teal-700">
                                    Detener lectura
                                  </span>
                                </>
                              ) : (
                                <>
                                  <Volume2 className="h-3.5 w-3.5" />
                                  <span>Escuchar</span>
                                </>
                              )}
                            </button>

                            {(!isStreaming || !isLastModel) && (
                              <button
                                type="button"
                                onClick={() => handleDownloadMessageAudio(msg)}
                                disabled={downloadingAudioMessageId === msg.id}
                                className="inline-flex items-center gap-1.5 transition-colors hover:text-zinc-900 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                {downloadingAudioMessageId === msg.id ? (
                                  <>
                                    <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" />
                                    <span>Exportando...</span>
                                  </>
                                ) : (
                                  <>
                                    <Download className="h-3.5 w-3.5" />
                                    <span>Guardar audio</span>
                                  </>
                                )}
                              </button>
                            )}

                            {isLastModel && !isStreaming && (
                              <button
                                type="button"
                                onClick={handleRegenerateLast}
                                className="inline-flex items-center gap-1.5 transition-colors hover:text-zinc-900 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                <span>Regenerar</span>
                              </button>
                            )}
                          </div>
                        )}
                    </div>
                  </article>
                );
              })}

              <div ref={messagesEndRef} />
            </div>
          )}
          </main>

          {/* 1-Tap Native OS App Handoff Bar (shown on mobile when voice or 2nd-plane notification requires a screen touch) */}
          {pendingTouchAction &&
            pendingTouchAction.nativeLaunchUri &&
            !/^https?:\/\//i.test(pendingTouchAction.nativeLaunchUri) && (
              <div className="mx-auto w-full max-w-3xl px-4 pb-2 sm:px-6">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-700/30 bg-teal-50/90 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-teal-950 truncate">
                      {pendingTouchAction.appName} lista para entrar
                    </p>
                    <p className="text-[11px] text-teal-800 truncate">
                      Toca para entrar directamente a la aplicación instalada
                      (activa «2º Plano Total» en Aplicaciones para 0 toques).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href={pendingTouchAction.nativeLaunchUri}
                      target={
                        nativeAnchorTarget === "_blank" ? "_blank" : undefined
                      }
                      rel={
                        nativeAnchorTarget === "_blank"
                          ? "noopener noreferrer"
                          : undefined
                      }
                      onClick={() => {
                        setTimeout(() => setPendingTouchAction(null), 750);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                    >
                      <Smartphone className="h-3.5 w-3.5" />
                      <span>{pendingTouchAction.primaryLabel}</span>
                    </a>
                    {pendingTouchAction.secondaryNativeUri &&
                      !/^https?:\/\//i.test(
                        pendingTouchAction.secondaryNativeUri
                      ) && (
                        <a
                          href={pendingTouchAction.secondaryNativeUri}
                          target={
                            nativeAnchorTarget === "_blank"
                              ? "_blank"
                              : undefined
                          }
                          rel={
                            nativeAnchorTarget === "_blank"
                              ? "noopener noreferrer"
                              : undefined
                          }
                          onClick={() => {
                            setTimeout(() => setPendingTouchAction(null), 750);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-teal-700/30 bg-white px-3 py-2 text-xs font-medium text-teal-900 hover:bg-teal-100 cursor-pointer"
                        >
                          <span>
                            {pendingTouchAction.secondaryNativeLabel ||
                              "Esquema directo"}
                          </span>
                        </a>
                      )}
                    <button
                      type="button"
                      onClick={() => setPendingTouchAction(null)}
                      aria-label="Cerrar aviso"
                      className="rounded-lg p-1 text-teal-800 hover:bg-teal-100 cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            )}

          {/* Missing Device Package / Alternate Regional-OEM Package Notice */}
          {missingDeviceAppNotice && (
            <div className="mx-auto w-full max-w-3xl px-4 pb-2 sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5">
                <p className="text-xs font-medium text-amber-950">
                  Variante principal de «{missingDeviceAppNotice.appName}» no
                  detectada. Prueba variante de fabricante o instálala:
                </p>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {resolveAlternatePackageOptions(
                    missingDeviceAppNotice.appId
                  ).map((alt) => (
                    <a
                      key={alt.uri}
                      href={alt.uri}
                      target={
                        nativeAnchorTarget === "_blank" ? "_blank" : undefined
                      }
                      rel={
                        nativeAnchorTarget === "_blank"
                          ? "noopener noreferrer"
                          : undefined
                      }
                      onClick={() => {
                        setTimeout(
                          () => setMissingDeviceAppNotice(null),
                          750
                        );
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                    >
                      <Smartphone className="h-3.5 w-3.5" />
                      <span>{alt.label}</span>
                    </a>
                  ))}
                  {!/^https?:\/\//i.test(missingDeviceAppNotice.storeUri) && (
                    <a
                      href={missingDeviceAppNotice.storeUri}
                      target={
                        nativeAnchorTarget === "_blank" ? "_blank" : undefined
                      }
                      rel={
                        nativeAnchorTarget === "_blank"
                          ? "noopener noreferrer"
                          : undefined
                      }
                      onClick={() => {
                        setTimeout(
                          () => setMissingDeviceAppNotice(null),
                          750
                        );
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer"
                    >
                      <PackageCheck className="h-3.5 w-3.5" />
                      <span>Instalar en {missingDeviceAppNotice.storeName}</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setMissingDeviceAppNotice(null)}
                    aria-label="Cerrar aviso"
                    className="rounded-lg p-1 text-amber-900 hover:bg-amber-100 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Bottom Multimodal Composer */}
          <ChatComposer
            input={input}
            onChangeInput={setInput}
            attachments={attachments}
            onAddAttachments={(newFiles) =>
              setAttachments((prev) => [...prev, ...newFiles].slice(0, 4))
            }
            onRemoveAttachment={(id) =>
              setAttachments((prev) => prev.filter((a) => a.id !== id))
            }
            useWebSearch={useWebSearch}
            onToggleWebSearch={() => setUseWebSearch((prev) => !prev)}
            autoSpeak={autoSpeak}
            onToggleAutoSpeak={() => setAutoSpeak((prev) => !prev)}
            isWakeListening={wakeListener.isWakeListening}
            wakeStatus={wakeListener.wakeStatus}
            wakeLivePreview={wakeListener.wakeLivePreview}
            lastUnmatchedSpeech={wakeListener.lastUnmatchedSpeech}
            wakeError={wakeListener.wakeError}
            micLevel={wakeListener.micLevel}
            sensitivity={wakeListener.sensitivity}
            onChangeSensitivity={wakeListener.setSensitivity}
            listenMode={wakeListener.listenMode}
            onChangeListenMode={wakeListener.setListenMode}
            audioDevices={wakeListener.audioDevices}
            selectedDeviceId={wakeListener.selectedDeviceId}
            onSelectMicrophoneDevice={(id) =>
              void wakeListener.selectMicrophoneDevice(id)
            }
            onRefreshAudioDevices={() => void wakeListener.refreshAudioDevices()}
            isPipActive={wakeListener.isPipActive}
            canUsePip={wakeListener.canUsePip}
            onClearWakeError={wakeListener.clearWakeError}
            onClearUnmatchedSpeech={wakeListener.clearUnmatchedSpeech}
            onToggleWakeListening={() =>
              void wakeListener.toggleBackgroundListening()
            }
            onResumeAfterGesture={() => void wakeListener.resumeAfterGesture()}
            onTogglePip={() => void wakeListener.togglePipHud()}
            onOpenAppsModal={() => setIsAppsModalOpen(true)}
            onOpenPhoneTrackerModal={() => {
              setActivePhoneTrackerReport(null);
              setIsPhoneTrackerModalOpen(true);
            }}
            onOpenHandsFreeModal={() => setIsHandsFreeModalOpen(true)}
            reasoningDepth={reasoningDepth}
            onChangeReasoningDepth={setReasoningDepth}
            isStreaming={isStreaming}
            onSend={() => void handleSendMessage()}
            onSendVoiceCommand={(spokenText) => {
              if (!autoSpeak) {
                setAutoSpeak(true);
              }
              void handleSendMessage(spokenText, { forceSpeak: true });
            }}
            onStop={handleStopStreaming}
            personaName={activePersona.name}
          />
        </div>
      </div>

      {/* Offline Connectivity Banner */}
      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white shadow-lg">
          <WifiOff className="h-3.5 w-3.5 text-amber-400" />
          <span>
            Sin conexión — modo local activo (apps, voz, notas, temporizadores,
            GPS y cálculos).
          </span>
        </div>
      )}

      {/* Create / Customize AI Persona Modal */}
      {modalMode !== "closed" && (
        <PersonaModal
          initialPersona={modalMode === "edit" ? editingPersona : null}
          onSave={handleSavePersona}
          onDelete={handleDeletePersona}
          onClose={() => {
            setModalMode("closed");
            setEditingPersona(null);
          }}
        />
      )}

      {/* Connected Applications, Native Store Installer, 2nd-Plane Bridge, Command History & Contacts Modal */}
      {isAppsModalOpen && (
        <AppsHubModal
          autoExecuteApps={autoExecuteApps}
          onToggleAutoExecuteApps={handleToggleAutoExecuteApps}
          installedApps={installedApps}
          onInstallApp={(
            appId,
            appName,
            customUrl,
            androidPackage,
            customSchemeUri,
            triggerStore
          ) =>
            handleInstallApp(
              appId,
              appName,
              customUrl,
              Boolean(triggerStore),
              androidPackage,
              customSchemeUri
            )
          }
          onUninstallApp={(appId, appName) =>
            handleUninstallApp(appId, appName, true)
          }
          onOpenInstalledAppDirect={(app, viaAnchor) => {
            const directAct = buildExecutedAppAction(
              {
                appId: app.id,
                appName: app.name,
                actionType: "open",
                androidPackage: app.androidPackage,
                customSchemeUri: app.customSchemeUri,
              },
              quickContactsRef.current
            );
            recordActionInHistory(directAct);
            if (!viaAnchor) {
              launchInstalledActionDirectly(directAct);
            }
          }}
          commandHistory={commandHistory}
          onReExecuteAction={handleRunDirectInputAction}
          onClearCommandHistory={handleClearCommandHistory}
          contacts={quickContacts}
          onAddContact={handleAddQuickContact}
          onDeleteContact={handleDeleteQuickContact}
          onRunSampleCommand={(samplePrompt) => {
            void handleSendMessage(samplePrompt);
          }}
          onRunDiagnostic={() => {
            void handleSendMessage(
              "Haz un diagnóstico de qué aplicaciones tengo instaladas",
              { forceSpeak: autoSpeak }
            );
          }}
          onClose={() => setIsAppsModalOpen(false)}
        />
      )}

      {/* Direct In-App Download & PWA Install Modal */}
      {isInstallModalOpen && (
        <InstallModal
          activePersona={activePersona}
          isInstallable={pwa.isInstallable}
          isInstalled={pwa.isInstalled}
          isIOS={pwa.isIOS}
          isAndroid={pwa.isAndroid}
          isInIframe={pwa.isInIframe}
          topLevelInstallUrl={pwa.topLevelInstallUrl}
          mobileShareInstallUrl={pwa.mobileShareInstallUrl}
          onTriggerInstall={pwa.install}
          onClose={() => setIsInstallModalOpen(false)}
        />
      )}

      {/* Hands-Free «JARVIS» Without Entering App Modal */}
      {isHandsFreeModalOpen && (
        <HandsFreeModal
          assistantName={activePersona.name}
          isWakeListening={wakeListener.isWakeListening}
          wakeStatus={wakeListener.wakeStatus}
          micLevel={wakeListener.micLevel}
          isPipActive={wakeListener.isPipActive}
          canUsePip={wakeListener.canUsePip}
          stayInBackgroundOnWake={wakeListener.stayInBackgroundOnWake}
          alwaysOnAfterBoot={wakeListener.alwaysOnAfterBoot}
          onToggleStayInBackground={wakeListener.setStayInBackgroundOnWake}
          onToggleAlwaysOnAfterBoot={(next) =>
            void wakeListener.setAlwaysOnAfterBoot(next)
          }
          onToggleWakeListening={() =>
            void wakeListener.toggleBackgroundListening()
          }
          onResumeAfterGesture={() => void wakeListener.resumeAfterGesture()}
          onArmImmediateMic={() => {
            void wakeListener.armImmediateVoiceCapture(25_000);
            setIsHandsFreeModalOpen(false);
          }}
          onTogglePip={() => void wakeListener.togglePipHud()}
          onClose={() => setIsHandsFreeModalOpen(false)}
        />
      )}

      {/* Phone Number Real-Time Location Modal */}
      {isPhoneTrackerModalOpen && (
        <PhoneTrackerModal
          initialReport={activePhoneTrackerReport}
          initialTab={phoneTrackerInitialTab}
          quickContacts={quickContacts}
          isAppInstalled={pwa.isInstalled}
          onOpenInstallModal={() => setIsInstallModalOpen(true)}
          onSpeakText={(spoken) =>
            void synthesizeAndPlayAudio(
              `tracker-modal-${Date.now()}`,
              spoken,
              activePersona
            )
          }
          onSendToChat={(promptText) => {
            void handleSendMessage(promptText, { forceSpeak: autoSpeak });
          }}
          onClose={() => setIsPhoneTrackerModalOpen(false)}
        />
      )}

      {/* Persistent Cross-Session Virtual Memory Modal */}
      {isMemoryModalOpen && (
        <VirtualMemoryModal
          memories={virtualMemories}
          isOnline={isOnline}
          onAddMemory={handleAddManualMemory}
          onTogglePin={handleTogglePinMemory}
          onDeleteMemory={handleDeleteMemoryById}
          onClearAll={handleClearAllMemories}
          onConsolidate={handleConsolidateMemories}
          onClose={() => setIsMemoryModalOpen(false)}
        />
      )}
    </div>
  );
}
