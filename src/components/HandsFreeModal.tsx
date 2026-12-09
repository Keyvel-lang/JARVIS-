import { useState } from "react";
import {
  Check,
  Copy,
  Download,
  Mic,
  PictureInPicture2,
  Radio,
  Smartphone,
  X,
} from "lucide-react";
import type { WakeListenerStatus } from "../hooks/useBackgroundWakeWord";
import { generateHandsFreeVoiceMacroJson } from "../utils/backgroundAppBridge";

interface HandsFreeModalProps {
  assistantName: string;
  isWakeListening: boolean;
  wakeStatus: WakeListenerStatus;
  micLevel: number;
  isPipActive: boolean;
  canUsePip: boolean;
  stayInBackgroundOnWake: boolean;
  alwaysOnAfterBoot: boolean;
  onToggleStayInBackground: (next: boolean) => void;
  onToggleAlwaysOnAfterBoot: (next: boolean) => void;
  onToggleWakeListening: () => void;
  onResumeAfterGesture: () => void;
  onArmImmediateMic: () => void;
  onTogglePip: () => void;
  onClose: () => void;
}

const METER_THRESHOLDS = [6, 20, 38, 58, 78] as const;
const METER_HEIGHT_CLASSES = [
  "h-2",
  "h-2.5",
  "h-3",
  "h-3.5",
  "h-4",
] as const;

export function HandsFreeModal({
  assistantName,
  isWakeListening,
  wakeStatus,
  micLevel,
  isPipActive,
  canUsePip,
  stayInBackgroundOnWake,
  alwaysOnAfterBoot,
  onToggleStayInBackground,
  onToggleAlwaysOnAfterBoot,
  onToggleWakeListening,
  onResumeAfterGesture,
  onArmImmediateMic,
  onTogglePip,
  onClose,
}: HandsFreeModalProps) {
  const [copiedUrl, setCopiedUrl] = useState<"api" | "voice" | "wav" | null>(
    null
  );
  const [downloadedMacro, setDownloadedMacro] = useState(false);

  const serverOrigin =
    typeof window !== "undefined" ? window.location.origin : "";
  const quickCommandApiUrl = `${serverOrigin}/api/jarvis/quick-command`;
  const directWakeUrl = `${serverOrigin}/?wake=1`;
  const directV16AudioUrl = `${serverOrigin}/api/jarvis/tts-audio?text=`;

  const handleCopy = async (text: string, kind: "api" | "voice" | "wav") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedUrl(kind);
      setTimeout(() => setCopiedUrl(null), 2000);
    } catch {
      // Ignore clipboard restrictions
    }
  };

  const handleDownloadAndroidVoiceMacro = () => {
    const jsonContent = generateHandsFreeVoiceMacroJson(serverOrigin);
    const blob = new Blob([jsonContent], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "jarvis-segundo-plano-total.macro";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setDownloadedMacro(true);
    setTimeout(() => setDownloadedMacro(false), 3000);
  };

  const statusDescription = !isWakeListening
    ? "Micrófono en reposo apagado. Actívalo para que escuche «JARVIS» en segundo plano."
    : wakeStatus === "needs_gesture"
      ? "Modo permanente listo · Toca la pantalla una sola vez o pulsa «Activar ahora» para desbloquear el micrófono."
      : wakeStatus === "armed"
        ? "Micrófono encendido · Di tu orden ahora sin repetir «JARVIS»."
        : wakeStatus === "capturing"
          ? "Captando tu voz en tiempo real..."
          : wakeStatus === "transcribing"
            ? "Procesando tu orden de voz..."
            : `Escuchando permanentemente en 2º plano · Di «JARVIS» y contestará por voz sin abrir la app.`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="handsfree-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-6 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white">
              <Radio className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="handsfree-modal-title"
                className="font-display text-base font-bold text-zinc-950 truncate"
              >
                Voz manos libres «JARVIS» en 2º plano sin abrir la app
              </h2>
              <p className="text-xs text-zinc-500 truncate">
                Contesta por voz al decir «JARVIS» sin abrir la pantalla y permanece en segundo plano
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de voz manos libres"
            className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-6 overflow-y-auto px-6 py-5">
          {/* Live Microphone Status & Immediate Controls */}
          <section className="rounded-xl border border-zinc-200 bg-zinc-50/75 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className="flex h-5 items-end gap-0.5 shrink-0"
                  title={`Nivel de micrófono: ${micLevel}%`}
                >
                  {METER_THRESHOLDS.map((thresh, idx) => (
                    <span
                      key={thresh}
                      className={`w-1 rounded-xs transition-opacity duration-75 ${METER_HEIGHT_CLASSES[idx]} ${
                        isWakeListening && micLevel >= thresh
                          ? "bg-teal-600 opacity-100"
                          : "bg-zinc-300 opacity-75"
                      }`}
                    />
                  ))}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-zinc-950">
                    {isWakeListening && wakeStatus !== "needs_gesture"
                      ? `Escucha «JARVIS» activa en 2º plano`
                      : `Activar escucha permanente «JARVIS»`}
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-600">
                    {statusDescription}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!isWakeListening ? (
                  <button
                    type="button"
                    onClick={onToggleWakeListening}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 cursor-pointer"
                  >
                    <Radio className="h-3.5 w-3.5" />
                    <span>Encender «JARVIS»</span>
                  </button>
                ) : wakeStatus === "needs_gesture" ? (
                  <button
                    type="button"
                    onClick={onResumeAfterGesture}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 cursor-pointer"
                  >
                    <Mic className="h-3.5 w-3.5" />
                    <span>Activar ahora</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={onArmImmediateMic}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 cursor-pointer"
                    >
                      <Mic className="h-3.5 w-3.5" />
                      <span>Probar micrófono ahora</span>
                    </button>
                    <button
                      type="button"
                      onClick={onToggleWakeListening}
                      className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 cursor-pointer"
                    >
                      Apagar
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Behavior Toggles */}
            <div className="mt-4 grid gap-2.5 border-t border-zinc-200/80 pt-3.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => onToggleStayInBackground(!stayInBackgroundOnWake)}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                  stayInBackgroundOnWake
                    ? "border-teal-700/40 bg-teal-50/70"
                    : "border-zinc-200 bg-white hover:bg-zinc-50"
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-900">
                    Contestar sin abrir la app
                  </p>
                  <p className="text-[11px] text-zinc-600">
                    Responde en voz en 2º plano sin cambiar tu pantalla.
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                    stayInBackgroundOnWake
                      ? "bg-teal-700 text-white"
                      : "bg-zinc-200 text-zinc-700"
                  }`}
                >
                  {stayInBackgroundOnWake ? "Activo" : "Off"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onToggleAlwaysOnAfterBoot(!alwaysOnAfterBoot)}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                  alwaysOnAfterBoot
                    ? "border-teal-700/40 bg-teal-50/70"
                    : "border-zinc-200 bg-white hover:bg-zinc-50"
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-900">
                    Modo 2º plano permanente
                  </p>
                  <p className="text-[11px] text-zinc-600">
                    Se reactiva automáticamente al abrir o desbloquear.
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                    alwaysOnAfterBoot
                      ? "bg-teal-700 text-white"
                      : "bg-zinc-200 text-zinc-700"
                  }`}
                >
                  {alwaysOnAfterBoot ? "Activo" : "Off"}
                </span>
              </button>
            </div>
          </section>

          {/* 01. Minimized / Background Mode */}
          <section className="space-y-3 border-t border-zinc-100 pt-5">
            <h3 className="text-sm font-semibold text-zinc-950">
              01. En segundo plano sin abrir la app (Automático y CERO notificaciones)
            </h3>
            <p className="text-xs leading-relaxed text-zinc-600">
              Con la opción{" "}
              <strong className="font-semibold text-zinc-900">
                «Contestar sin abrir la app»
              </strong>{" "}
              activada, si sales a tu pantalla de inicio o usas WhatsApp, TikTok o YouTube y dices{" "}
              <strong className="font-semibold text-zinc-900">«JARVIS»</strong>{" "}
              (o{" "}
              <strong className="font-semibold text-zinc-900">
                «JARVIS, ¿qué hora es?»
              </strong>
              ), {assistantName} te responderá de inmediato por voz{" "}
              <strong className="font-semibold text-zinc-900">
                sin abrir ni traer al frente la aplicación
              </strong>{" "}
              y sin mostrar ninguna notificación en pantalla.
            </p>

            {canUsePip && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white px-4 py-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-900">
                    Blindaje extra sobre otras aplicaciones (Mini-HUD flotante)
                  </p>
                  <p className="mt-0.5 text-[11px] text-zinc-500">
                    Evita que Android o iOS congelen el micrófono tras varios
                    minutos fuera de la app.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onTogglePip}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isPipActive
                      ? "border-teal-700 bg-teal-700 text-white"
                      : "border-zinc-200 bg-zinc-50 text-zinc-800 hover:bg-zinc-100"
                  }`}
                >
                  <PictureInPicture2 className="h-3.5 w-3.5" />
                  <span>
                    {isPipActive
                      ? "Mini-HUD flotante activo"
                      : "Activar Mini-HUD flotante"}
                  </span>
                </button>
              </div>
            )}
          </section>

          {/* 02. Phone Boot / 100% Closed App OS Level Mode */}
          <section className="space-y-3.5 border-t border-zinc-100 pt-5">
            <h3 className="text-sm font-semibold text-zinc-950">
              02. Al prender el teléfono y con la app 100% cerrada (Nivel Sistema Operativo)
            </h3>
            <p className="text-xs leading-relaxed text-zinc-600">
              Cuando acabas de encender o reiniciar el teléfono (antes de abrir el navegador), Android y iOS bloquean los procesos web por seguridad del sistema. Instala este puente nativo una sola vez para que{" "}
              <strong className="font-semibold text-zinc-900">
                arranque al prender el teléfono
              </strong>{" "}
              y {assistantName} te conteste por voz{" "}
              <strong className="font-semibold text-zinc-900">
                sin abrir ninguna app
              </strong>
              :
            </p>

            {/* Android MacroDroid Card */}
            <div className="space-y-3 rounded-xl border border-zinc-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Smartphone className="h-4 w-4 text-teal-700" />
                  <span className="text-xs font-semibold text-zinc-950">
                    Android · Macro «2º Plano al Encender (Sin Abrir App)»
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadAndroidVoiceMacro}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {downloadedMacro ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span>Macro descargada</span>
                    </>
                  ) : (
                    <>
                      <Download className="h-3.5 w-3.5" />
                      <span>Descargar macro (.macro)</span>
                    </>
                  )}
                </button>
              </div>

              <ol className="space-y-1.5 text-xs text-zinc-700">
                <li>
                  1. Instala{" "}
                  <strong className="font-semibold text-zinc-900">
                    MacroDroid
                  </strong>{" "}
                  en Android e importa{" "}
                  <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px]">
                    jarvis-segundo-plano-total.macro
                  </code>{" "}
                  (ya trae arranque automático{" "}
                  <strong className="font-semibold text-zinc-900">
                    al encender el teléfono
                  </strong>{" "}
                  y{" "}
                  <strong className="font-semibold text-zinc-900">
                    al desbloquear
                  </strong>
                  ).
                </li>
                <li>
                  2. En el disparador de la macro puedes añadir{" "}
                  <strong className="font-semibold text-zinc-900">
                    Palabra clave / Asistente digital → «JARVIS»
                  </strong>{" "}
                  (y desactivar ahorro de batería para MacroDroid).
                </li>
                <li>
                  3. Listo: apenas prendas el teléfono y aunque no hayas abierto JARVIS, al decir{" "}
                  <strong className="font-semibold text-zinc-900">
                    «JARVIS»
                  </strong>{" "}
                  te responderá en voz alta{" "}
                  <strong className="font-semibold text-zinc-900">
                    sin abrir la app ni mostrar pantalla alguna
                  </strong>
                  .
                </li>
              </ol>
            </div>

            {/* iOS Siri / Atajos Vocales + Direct Voice Link */}
            <div className="space-y-2.5 rounded-xl border border-zinc-200 bg-white p-4">
              <p className="text-xs font-semibold text-zinc-950">
                iPhone / iPad (Contestar sin abrir la app usando Atajos Vocales iOS 18+)
              </p>
              <p className="text-xs text-zinc-600">
                Crea un Atajo llamado{" "}
                <strong className="font-semibold text-zinc-900">
                  «JARVIS»
                </strong>{" "}
                (en <em>Ajustes → Accesibilidad → Atajos vocales → «JARVIS»</em>) con las acciones{" "}
                <strong className="font-semibold text-zinc-900">
                  Dictar texto → Obtener contenido de URL → Leer texto
                </strong>{" "}
                apuntando a este enlace para que conteste por voz sin abrir Safari ni la app:
              </p>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  readOnly
                  value={`${quickCommandApiUrl}?field=reply&q=`}
                  aria-label="URL del puente de voz sin abrir app"
                  className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 font-mono text-[11px] text-zinc-700 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy(
                      `${quickCommandApiUrl}?field=reply&q=`,
                      "api"
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedUrl === "api" ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      <span>Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copiar URL</span>
                    </>
                  )}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-2.5 text-[11px] text-zinc-500">
                <span className="truncate">
                  Enlaces directos de audio V16 y reactivación manual:
                </span>
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopy(directV16AudioUrl, "wav")}
                    className="inline-flex items-center gap-1 font-semibold text-zinc-700 hover:text-zinc-900 whitespace-nowrap cursor-pointer"
                  >
                    {copiedUrl === "wav" ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        <span>Audio V16 copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Voz WAV V16</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopy(directWakeUrl, "voice")}
                    className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:text-teal-800 whitespace-nowrap cursor-pointer"
                  >
                    {copiedUrl === "voice" ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        <span>Enlace copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copiar /?wake=1</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-zinc-200 bg-zinc-50/70 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 cursor-pointer"
          >
            Listo
          </button>
        </div>
      </div>
    </div>
  );
}
