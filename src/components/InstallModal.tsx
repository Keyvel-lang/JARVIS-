import { useState } from "react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderArchive,
  Loader2,
  Smartphone,
  Volume2,
  X,
} from "lucide-react";
import { type AIPersona } from "../types";
import { downloadSynthesizedSpeechWav } from "../utils/jarvisAudio";

interface InstallModalProps {
  activePersona: AIPersona;
  isInstallable: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  isInIframe: boolean;
  topLevelInstallUrl: string;
  mobileShareInstallUrl?: string;
  onTriggerInstall: () => Promise<boolean>;
  onClose: () => void;
}

export function InstallModal({
  activePersona,
  isInstallable,
  isInstalled,
  isIOS,
  isAndroid,
  isInIframe,
  topLevelInstallUrl,
  mobileShareInstallUrl,
  onTriggerInstall,
  onClose,
}: InstallModalProps) {
  const [isInstallingApp, setIsInstallingApp] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [isDownloadingVoice, setIsDownloadingVoice] = useState(false);
  const [voiceDownloaded, setVoiceDownloaded] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const shareUrlForPhone = mobileShareInstallUrl || topLevelInstallUrl;

  const handleInstallClick = async () => {
    if (isInstallingApp) return;
    setIsInstallingApp(true);
    try {
      const accepted = await onTriggerInstall();
      if (accepted) {
        onClose();
      }
    } finally {
      setIsInstallingApp(false);
    }
  };

  const handleCopyInstallUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrlForPhone);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Clipboard restricted in some contexts
    }
  };

  const handleDownloadSampleWav = async () => {
    if (isDownloadingVoice) return;
    setIsDownloadingVoice(true);
    setVoiceError(null);

    try {
      const res = await fetch("/api/ai/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: `Buenas tardes, señor. Soy ${activePersona.name}. Todos los sistemas de la interfaz están en línea, calibrados y a su entera disposición.`,
          voiceName: activePersona.voiceName,
          voiceStyle: activePersona.voiceStyle,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || "No se pudo generar el archivo de voz.");
      }

      await downloadSynthesizedSpeechWav(
        data.audioBase64,
        "jarvis-saludo-hud.wav",
        {
          hudResonance: Boolean(activePersona.hudResonance),
          rate: activePersona.voiceRate,
          pitchSemitones: activePersona.voicePitch,
        }
      );

      setVoiceDownloaded(true);
      setTimeout(() => setVoiceDownloaded(false), 2500);
    } catch (err) {
      setVoiceError(
        err instanceof Error ? err.message : "Error al descargar el audio."
      );
    } finally {
      setIsDownloadingVoice(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="install-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-6 py-4">
          <div className="flex items-center gap-3">
            <img
              src="/pwa-192x192.png"
              alt="Icono de aplicación JARVIS"
              className="h-10 w-10 shrink-0 rounded-xl border border-zinc-200 object-cover"
            />
            <div>
              <h2
                id="install-modal-title"
                className="font-display text-lg font-semibold text-zinc-950"
              >
                Instalar aplicación JARVIS
              </h2>
              <p className="text-xs text-zinc-500">
                Aplicación independiente a pantalla completa para Android, iOS y PC
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana"
            className="rounded-lg p-2 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-6 overflow-y-auto px-6 py-5">
          {/* Option 1: Install as Native App (PWA / WebAPK) */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-teal-700 shrink-0" />
              <h3 className="text-sm font-semibold text-zinc-950">
                01. Instalar como aplicación en tu teléfono o PC
              </h3>
            </div>

            {isInstalled ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs leading-relaxed text-emerald-900">
                <p className="font-semibold">
                  JARVIS ya está instalado como aplicación en este dispositivo.
                </p>
                <p className="mt-1 text-emerald-800">
                  Puedes abrirlo directamente desde su icono en tu pantalla de inicio o cajón de aplicaciones sin barras del navegador.
                </p>
              </div>
            ) : isInstallable ? (
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-zinc-600">
                  Tu navegador ya tiene listo el paquete nativo de <strong>JARVIS</strong>. Pulsa el botón para agregarlo con su propio icono a tu cajón de aplicaciones y pantalla de inicio:
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleInstallClick()}
                    disabled={isInstallingApp}
                    className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isInstallingApp ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Abriendo instalador...</span>
                      </>
                    ) : (
                      <>
                        <Download className="h-4 w-4" />
                        <span>Instalar aplicación JARVIS ahora</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyInstallUrl()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Enlace copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copiar enlace</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : isInIframe ? (
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-zinc-600">
                  Estás viendo JARVIS dentro de una vista previa integrada. Toca <strong>«Abrir e instalar como App»</strong> para lanzarlo en una pestaña directa de tu navegador y confirmar <strong>«Instalar aplicación»</strong> en un toque:
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <a
                    href={shareUrlForPhone}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="h-4 w-4" />
                    <span>Abrir e instalar como App</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopyInstallUrl()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Enlace copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copiar enlace para mi celular</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : isIOS ? (
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-zinc-600">
                  Para instalar <strong>JARVIS</strong> como aplicación en iPhone o iPad desde Safari:
                </p>
                <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-zinc-700">
                  <li>
                    Toca el icono <strong>Compartir</strong> en la barra de Safari.
                  </li>
                  <li>
                    Desliza hacia abajo y selecciona <strong>«Agregar a inicio»</strong>.
                  </li>
                  <li>
                    Toca <strong>«Agregar»</strong> arriba a la derecha. JARVIS aparecerá con su propio icono en tu pantalla.
                  </li>
                </ol>
                <div>
                  <button
                    type="button"
                    onClick={() => void handleCopyInstallUrl()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Enlace copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copiar enlace para Safari</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : isAndroid ? (
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-zinc-600">
                  Para finalizar la instalación de <strong>JARVIS</strong> en tu teléfono Android:
                </p>
                <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-zinc-700">
                  <li>
                    Toca el menú <strong>⋮</strong> arriba a la derecha de Chrome (o <strong>≡</strong> en Samsung Internet).
                  </li>
                  <li>
                    Selecciona <strong>«Instalar aplicación»</strong> (o <strong>«Agregar a la pantalla principal»</strong>).
                  </li>
                  <li>
                    Confirma <strong>«Instalar»</strong> para agregar JARVIS a tu cajón de aplicaciones.
                  </li>
                </ol>
                <div>
                  <button
                    type="button"
                    onClick={() => void handleCopyInstallUrl()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Enlace copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copiar enlace de instalación</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-zinc-600">
                  Haz clic en el icono <strong>Instalar JARVIS</strong> situado en el extremo derecho de la barra de direcciones de Chrome o Edge (o abre el menú <strong>⋮ → Guardar y compartir → Instalar página como aplicación</strong>).
                </p>
                <div>
                  <button
                    type="button"
                    onClick={() => void handleCopyInstallUrl()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Enlace copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copiar enlace para mi celular</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Option 2: Download Full Source ZIP */}
          <section className="space-y-2.5 border-t border-zinc-200 pt-5">
            <div className="flex items-center gap-2">
              <FolderArchive className="h-4 w-4 text-teal-700 shrink-0" />
              <h3 className="text-sm font-semibold text-zinc-950">
                02. Descargar paquete completo (.zip)
              </h3>
            </div>
            <p className="text-xs leading-relaxed text-zinc-600">
              Descarga directamente el archivo <span className="font-mono">jarvis-estudio-ia.zip</span> con todo el código fuente, iconos e instrucciones en español para guardarlo o ejecutarlo localmente.
            </p>
            <div>
              <a
                href="/api/download-project"
                download="jarvis-estudio-ia.zip"
                className="inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-800 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Descargar JARVIS (.zip)</span>
              </a>
            </div>
          </section>

          {/* Option 3: Download JARVIS Voice WAV */}
          <section className="space-y-2.5 border-t border-zinc-200 pt-5">
            <div className="flex items-center gap-2">
              <Volume2 className="h-4 w-4 text-teal-700 shrink-0" />
              <h3 className="text-sm font-semibold text-zinc-950">
                03. Descargar audio de voz de {activePersona.name} (.wav)
              </h3>
            </div>
            <p className="text-xs leading-relaxed text-zinc-600">
              Guarda en tu dispositivo un archivo de audio <span className="font-mono">.wav</span> con la voz calibrada y la acústica HUD actual.
            </p>

            {voiceError && (
              <p className="text-xs font-medium text-red-600">{voiceError}</p>
            )}

            <div>
              <button
                type="button"
                onClick={handleDownloadSampleWav}
                disabled={isDownloadingVoice}
                className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isDownloadingVoice ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" />
                    <span>Generando audio...</span>
                  </>
                ) : voiceDownloaded ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    <span className="text-emerald-700">Audio descargado</span>
                  </>
                ) : (
                  <>
                    <Download className="h-3.5 w-3.5 text-teal-700" />
                    <span>Descargar saludo de voz (.wav)</span>
                  </>
                )}
              </button>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex justify-end border-t border-zinc-200 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
