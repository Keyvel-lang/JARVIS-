import { useState } from "react";
import {
  CalendarPlus,
  Check,
  Copy,
  Download,
  Mail,
  MapPin,
  MessageCircle,
  Music2,
  PackageCheck,
  PackageMinus,
  Pencil,
  Phone,
  Play,
  Share2,
  ShoppingBag,
  Smartphone,
  Trash2,
  UserCheck,
} from "lucide-react";
import { type AppActionInput, type ExecutedAppAction } from "../types";
import { downloadLocalTextFile } from "../utils/appActions";
import {
  getNativeAnchorTarget,
  launchNativeOsUri,
} from "../utils/nativeAppLauncher";

interface AppActionCardProps {
  action: ExecutedAppAction;
  onLaunchInstalledApp: (action: ExecutedAppAction) => void;
  onInstallApp: (appId: string, appName: string, openAfter?: boolean) => void;
  onUninstallApp: (appId: string, appName: string) => void;
  onEditAndRun?: (updatedInput: AppActionInput) => void;
}

function renderAppIcon(action: ExecutedAppAction) {
  const cls = "h-4 w-4 text-teal-700 shrink-0";
  if (action.actionType === "install_app") {
    return <PackageCheck className={cls} />;
  }
  if (
    action.actionType === "uninstall_app" ||
    action.installStatus === "blocked_uninstalled"
  ) {
    return <PackageMinus className="h-4 w-4 text-zinc-500 shrink-0" />;
  }
  if (action.appId === "save_contact") return <UserCheck className={cls} />;
  if (action.appId === "phone") return <Phone className={cls} />;
  if (action.category === "messaging") return <MessageCircle className={cls} />;
  if (action.appId === "google_calendar") {
    return <CalendarPlus className={cls} />;
  }
  if (
    action.appId === "gmail" ||
    action.appId === "outlook" ||
    action.appId === "email"
  ) {
    return <Mail className={cls} />;
  }
  if (action.appId === "spotify" || action.appId === "youtube_music") {
    return <Music2 className={cls} />;
  }
  if (action.category === "media") return <Play className={cls} />;
  if (action.category === "navigation") return <MapPin className={cls} />;
  if (action.category === "shopping") return <ShoppingBag className={cls} />;
  return <Smartphone className={cls} />;
}

function isPureNativeOsScheme(uri?: string): uri is string {
  return Boolean(uri && !/^https?:\/\//i.test(uri));
}

export function AppActionCard({
  action,
  onLaunchInstalledApp,
  onInstallApp,
  onUninstallApp,
  onEditAndRun,
}: AppActionCardProps) {
  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editQuery, setEditQuery] = useState(
    action.rawInput?.query || action.rawInput?.destination || ""
  );
  const [editRecipient, setEditRecipient] = useState(
    action.rawInput?.recipient || action.rawInput?.email || ""
  );
  const [editMessage, setEditMessage] = useState(
    action.rawInput?.message || action.copyText || ""
  );

  const anchorTarget = getNativeAnchorTarget();

  const canNativeShare =
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    Boolean(action.shareText || action.copyText);

  const handleCopy = async () => {
    if (!action.copyText) return;
    try {
      await navigator.clipboard.writeText(action.copyText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const handleNativeShare = async () => {
    const text = action.shareText || action.copyText;
    if (!text || typeof navigator.share !== "function") return;
    try {
      await navigator.share({
        title: action.shareTitle || action.appName,
        text,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  const handleDownloadIcs = () => {
    if (!action.icsContent) return;
    downloadLocalTextFile("evento-jarvis.ics", action.icsContent);
  };

  const handleDownloadCustomFile = () => {
    if (
      !action.downloadFilename ||
      typeof action.downloadContent !== "string"
    ) {
      return;
    }
    downloadLocalTextFile(action.downloadFilename, action.downloadContent);
  };

  const isInstallAction = action.actionType === "install_app";
  const isUninstallAction = action.actionType === "uninstall_app";
  const isBlockedUninstalled = action.installStatus === "blocked_uninstalled";
  const isPureSystemAction =
    action.appId === "save_contact" ||
    action.appId === "system_clipboard" ||
    action.appId === "system_share" ||
    action.appId === "system_download";

  const statusText = isInstallAction
    ? "Instalación en dispositivo"
    : isUninstallAction
      ? "Desinstalación en dispositivo"
      : isBlockedUninstalled
        ? "Marcada como desinstalada"
        : action.savedContact
          ? "Guardado en contactos"
          : action.bridgeTriggered
            ? "Ejecutada automáticamente en 2º plano"
            : action.needsTouchToLaunch
              ? "Toca para entrar a la aplicación"
              : "Aplicación del dispositivo";

  return (
    <div className="my-3 rounded-xl border border-zinc-200 bg-zinc-50/80 p-4">
      {/* Header Row */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white">
            {renderAppIcon(action)}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
              <span className="font-semibold text-zinc-900">
                {action.appName}
              </span>
              <span aria-hidden="true">·</span>
              <span>{statusText}</span>
            </div>
            <p className="mt-0.5 text-sm font-medium text-zinc-800">
              {action.summary}
            </p>
          </div>
        </div>
      </div>

      {/* Structured Parameter Preview */}
      {action.metadataPairs &&
        action.metadataPairs.filter((p) => !/^https?:\/\//i.test(p.value))
          .length > 0 && (
          <dl className="mt-3 space-y-1.5 rounded-lg border border-zinc-200/80 bg-white px-3 py-2.5 text-xs">
            {action.metadataPairs
              .filter((p) => !/^https?:\/\//i.test(p.value))
              .map((pair, idx) => (
                <div
                  key={idx}
                  className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2"
                >
                  <dt className="shrink-0 font-semibold text-zinc-500 sm:w-28">
                    {pair.label}:
                  </dt>
                  <dd className="min-w-0 break-words text-zinc-800 whitespace-pre-wrap">
                    {pair.value}
                  </dd>
                </div>
              ))}
          </dl>
        )}

      {/* Inline Quick Parameter Editor & Re-Runner */}
      {isEditing && onEditAndRun && (
        <div className="mt-3 space-y-2 rounded-lg border border-zinc-200 bg-white p-3">
          {(action.category === "messaging" ||
            action.appId === "gmail" ||
            action.appId === "outlook" ||
            action.appId === "email") && (
            <input
              type="text"
              value={editRecipient}
              onChange={(e) => setEditRecipient(e.target.value)}
              placeholder="Destinatario o contacto (opcional)"
              className="w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-900 focus:border-teal-700 focus:outline-none"
            />
          )}
          <input
            type="text"
            value={editQuery}
            onChange={(e) => setEditQuery(e.target.value)}
            placeholder="Parámetro opcional (déjalo vacío para solo abrir la app)..."
            className="w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-900 focus:border-teal-700 focus:outline-none"
          />
          {(action.rawInput?.message || action.copyText) && (
            <textarea
              rows={2}
              value={editMessage}
              onChange={(e) => setEditMessage(e.target.value)}
              placeholder="Mensaje opcional..."
              className="w-full resize-none rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-900 focus:border-teal-700 focus:outline-none"
            />
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setIsEditing(false)}
              className="rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => {
                onEditAndRun({
                  ...(action.rawInput || {
                    appId: action.appId,
                    actionType: action.actionType,
                  }),
                  appId: action.appId,
                  appName: action.appName,
                  recipient: editRecipient || undefined,
                  query: editQuery || undefined,
                  destination:
                    action.category === "navigation"
                      ? editQuery || undefined
                      : undefined,
                  message: editMessage || undefined,
                });
                setIsEditing(false);
              }}
              className="rounded-lg bg-teal-700 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
            >
              Entrar a la aplicación
            </button>
          </div>
        </div>
      )}

      {/* Action Buttons Row — Pure Native OS Protocol Launchers (Zero Web Links) */}
      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        {isInstallAction && (
          <>
            {isPureNativeOsScheme(action.nativeLaunchUri) ? (
              <a
                href={action.nativeLaunchUri}
                target={anchorTarget === "_blank" ? "_blank" : undefined}
                rel={anchorTarget === "_blank" ? "noopener noreferrer" : undefined}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <PackageCheck className="h-3.5 w-3.5" />
                <span>{action.primaryLabel}</span>
              </a>
            ) : (
              <button
                type="button"
                onClick={() => onInstallApp(action.appId, action.appName, true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <PackageCheck className="h-3.5 w-3.5" />
                <span>{action.primaryLabel}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                onLaunchInstalledApp({
                  ...action,
                  actionType: "open",
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Smartphone className="h-3.5 w-3.5 text-teal-700" />
              <span>Abrir {action.appName}</span>
            </button>
          </>
        )}

        {isUninstallAction && (
          <>
            {isPureNativeOsScheme(action.nativeLaunchUri) && (
              <a
                href={action.nativeLaunchUri}
                target={anchorTarget === "_blank" ? "_blank" : undefined}
                rel={anchorTarget === "_blank" ? "noopener noreferrer" : undefined}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{action.primaryLabel}</span>
              </a>
            )}

            {isPureNativeOsScheme(action.secondaryNativeUri) && (
              <a
                href={action.secondaryNativeUri}
                target={anchorTarget === "_blank" ? "_blank" : undefined}
                rel={anchorTarget === "_blank" ? "noopener noreferrer" : undefined}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>{action.secondaryNativeLabel || "Ajustes de app"}</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => onInstallApp(action.appId, action.appName, false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-teal-800 transition-colors hover:bg-teal-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PackageCheck className="h-3.5 w-3.5 text-teal-700" />
              <span>Volver a instalar</span>
            </button>
          </>
        )}

        {isBlockedUninstalled && (
          <button
            type="button"
            onClick={() => onInstallApp(action.appId, action.appName, true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <PackageCheck className="h-3.5 w-3.5" />
            <span>Habilitar y abrir {action.appName}</span>
          </button>
        )}

        {!isInstallAction &&
          !isUninstallAction &&
          !isBlockedUninstalled &&
          !isPureSystemAction && (
            <>
              {isPureNativeOsScheme(action.nativeLaunchUri) ? (
                <a
                  href={action.nativeLaunchUri}
                  target={anchorTarget === "_blank" ? "_blank" : undefined}
                  rel={anchorTarget === "_blank" ? "noopener noreferrer" : undefined}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Smartphone className="h-3.5 w-3.5" />
                  <span>{action.primaryLabel}</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (action.nativeLaunchUri) {
                      launchNativeOsUri(action.nativeLaunchUri);
                    } else {
                      onLaunchInstalledApp(action);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Smartphone className="h-3.5 w-3.5" />
                  <span>{action.primaryLabel}</span>
                </button>
              )}

              {isPureNativeOsScheme(action.secondaryNativeUri) && (
                <a
                  href={action.secondaryNativeUri}
                  target={anchorTarget === "_blank" ? "_blank" : undefined}
                  rel={anchorTarget === "_blank" ? "noopener noreferrer" : undefined}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>
                    {action.secondaryNativeLabel || "Método directo alterno"}
                  </span>
                </a>
              )}

              {onEditAndRun && (
                <button
                  type="button"
                  onClick={() => setIsEditing((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5 text-zinc-500" />
                  <span>Modificar y reejecutar</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onUninstallApp(action.appId, action.appName)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-600 transition-colors hover:bg-red-50 hover:text-red-600 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Desinstalar</span>
              </button>
            </>
          )}

        {action.icsContent && (
          <button
            type="button"
            onClick={handleDownloadIcs}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-teal-700" />
            <span>Guardar .ics</span>
          </button>
        )}

        {action.downloadFilename &&
          typeof action.downloadContent === "string" && (
            <button
              type="button"
              onClick={handleDownloadCustomFile}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{action.primaryLabel}</span>
            </button>
          )}

        {action.copyText && (
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                <span className="text-emerald-700">Texto copiado</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-zinc-500" />
                <span>Copiar texto</span>
              </>
            )}
          </button>
        )}

        {canNativeShare && (
          <button
            type="button"
            onClick={handleNativeShare}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Share2 className="h-3.5 w-3.5 text-teal-700" />
            <span>Compartir en dispositivo</span>
          </button>
        )}
      </div>
    </div>
  );
}
