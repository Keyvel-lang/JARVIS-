import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ChevronDown,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import {
  type AIPersona,
  ReasoningDepth,
  type VoiceName,
} from "../types";
import { VOICE_OPTIONS } from "../constants/personas";
import {
  playSynthesizedSpeech,
  type AudioPlaybackHandle,
} from "../utils/jarvisAudio";

const VOICE_CADENCE_PRESETS = [
  {
    id: "jarvis",
    label: "Marvel MCU (J.A.R.V.I.S.)",
    rate: 1.0,
    pitch: 0.0,
    hud: true,
  },
  {
    id: "butler",
    label: "Más grave (-0.5 st)",
    rate: 1.0,
    pitch: -0.5,
    hud: true,
  },
  {
    id: "tactical",
    label: "Casco táctico ágil",
    rate: 1.06,
    pitch: 0.0,
    hud: true,
  },
  {
    id: "neutral",
    label: "Directo mono",
    rate: 1.0,
    pitch: 0.0,
    hud: false,
  },
] as const;

function formatPitchSemitones(val: number): string {
  const rounded = Math.round(val * 10) / 10;
  if (Object.is(rounded, -0) || rounded === 0) return "0.0 st";
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)} st`;
}

interface PersonaModalProps {
  initialPersona: AIPersona | null;
  onSave: (persona: AIPersona) => void;
  onDelete?: (personaId: string) => void;
  onClose: () => void;
}

export function PersonaModal({
  initialPersona,
  onSave,
  onDelete,
  onClose,
}: PersonaModalProps) {
  const isEditing = Boolean(initialPersona);

  const [ideaInput, setIdeaInput] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [isPreviewingVoice, setIsPreviewingVoice] = useState(false);
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [showAdvancedVoice, setShowAdvancedVoice] = useState<boolean>(
    Boolean(initialPersona)
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [name, setName] = useState(initialPersona?.name || "");
  const [tagline, setTagline] = useState(initialPersona?.tagline || "");
  const [monogram, setMonogram] = useState(initialPersona?.monogram || "IA");
  const [systemInstruction, setSystemInstruction] = useState(
    initialPersona?.systemInstruction || ""
  );
  const [starterPromptsText, setStarterPromptsText] = useState(
    initialPersona?.starterPrompts?.join("\n") ||
      "Analiza este caso práctico paso a paso\nResume los puntos clave con recomendaciones accionables"
  );
  const [voiceName, setVoiceName] = useState<VoiceName>(
    initialPersona?.voiceName || "Jarvis"
  );
  const [voiceStyle, setVoiceStyle] = useState(
    initialPersona?.voiceStyle ||
      "Sistema operativo flemático de cortesía británica impecable en español neutro puro: varón maduro de 46 años, barítono con apoyo diafragmático firme, cero entonación de locutor comercial, dinámica plana de servidor Stark y articulación quirúrgica"
  );
  const [voiceRate, setVoiceRate] = useState<number>(
    typeof initialPersona?.voiceRate === "number"
      ? initialPersona.voiceRate
      : 1.0
  );
  const [voicePitch, setVoicePitch] = useState<number>(
    typeof initialPersona?.voicePitch === "number"
      ? initialPersona.voicePitch
      : 0.0
  );
  const [hudResonance, setHudResonance] = useState<boolean>(
    initialPersona?.hudResonance ?? true
  );
  const [defaultWebSearch, setDefaultWebSearch] = useState(
    initialPersona?.defaultWebSearch ?? false
  );
  const [defaultReasoning, setDefaultReasoning] = useState<ReasoningDepth>(
    initialPersona?.defaultReasoning || ReasoningDepth.MEDIUM
  );

  const previewHandleRef = useRef<AudioPlaybackHandle | null>(null);
  const cachedPreviewRef = useRef<{
    cacheKey: string;
    audioBase64: string;
  } | null>(null);

  useEffect(() => {
    return () => {
      previewHandleRef.current?.stop();
    };
  }, []);

  const handleGenerateFromIdea = async () => {
    if (!ideaInput.trim() || isGenerating) return;
    setIsGenerating(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/ai/enhance-persona", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idea: ideaInput.trim() }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "No se pudo diseñar el perfil.");
      }

      if (data.name) setName(data.name);
      if (data.tagline) setTagline(data.tagline);
      if (data.monogram) setMonogram(String(data.monogram).slice(0, 2).toUpperCase());
      if (data.systemInstruction) setSystemInstruction(data.systemInstruction);
      if (Array.isArray(data.starterPrompts) && data.starterPrompts.length > 0) {
        setStarterPromptsText(data.starterPrompts.join("\n"));
      }
      if (typeof data.defaultWebSearch === "boolean") {
        setDefaultWebSearch(data.defaultWebSearch);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Error al generar la configuración."
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handlePreviewVoice = async () => {
    if (isPreviewingVoice) return;

    if (isPlayingPreview) {
      previewHandleRef.current?.stop();
      previewHandleRef.current = null;
      setIsPlayingPreview(false);
      return;
    }

    previewHandleRef.current?.stop();
    setErrorMsg(null);

    try {
      const sampleName = name.trim() || "Jarvis";
      const cacheKey = `${sampleName}|${voiceName}|${voiceStyle.trim()}`;
      let audioBase64 =
        cachedPreviewRef.current?.cacheKey === cacheKey
          ? cachedPreviewRef.current.audioBase64
          : "";

      if (!audioBase64) {
        setIsPreviewingVoice(true);
        const res = await fetch("/api/ai/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: `Buenas tardes, señor. Soy ${sampleName}. Todos los sistemas de la interfaz están en línea, calibrados y a su entera disposición.`,
            voiceName,
            voiceStyle,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.audioBase64) {
          throw new Error(
            data.error || "No se pudo reproducir la muestra de voz."
          );
        }
        audioBase64 = data.audioBase64;
        cachedPreviewRef.current = { cacheKey, audioBase64 };
      }

      setIsPreviewingVoice(false);
      setIsPlayingPreview(true);
      previewHandleRef.current = await playSynthesizedSpeech(audioBase64, {
        hudResonance,
        rate: voiceRate,
        pitchSemitones: voicePitch,
        onEnded: () => {
          setIsPlayingPreview(false);
          previewHandleRef.current = null;
        },
      });
    } catch (err) {
      setIsPlayingPreview(false);
      setErrorMsg(
        err instanceof Error ? err.message : "Error al probar la voz."
      );
    } finally {
      setIsPreviewingVoice(false);
    }
  };

  const handleResetCadence = () => {
    setVoiceRate(1.0);
    setVoicePitch(0.0);
    if (voiceName === "Jarvis") {
      setHudResonance(true);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !systemInstruction.trim()) {
      setErrorMsg("Completa el nombre y las instrucciones base de la IA.");
      return;
    }

    const prompts = starterPromptsText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 4);

    const derivedMonogram =
      monogram.trim().slice(0, 2).toUpperCase() ||
      name
        .trim()
        .split(/\s+/)
        .map((w) => w[0])
        .join("")
        .slice(0, 2)
        .toUpperCase() ||
      "IA";

    onSave({
      id: initialPersona?.id || `custom-${Date.now()}`,
      name: name.trim(),
      tagline:
        tagline.trim() || "Asistente de inteligencia artificial personalizado",
      monogram: derivedMonogram,
      systemInstruction: systemInstruction.trim(),
      starterPrompts:
        prompts.length > 0
          ? prompts
          : ["¿Cómo puedes ayudarme hoy en mi flujo de trabajo?"],
      voiceName,
      voiceStyle: voiceStyle.trim() || undefined,
      voiceRate: Math.round(voiceRate * 100) / 100,
      voicePitch: Math.round(voicePitch * 10) / 10,
      hudResonance,
      defaultWebSearch,
      defaultReasoning,
      isCustom: initialPersona ? initialPersona.isCustom : true,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="persona-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-6 py-4">
          <div>
            <h2
              id="persona-modal-title"
              className="font-display text-lg font-semibold text-zinc-950"
            >
              {isEditing ? "Configurar asistente de IA" : "Crear nueva IA"}
            </h2>
            <p className="text-xs text-zinc-500">
              Define su identidad, instrucciones operativas, herramientas y voz.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
            aria-label="Cerrar ventana"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <form
          onSubmit={handleSubmit}
          className="flex-1 space-y-5 overflow-y-auto px-6 py-5"
        >
          {/* AI Architect Helper */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4">
            <label
              htmlFor="idea-generator"
              className="block text-xs font-semibold text-zinc-900"
            >
              Diseñador automático de IA
            </label>
            <p className="mt-0.5 text-xs text-zinc-500">
              Describe en una frase qué necesitas (por ejemplo: «Tutor de finanzas personales» o «Revisor de contratos comerciales») y autocompletaremos sus instrucciones.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                id="idea-generator"
                type="text"
                value={ideaInput}
                onChange={(e) => setIdeaInput(e.target.value)}
                placeholder="Ej. Experto en bioestadística y diseño de experimentos clínicos..."
                className="flex-1 rounded-lg border border-zinc-300 bg-white px-3.5 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleGenerateFromIdea}
                disabled={!ideaInput.trim() || isGenerating}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Diseñando...</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="h-3.5 w-3.5" />
                    <span>Generar perfil</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
              {errorMsg}
            </div>
          )}

          {/* Name + Monogram */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="sm:col-span-3">
              <label
                htmlFor="persona-name"
                className="mb-1.5 block text-xs font-medium text-zinc-700"
              >
                Nombre de la IA
              </label>
              <input
                id="persona-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. Mentor de Producto"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor="persona-monogram"
                className="mb-1.5 block text-xs font-medium text-zinc-700"
              >
                Iniciales
              </label>
              <input
                id="persona-monogram"
                type="text"
                maxLength={2}
                value={monogram}
                onChange={(e) => setMonogram(e.target.value.toUpperCase())}
                className="w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2 text-center font-mono text-sm font-semibold uppercase text-zinc-900 focus:border-teal-700 focus:outline-none"
              />
            </div>
          </div>

          {/* Tagline */}
          <div>
            <label
              htmlFor="persona-tagline"
              className="mb-1.5 block text-xs font-medium text-zinc-700"
            >
              Especialidad o descripción breve
            </label>
            <input
              id="persona-tagline"
              type="text"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="Ej. Estrategia de producto, métricas de retención y hojas de ruta"
              className="w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
            />
          </div>

          {/* System Instructions */}
          <div>
            <label
              htmlFor="persona-instructions"
              className="mb-1.5 block text-xs font-medium text-zinc-700"
            >
              Instrucciones del sistema (Comportamiento y metodología)
            </label>
            <textarea
              id="persona-instructions"
              rows={5}
              required
              value={systemInstruction}
              onChange={(e) => setSystemInstruction(e.target.value)}
              placeholder="Indica cómo debe razonar, qué tono emplear, qué formato priorizar y qué reglas respetar..."
              className="w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
            />
          </div>

          {/* Voice + Default Reasoning */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="persona-voice"
                  className="text-xs font-medium text-zinc-700"
                >
                  Voz de síntesis
                </label>
                <button
                  type="button"
                  onClick={handlePreviewVoice}
                  disabled={isPreviewingVoice}
                  className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isPreviewingVoice ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>Sintetizando...</span>
                    </>
                  ) : isPlayingPreview ? (
                    <>
                      <Square className="h-3 w-3 fill-current" />
                      <span>Detener muestra</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-3.5 w-3.5" />
                      <span>Probar voz</span>
                    </>
                  )}
                </button>
              </div>
              <select
                id="persona-voice"
                value={voiceName}
                onChange={(e) => setVoiceName(e.target.value as VoiceName)}
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-teal-700 focus:outline-none"
              >
                {VOICE_OPTIONS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} — {v.description}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-zinc-700">
                Nivel de razonamiento inicial
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-zinc-100 p-1">
                {(
                  [
                    { id: ReasoningDepth.LOW, label: "Rápido" },
                    { id: ReasoningDepth.MEDIUM, label: "Equilibrado" },
                    { id: ReasoningDepth.HIGH, label: "Profundo" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDefaultReasoning(opt.id)}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      defaultReasoning === opt.id
                        ? "bg-white text-zinc-950 shadow-xs"
                        : "text-zinc-600 hover:text-zinc-900"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Voice Style Nuance */}
          <div>
            <label
              htmlFor="persona-voice-style"
              className="mb-1.5 block text-xs font-medium text-zinc-700"
            >
              Estilo y matiz de la voz
            </label>
            <input
              id="persona-voice-style"
              type="text"
              value={voiceStyle}
              onChange={(e) => setVoiceStyle(e.target.value)}
              placeholder="Ej. Barítono aristocrático estilo mayordomo británico, sereno y sutilmente sintético"
              className="w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
            />
          </div>

          {/* Advanced Voice Calibration (Rate + Pitch + HUD Cadence) */}
          <div className="border-t border-zinc-200 pt-4">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setShowAdvancedVoice((prev) => !prev)}
                aria-expanded={showAdvancedVoice}
                className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-900 transition-colors hover:text-teal-700 cursor-pointer"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-teal-700" />
                <span>Opciones avanzadas de voz (Velocidad y tono)</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-zinc-500 transition-transform duration-150 ${
                    showAdvancedVoice ? "rotate-180" : ""
                  }`}
                />
              </button>

              <div className="flex items-center gap-1.5 font-mono text-xs text-zinc-500 tabular-nums">
                <span>{voiceRate.toFixed(2)}×</span>
                <span aria-hidden="true">·</span>
                <span>{formatPitchSemitones(voicePitch)}</span>
              </div>
            </div>

            {showAdvancedVoice && (
              <div className="mt-4 space-y-4">
                {/* Quick Cadence Presets */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-medium text-zinc-600">
                      Perfiles de cadencia precalibrados
                    </span>
                    <button
                      type="button"
                      onClick={handleResetCadence}
                      className="inline-flex items-center gap-1 text-xs text-zinc-500 transition-colors hover:text-zinc-900 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Restablecer valores</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1 sm:grid-cols-4">
                    {VOICE_CADENCE_PRESETS.map((preset) => {
                      const isActive =
                        Math.abs(voiceRate - preset.rate) < 0.005 &&
                        Math.abs(voicePitch - preset.pitch) < 0.05;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setVoiceRate(preset.rate);
                            setVoicePitch(preset.pitch);
                            setHudResonance(preset.hud);
                          }}
                          className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            isActive
                              ? "bg-white text-zinc-950 shadow-xs"
                              : "text-zinc-600 hover:text-zinc-900"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Rate & Pitch Sliders (Independent WSOLA + Pitch Calibration) */}
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <label
                        htmlFor="persona-voice-rate"
                        className="text-xs font-medium text-zinc-700"
                      >
                        Velocidad de cadencia (Rate)
                      </label>
                      <span className="font-mono text-xs font-semibold text-zinc-900 tabular-nums">
                        {voiceRate.toFixed(2)}×
                      </span>
                    </div>
                    <input
                      id="persona-voice-rate"
                      type="range"
                      min={0.75}
                      max={1.35}
                      step={0.01}
                      value={voiceRate}
                      onChange={(e) => setVoiceRate(parseFloat(e.target.value))}
                      className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-200 accent-teal-700"
                    />
                    <div className="mt-1 flex justify-between text-[11px] text-zinc-400 tabular-nums">
                      <span>0.75× Pausada</span>
                      <span>1.00× Master J.A.R.V.I.S.</span>
                      <span>1.35× Ágil</span>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <label
                        htmlFor="persona-voice-pitch"
                        className="text-xs font-medium text-zinc-700"
                      >
                        Tono vocal fino (Pitch)
                      </label>
                      <span className="font-mono text-xs font-semibold text-zinc-900 tabular-nums">
                        {formatPitchSemitones(voicePitch)}
                      </span>
                    </div>
                    <input
                      id="persona-voice-pitch"
                      type="range"
                      min={-6.0}
                      max={6.0}
                      step={0.05}
                      value={voicePitch}
                      onChange={(e) => setVoicePitch(parseFloat(e.target.value))}
                      className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-200 accent-teal-700"
                    />
                    <div className="mt-1 flex justify-between text-[11px] text-zinc-400 tabular-nums">
                      <span>-6.0 st Grave</span>
                      <span>0.0 st Master J.A.R.V.I.S.</span>
                      <span>+6.0 st Agudo</span>
                    </div>
                  </div>
                </div>

                {/* Instant Audition Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <p className="text-xs text-zinc-500">
                    Ajusta velocidad y semitonos de forma independiente sin deformar la articulación.
                  </p>
                  <button
                    type="button"
                    onClick={handlePreviewVoice}
                    disabled={isPreviewingVoice}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isPreviewingVoice ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" />
                        <span>Generando muestra...</span>
                      </>
                    ) : isPlayingPreview ? (
                      <>
                        <Square className="h-3 w-3 fill-teal-700 text-teal-700" />
                        <span className="text-teal-700">Detener muestra</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3.5 w-3.5 text-teal-700" />
                        <span>Escuchar calibración</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Acoustic HUD Resonance Toggle */}
          <label className="flex items-center justify-between rounded-xl border border-zinc-200 px-4 py-3 cursor-pointer hover:bg-zinc-50/70">
            <div>
              <span className="block text-sm font-medium text-zinc-900">
                Acústica holográfica HUD (efecto J.A.R.V.I.S.)
              </span>
              <span className="block text-xs text-zinc-500">
                Aplica ecualización de casco y micro-resonancia sintética cinematográfica en tiempo real.
              </span>
            </div>
            <input
              type="checkbox"
              checked={hudResonance}
              onChange={(e) => setHudResonance(e.target.checked)}
              className="h-4 w-4 rounded border-zinc-300 accent-teal-700"
            />
          </label>

          {/* Web Search Default Toggle */}
          <label className="flex items-center justify-between rounded-xl border border-zinc-200 px-4 py-3 cursor-pointer hover:bg-zinc-50/70">
            <div>
              <span className="block text-sm font-medium text-zinc-900">
                Búsqueda web en tiempo real por defecto
              </span>
              <span className="block text-xs text-zinc-500">
                Permite consultar fuentes actuales de Google y citar enlaces verificables.
              </span>
            </div>
            <input
              type="checkbox"
              checked={defaultWebSearch}
              onChange={(e) => setDefaultWebSearch(e.target.checked)}
              className="h-4 w-4 rounded border-zinc-300 accent-teal-700"
            />
          </label>

          {/* Starter Prompts */}
          <div>
            <label
              htmlFor="persona-starters"
              className="mb-1.5 block text-xs font-medium text-zinc-700"
            >
              Sugerencias de inicio (una por línea, máximo 4)
            </label>
            <textarea
              id="persona-starters"
              rows={3}
              value={starterPromptsText}
              onChange={(e) => setStarterPromptsText(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2 text-xs leading-relaxed text-zinc-800 focus:border-teal-700 focus:outline-none"
            />
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-between border-t border-zinc-200 pt-4">
            <div>
              {isEditing && initialPersona?.isCustom && onDelete && (
                <button
                  type="button"
                  onClick={() => onDelete(initialPersona.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Eliminar IA</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isEditing ? "Guardar cambios" : "Crear IA"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
