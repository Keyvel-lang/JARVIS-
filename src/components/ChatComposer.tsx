import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowUp,
  Globe,
  Grid,
  ImagePlus,
  Loader2,
  Mic,
  PictureInPicture2,
  Radar,
  SlidersHorizontal,
  Square,
  Volume2,
  X,
} from "lucide-react";
import { type Attachment, ReasoningDepth } from "../types";
import { unlockAudioEngine } from "../utils/jarvisAudio";
import type {
  AudioInputDeviceItem,
  WakeListenMode,
  WakeListenerStatus,
  WakeSensitivity,
} from "../hooks/useBackgroundWakeWord";

interface ChatComposerProps {
  input: string;
  onChangeInput: (val: string) => void;
  attachments: Attachment[];
  onAddAttachments: (files: Attachment[]) => void;
  onRemoveAttachment: (id: string) => void;
  useWebSearch: boolean;
  onToggleWebSearch: () => void;
  autoSpeak: boolean;
  onToggleAutoSpeak: () => void;
  isWakeListening: boolean;
  wakeStatus: WakeListenerStatus;
  wakeLivePreview: string;
  lastUnmatchedSpeech: string;
  wakeError: string | null;
  micLevel: number;
  sensitivity: WakeSensitivity;
  onChangeSensitivity: (next: WakeSensitivity) => void;
  listenMode: WakeListenMode;
  onChangeListenMode: (next: WakeListenMode) => void;
  audioDevices: AudioInputDeviceItem[];
  selectedDeviceId: string;
  onSelectMicrophoneDevice: (deviceId: string) => void;
  onRefreshAudioDevices: () => void;
  isPipActive: boolean;
  canUsePip: boolean;
  onClearWakeError: () => void;
  onClearUnmatchedSpeech: () => void;
  onToggleWakeListening: () => void;
  onResumeAfterGesture: () => void;
  onTogglePip: () => void;
  onOpenAppsModal: () => void;
  onOpenPhoneTrackerModal: () => void;
  onOpenHandsFreeModal: () => void;
  reasoningDepth: ReasoningDepth;
  onChangeReasoningDepth: (depth: ReasoningDepth) => void;
  isStreaming: boolean;
  onSend: () => void;
  onSendVoiceCommand: (spokenText: string) => void;
  onStop: () => void;
  personaName: string;
}

function readFileAsAttachment(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const base64Data = result.includes(",") ? result.split(",")[1] : result;
      resolve({
        id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name || "imagen.png",
        mimeType: file.type || "image/png",
        base64Data,
        previewUrl: result,
      });
    };
    reader.onerror = () => reject(new Error("Error al leer el archivo."));
    reader.readAsDataURL(file);
  });
}

function downsampleForDictation(
  input: Float32Array,
  inRate: number,
  outRate: number
): Float32Array {
  if (inRate === outRate) return input.slice(0);
  const ratio = inRate / outRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLen);
  let offsetOut = 0;
  let offsetIn = 0;
  while (offsetOut < outLen) {
    const nextIn = Math.min(input.length, Math.round((offsetOut + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let i = offsetIn; i < nextIn; i++) {
      sum += input[i];
      count++;
    }
    out[offsetOut] = count > 0 ? sum / count : 0;
    offsetOut++;
    offsetIn = nextIn;
  }
  return out;
}

function encodeDictationWavBase64(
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

export function ChatComposer({
  input,
  onChangeInput,
  attachments,
  onAddAttachments,
  onRemoveAttachment,
  useWebSearch,
  onToggleWebSearch,
  autoSpeak,
  onToggleAutoSpeak,
  isWakeListening,
  wakeStatus,
  wakeLivePreview,
  lastUnmatchedSpeech,
  wakeError,
  micLevel,
  sensitivity,
  onChangeSensitivity,
  listenMode,
  onChangeListenMode,
  audioDevices,
  selectedDeviceId,
  onSelectMicrophoneDevice,
  onRefreshAudioDevices,
  isPipActive,
  canUsePip,
  onClearWakeError,
  onClearUnmatchedSpeech,
  onToggleWakeListening,
  onResumeAfterGesture,
  onTogglePip,
  onOpenAppsModal,
  onOpenPhoneTrackerModal,
  onOpenHandsFreeModal,
  reasoningDepth,
  onChangeReasoningDepth,
  isStreaming,
  onSend,
  onSendVoiceCommand,
  onStop,
  personaName,
}: ChatComposerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stopDictationRef = useRef<(() => void) | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [dictationLevel, setDictationLevel] = useState(0);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [showVoiceSettings, setShowVoiceSettings] = useState(false);
  const [composerFeedback, setComposerFeedback] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      stopDictationRef.current?.();
    };
  }, []);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setComposerFeedback(null);

    try {
      const selected = Array.from(fileList).slice(0, 4);
      const parsed = await Promise.all(selected.map(readFileAsAttachment));
      onAddAttachments(parsed);
    } catch {
      setComposerFeedback("No se pudo adjuntar la imagen seleccionada.");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handlePaste = async (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;

    const imageFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }

    if (imageFiles.length > 0) {
      e.preventDefault();
      try {
        const parsed = await Promise.all(imageFiles.map(readFileAsAttachment));
        onAddAttachments(parsed);
      } catch {
        setComposerFeedback("No se pudo pegar la imagen del portapapeles.");
      }
    }
  };

  const toggleVoiceRecording = async () => {
    setComposerFeedback(null);
    void unlockAudioEngine();

    if (isRecording && stopDictationRef.current) {
      stopDictationRef.current();
      return;
    }

    const shouldAutoSend = input.trim().length === 0 && attachments.length === 0;

    // When offline, use browser on-device SpeechRecognition when supported instead of failing on /api/ai/transcribe
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const winAny = window as unknown as {
        SpeechRecognition?: new () => {
          lang: string;
          continuous: boolean;
          interimResults: boolean;
          maxAlternatives: number;
          onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
          onerror: ((ev: { error: string }) => void) | null;
          onend: (() => void) | null;
          start: () => void;
          stop: () => void;
        };
        webkitSpeechRecognition?: new () => {
          lang: string;
          continuous: boolean;
          interimResults: boolean;
          maxAlternatives: number;
          onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
          onerror: ((ev: { error: string }) => void) | null;
          onend: (() => void) | null;
          start: () => void;
          stop: () => void;
        };
      };
      const SpeechRecCtor =
        winAny.SpeechRecognition || winAny.webkitSpeechRecognition;
      if (!SpeechRecCtor) {
        setComposerFeedback(
          "Sin conexión a internet: escribe tu orden abajo (aplicaciones, notas, temporizadores, GPS y cálculos funcionan sin red)."
        );
        return;
      }

      try {
        const rec = new SpeechRecCtor();
        rec.lang = "es-MX";
        rec.continuous = false;
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        let resolvedTranscript = "";

        setIsRecording(true);
        stopDictationRef.current = () => {
          try {
            rec.stop();
          } catch {
            setIsRecording(false);
          }
        };

        rec.onresult = (ev) => {
          const parts: string[] = [];
          for (let i = 0; i < ev.results.length; i++) {
            const txt = ev.results[i]?.[0]?.transcript || "";
            if (txt) parts.push(txt);
          }
          resolvedTranscript = parts.join(" ").trim();
        };

        rec.onerror = (ev) => {
          setIsRecording(false);
          stopDictationRef.current = null;
          if (ev?.error === "network") {
            setComposerFeedback(
              "Tu navegador requiere internet para dictar por voz. Puedes escribir tu orden directamente y JARVIS la ejecutará sin conexión."
            );
          } else {
            setComposerFeedback(
              "No se pudo capturar voz sin conexión. Puedes escribir tu comando directamente."
            );
          }
        };

        rec.onend = () => {
          setIsRecording(false);
          stopDictationRef.current = null;
          if (resolvedTranscript) {
            if (shouldAutoSend && !isStreaming) {
              onSendVoiceCommand(resolvedTranscript);
            } else {
              onChangeInput(
                input.trim()
                  ? `${input.trim()} ${resolvedTranscript}`
                  : resolvedTranscript
              );
            }
          }
        };

        rec.start();
        return;
      } catch {
        setIsRecording(false);
        stopDictationRef.current = null;
        setComposerFeedback(
          "Sin conexión: escribe tu orden directamente para ejecutarla al instante."
        );
        return;
      }
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(selectedDeviceId
            ? { deviceId: { exact: selectedDeviceId } }
            : {}),
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });

      const audioCtx = new AudioContext();
      if (audioCtx.state === "suspended") {
        await audioCtx.resume();
      }

      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(2048, 1, 1);
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;
      const silentDest = audioCtx.createMediaStreamDestination();
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(silentDest);

      const capturedChunks: Float32Array[] = [];
      let voicedFrames = 0;
      let firstVoicedIdx = -1;
      let lastVoicedIdx = -1;
      let noiseFloor = 0.0028;
      let heardSpeech = false;
      let lastSpeechAt = Date.now();
      const startedAt = Date.now();
      let finished = false;
      let lastMeterUpdate = 0;

      const finishCapture = async () => {
        if (finished) return;
        finished = true;
        stopDictationRef.current = null;
        setIsRecording(false);
        setDictationLevel(0);

        try {
          processor.onaudioprocess = null;
          processor.disconnect();
          silentGain.disconnect();
          void audioCtx.close().catch(() => {});
        } catch {
          // Ignore close errors
        }
        stream.getTracks().forEach((t) => t.stop());

        if (
          !heardSpeech ||
          voicedFrames < 3 ||
          firstVoicedIdx < 0 ||
          capturedChunks.length === 0
        ) {
          setComposerFeedback(
            "No escuché palabras claras. Pulsa «Hablar» cuando vayas a decir tu mensaje."
          );
          return;
        }

        const trimStart = Math.max(0, firstVoicedIdx - 2);
        const trimEnd = Math.min(capturedChunks.length, lastVoicedIdx + 4);
        const speechSlices = capturedChunks.slice(trimStart, trimEnd);
        if (speechSlices.length === 0) return;

        setIsTranscribing(true);
        try {
          const wavBase64 = encodeDictationWavBase64(speechSlices, 16000);
          const response = await fetch("/api/ai/transcribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              audioBase64: wavBase64,
              mimeType: "audio/wav",
              assistantName: personaName,
            }),
          });

          const data = await response.json();
          if (!response.ok) {
            throw new Error(data.error || "Error al transcribir audio.");
          }

          const spokenText = String(data.text || "").trim();
          if (!spokenText) {
            setComposerFeedback(
              "No se detectaron palabras claras. Acércate al micrófono o revisa qué entrada está seleccionada."
            );
            return;
          }

          if (shouldAutoSend && !isStreaming) {
            onSendVoiceCommand(spokenText);
          } else {
            onChangeInput(
              input.trim() ? `${input.trim()} ${spokenText}` : spokenText
            );
          }
        } catch (err) {
          setComposerFeedback(
            err instanceof Error
              ? err.message
              : "No se pudo transcribir el mensaje de voz."
          );
        } finally {
          setIsTranscribing(false);
        }
      };

      stopDictationRef.current = () => {
        void finishCapture();
      };

      processor.onaudioprocess = (ev: AudioProcessingEvent) => {
        if (finished) return;
        const raw = ev.inputBuffer.getChannelData(0);
        const down = downsampleForDictation(raw, audioCtx.sampleRate, 16000);
        const idx = capturedChunks.length;
        capturedChunks.push(down);

        let sumSq = 0;
        for (let i = 0; i < down.length; i++) {
          sumSq += down[i] * down[i];
        }
        const rms = Math.sqrt(sumSq / down.length);
        const now = Date.now();

        if (now - lastMeterUpdate >= 80) {
          lastMeterUpdate = now;
          setDictationLevel(
            Math.min(100, Math.round(Math.pow(rms * 18, 0.72) * 100))
          );
        }

        const speechThreshold = Math.max(0.01, Math.min(0.05, noiseFloor * 2.35));
        if (rms >= speechThreshold) {
          voicedFrames += 1;
          if (firstVoicedIdx === -1) firstVoicedIdx = idx;
          lastVoicedIdx = idx;
          if (voicedFrames >= 3) {
            heardSpeech = true;
          }
          lastSpeechAt = now;
        } else if (!heardSpeech) {
          noiseFloor = noiseFloor * 0.96 + rms * 0.04;
          if (now - startedAt >= 8000) {
            void finishCapture();
          }
        } else if (now - lastSpeechAt >= 750) {
          void finishCapture();
        }
      };

      setIsRecording(true);
    } catch {
      setComposerFeedback(
        "Permite el acceso al micrófono en el candado de tu navegador para hablar con JARVIS."
      );
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!isStreaming && (input.trim() || attachments.length > 0)) {
        onSend();
      }
    }
  };

  const canSend =
    !isStreaming &&
    !isTranscribing &&
    (input.trim().length > 0 || attachments.length > 0);

  const activeError = wakeError || composerFeedback;
  const liveLevel = isRecording ? dictationLevel : micLevel;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-4 pt-2">
      {activeError && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
          <span>{activeError}</span>
          <div className="flex items-center gap-2 shrink-0">
            {isWakeListening && (
              <button
                type="button"
                onClick={onResumeAfterGesture}
                className="rounded-md bg-amber-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-950 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Reintentar micrófono
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setComposerFeedback(null);
                onClearWakeError();
              }}
              aria-label="Cerrar aviso"
              className="text-amber-700 hover:text-amber-950 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Optional Microphone Settings Popover (shown ONLY when user explicitly clicks the gear icon, never as an automatic notification) */}
      {showVoiceSettings && (
        <div className="mb-2 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-xs text-zinc-800 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <label
                htmlFor="jarvis-mic-select"
                className="font-medium text-zinc-700 whitespace-nowrap shrink-0"
              >
                Entrada:
              </label>
              <select
                id="jarvis-mic-select"
                value={selectedDeviceId}
                onChange={(e) => onSelectMicrophoneDevice(e.target.value)}
                className="min-w-[150px] flex-1 truncate rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs text-zinc-900 focus:border-teal-700 focus:outline-none"
              >
                <option value="">Micrófono predeterminado del sistema</option>
                {audioDevices
                  .filter((d) => d.deviceId && d.deviceId !== "default")
                  .map((dev) => (
                    <option key={dev.deviceId} value={dev.deviceId}>
                      {dev.label}
                    </option>
                  ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div
                className="inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-50 p-0.5"
                role="group"
                aria-label="Modo de escucha"
              >
                <button
                  type="button"
                  onClick={() => onChangeListenMode("wake_word")}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    listenMode === "wake_word"
                      ? "bg-teal-700 text-white"
                      : "text-zinc-700 hover:bg-zinc-200/70"
                  }`}
                >
                  «JARVIS»
                </button>
                <button
                  type="button"
                  onClick={() => onChangeListenMode("continuous")}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    listenMode === "continuous"
                      ? "bg-teal-700 text-white"
                      : "text-zinc-700 hover:bg-zinc-200/70"
                  }`}
                >
                  Continuo
                </button>
              </div>

              <div
                className="inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-50 p-0.5"
                role="group"
                aria-label="Sensibilidad del micrófono"
              >
                {(
                  [
                    { id: "high", label: "Alta" },
                    { id: "medium", label: "Normal" },
                    { id: "low", label: "Ruido" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeSensitivity(opt.id)}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                      sensitivity === opt.id
                        ? "bg-teal-700 text-white"
                        : "text-zinc-700 hover:bg-zinc-200/70"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {canUsePip && (
                <button
                  type="button"
                  onClick={onTogglePip}
                  title="Mini-indicador flotante sobre otras apps"
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                    isPipActive
                      ? "border-teal-700 bg-teal-700 text-white"
                      : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100"
                  }`}
                >
                  <PictureInPicture2 className="h-3 w-3" />
                  <span>Flotante</span>
                </button>
              )}

              <button
                type="button"
                onClick={onOpenHandsFreeModal}
                className="rounded-lg border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 cursor-pointer"
              >
                Sin abrir app
              </button>

              {typeof navigator !== "undefined" &&
                /Android/i.test(navigator.userAgent || "") && (
                  <a
                    href="intent:#Intent;action=android.settings.APP_NOTIFICATION_SETTINGS;S.android.provider.extra.APP_PACKAGE=com.android.chrome;end"
                    title="Abrir ajustes de notificaciones de Chrome en Android para desactivar el aviso silencioso «Un sitio está utilizando el micrófono» dejando solo la lucecita verde"
                    className="rounded-lg border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-50 cursor-pointer"
                  >
                    Ocultar aviso Chrome
                  </a>
                )}

              <button
                type="button"
                onClick={() => setShowVoiceSettings(false)}
                aria-label="Cerrar ajustes de micrófono"
                className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-zinc-200 bg-white p-3 shadow-xs transition-colors focus-within:border-zinc-300">
        {/* Image Attachment Previews */}
        {attachments.length > 0 && (
          <div className="mb-2.5 flex flex-wrap gap-2">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="group relative h-16 w-16 overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100"
              >
                <img
                  src={att.previewUrl}
                  alt={att.name}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(att.id)}
                  aria-label={`Quitar ${att.name}`}
                  className="absolute top-1 right-1 rounded-lg bg-zinc-900/80 p-0.5 text-white transition-colors hover:bg-zinc-950 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Textarea */}
        <textarea
          rows={Math.min(6, Math.max(2, input.split("\n").length))}
          value={input}
          onChange={(e) => onChangeInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={
            isWakeListening
              ? `Escribe un mensaje para ${personaName}, pulsa «Hablar» o di «JARVIS»...`
              : `Escribe un mensaje para ${personaName} o pulsa «Hablar» cuando quieras usar tu voz...`
          }
          className="w-full resize-none bg-transparent px-1 py-1 text-[15px] leading-relaxed text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
        />

        {/* Composer Controls Row */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-2.5">
          {/* Left Affordances */}
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Adjuntar imagen para análisis visual"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ImagePlus className="h-3.5 w-3.5 text-zinc-500" />
              <span className="hidden sm:inline">Imagen</span>
            </button>

            <button
              type="button"
              onClick={() => void toggleVoiceRecording()}
              disabled={isTranscribing}
              title={
                isRecording
                  ? "Enviar orden de voz ahora"
                  : "Hablar una vez con JARVIS (el micrófono se apaga solo al terminar tu frase)"
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isRecording
                  ? "border-red-300 bg-red-50 text-red-700"
                  : "border-zinc-200 text-zinc-700 hover:bg-zinc-100"
              }`}
            >
              {isTranscribing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" />
                  <span>Transcribiendo...</span>
                </>
              ) : isRecording ? (
                <>
                  <Square className="h-3 w-3 fill-current" />
                  <span>Enviar voz</span>
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5 text-teal-700" />
                  <span>Hablar</span>
                </>
              )}
            </button>

            {/* Explicit Opt-In Toggle for Hands-Free «JARVIS» Microphone (starts OFF and never activates unless pressed) */}
            <button
              type="button"
              onClick={() =>
                isWakeListening && wakeStatus === "needs_gesture"
                  ? onResumeAfterGesture()
                  : onToggleWakeListening()
              }
              aria-label={
                isWakeListening
                  ? "Micrófono continuo activo (toca para apagar)"
                  : "Micrófono continuo apagado (toca solo si deseas activarlo)"
              }
              title={
                isWakeListening
                  ? wakeStatus === "needs_gesture"
                    ? "Toca para reanudar el micrófono «JARVIS»"
                    : "Micrófono continuo ENCENDIDO — toca para apagarlo"
                  : "Micrófono continuo APAGADO — solo se enciende si lo pulsas"
              }
              className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-lg border border-zinc-200 bg-white transition-colors hover:bg-zinc-100 shrink-0 cursor-pointer"
            >
              <span
                className={`h-2.5 w-2.5 rounded-full transition-all duration-150 ${
                  !isWakeListening || wakeStatus === "off" || wakeStatus === "error"
                    ? "bg-zinc-300"
                    : wakeStatus === "needs_gesture"
                      ? "bg-emerald-500/45 ring-2 ring-emerald-500/20"
                      : liveLevel > 8 ||
                          wakeStatus === "armed" ||
                          wakeStatus === "capturing"
                        ? "scale-110 bg-emerald-400 ring-4 ring-emerald-500/30"
                        : "bg-emerald-500 ring-3 ring-emerald-500/20"
                }`}
              />
            </button>

            <button
              type="button"
              onClick={() => {
                if (!showVoiceSettings) {
                  onRefreshAudioDevices();
                }
                setShowVoiceSettings((prev) => !prev);
              }}
              aria-label="Ajustes de micrófono"
              title="Ajustes de micrófono y modo sin abrir app"
              className={`inline-flex h-[30px] w-[30px] items-center justify-center rounded-lg border transition-colors shrink-0 cursor-pointer ${
                showVoiceSettings
                  ? "border-teal-700 bg-teal-50 text-teal-800"
                  : "border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onOpenPhoneTrackerModal}
              title="Rastreo telefónico y ubicación GPS exacta en tiempo real"
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-700/30 bg-teal-50/70 px-2.5 py-1.5 text-xs font-semibold text-teal-900 transition-colors hover:bg-teal-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Radar className="h-3.5 w-3.5 text-teal-700" />
              <span>Rastreo GPS</span>
            </button>

            <button
              type="button"
              onClick={onOpenAppsModal}
              title="Ver aplicaciones compatibles y contactos rápidos para órdenes en WhatsApp, YouTube, Gmail, Maps y más"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Grid className="h-3.5 w-3.5 text-teal-700" />
              <span>Apps</span>
            </button>

            <button
              type="button"
              onClick={onToggleWebSearch}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                useWebSearch
                  ? "border-teal-700/30 bg-teal-50 text-teal-800"
                  : "border-zinc-200 text-zinc-600 hover:bg-zinc-100"
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Web</span>
            </button>

            <button
              type="button"
              onClick={onToggleAutoSpeak}
              title="Leer respuestas automáticamente con la voz de JARVIS"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                autoSpeak
                  ? "border-teal-700/30 bg-teal-50 text-teal-800"
                  : "border-zinc-200 text-zinc-600 hover:bg-zinc-100"
              }`}
            >
              <Volume2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Voz auto</span>
            </button>

            {/* Reasoning Depth Segmented Control */}
            <div
              className="hidden md:flex items-center gap-0.5 rounded-lg bg-zinc-100 p-0.5"
              role="group"
              aria-label="Nivel de razonamiento"
            >
              {(
                [
                  { id: ReasoningDepth.LOW, label: "Rápido" },
                  { id: ReasoningDepth.MEDIUM, label: "Equilibrado" },
                  { id: ReasoningDepth.HIGH, label: "Profundo" },
                ] as const
              ).map((level) => (
                <button
                  key={level.id}
                  type="button"
                  onClick={() => onChangeReasoningDepth(level.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    reasoningDepth === level.id
                      ? "bg-white text-zinc-950 shadow-2xs"
                      : "text-zinc-500 hover:text-zinc-900"
                  }`}
                >
                  {level.label}
                </button>
              ))}
            </div>
          </div>

          {/* Right Submit / Stop Button */}
          <div>
            {isStreaming ? (
              <button
                type="button"
                onClick={onStop}
                className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>Detener</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onSend}
                disabled={!canSend}
                aria-label="Enviar mensaje"
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Enviar</span>
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
