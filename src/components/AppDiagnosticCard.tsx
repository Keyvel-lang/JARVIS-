import { useState } from "react";
import {
  Activity,
  Grid,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import {
  type AppDiagnosticEntry,
  type AppDiagnosticReport,
} from "../types";
import { getNativeAnchorTarget } from "../utils/nativeAppLauncher";

interface AppDiagnosticCardProps {
  report: AppDiagnosticReport;
  onVerifyAndOpenEntry: (entry: AppDiagnosticEntry, viaAnchor: boolean) => void;
  onRerunDiagnostic: () => void;
  onOpenAppsHub: () => void;
}

function formatPlatformName(platform: string): string {
  if (platform === "android") return "Android";
  if (platform === "ios") return "iPhone / iPad";
  if (platform === "windows") return "Windows";
  if (platform === "mac") return "macOS";
  return "Web / Escritorio";
}

function statusLabel(status: AppDiagnosticEntry["status"]): string {
  if (status === "verified") return "Verificada en dispositivo";
  if (status === "ready") return "Lista para probar y abrir";
  if (status === "not_found") return "No detectada en la última prueba";
  return "Marcada como desinstalada";
}

function statusToneClass(status: AppDiagnosticEntry["status"]): string {
  if (status === "verified") return "text-emerald-700 font-semibold";
  if (status === "not_found") return "text-amber-700 font-medium";
  if (status === "uninstalled") return "text-zinc-400";
  return "text-zinc-600";
}

export function AppDiagnosticCard({
  report,
  onVerifyAndOpenEntry,
  onRerunDiagnostic,
  onOpenAppsHub,
}: AppDiagnosticCardProps) {
  const [showAll, setShowAll] = useState(false);
  const anchorTarget = getNativeAnchorTarget();
  const visibleEntries = showAll
    ? report.entries
    : report.entries.slice(0, 8);

  return (
    <div className="my-3 rounded-xl border border-zinc-200 bg-zinc-50/80 p-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white">
            <Activity className="h-4 w-4 text-teal-700" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-zinc-950">
              Diagnóstico de aplicaciones instaladas
            </h3>
            <p className="text-xs text-zinc-500 tabular-nums">
              {formatPlatformName(report.platform)} ·{" "}
              {report.bridgeConfigured
                ? "Puente 2º plano activo"
                : "Apertura nativa directa"}
              {report.relatedApiAppsCount > 0
                ? ` · ${report.relatedApiAppsCount} detectada(s) por API nativa`
                : ""}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRerunDiagnostic}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5 text-teal-700" />
            <span>Reescanear</span>
          </button>
          <button
            type="button"
            onClick={onOpenAppsHub}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 cursor-pointer"
          >
            <Grid className="h-3.5 w-3.5 text-zinc-600" />
            <span>Panel de apps</span>
          </button>
        </div>
      </div>

      {/* Diagnostic Metrics */}
      <div className="mt-3 grid grid-cols-3 gap-2">
        <div className="rounded-lg border border-zinc-200/80 bg-white px-3 py-2">
          <p className="text-[11px] font-medium text-zinc-500">Verificadas</p>
          <p className="mt-0.5 text-base font-bold text-emerald-700 tabular-nums">
            {report.verifiedCount}
          </p>
        </div>
        <div className="rounded-lg border border-zinc-200/80 bg-white px-3 py-2">
          <p className="text-[11px] font-medium text-zinc-500">
            Listas en dispositivo
          </p>
          <p className="mt-0.5 text-base font-bold text-zinc-900 tabular-nums">
            {report.readyCount}
          </p>
        </div>
        <div className="rounded-lg border border-zinc-200/80 bg-white px-3 py-2">
          <p className="text-[11px] font-medium text-zinc-500">No detectadas</p>
          <p className="mt-0.5 text-base font-bold text-amber-700 tabular-nums">
            {report.notFoundCount}
          </p>
        </div>
      </div>

      {report.autoOpenTargetAppName && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-teal-700/25 bg-teal-50/60 px-3 py-2 text-xs font-medium text-teal-950">
          <ShieldCheck className="h-4 w-4 shrink-0 text-teal-700" />
          <span>
            Aplicación seleccionada tras el diagnóstico:{" "}
            <strong>{report.autoOpenTargetAppName}</strong>
          </span>
        </div>
      )}

      {/* Scanned Apps List */}
      <div className="mt-3 divide-y divide-zinc-200/80 rounded-lg border border-zinc-200 bg-white">
        {visibleEntries.map((entry) => {
          const isNative = Boolean(
            entry.nativeLaunchUri &&
              !/^https?:\/\//i.test(entry.nativeLaunchUri)
          );

          return (
            <div
              key={entry.appId}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-xs font-semibold text-zinc-950">
                    {entry.appName}
                  </span>
                  {entry.androidPackage && (
                    <span className="font-mono text-[10px] text-zinc-400">
                      {entry.androidPackage}
                    </span>
                  )}
                </div>
                <p className={`text-[11px] ${statusToneClass(entry.status)}`}>
                  {statusLabel(entry.status)}
                </p>
              </div>

              {entry.status !== "uninstalled" &&
                (isNative && entry.nativeLaunchUri ? (
                  <a
                    href={entry.nativeLaunchUri}
                    target={anchorTarget === "_blank" ? "_blank" : undefined}
                    rel={
                      anchorTarget === "_blank"
                        ? "noopener noreferrer"
                        : undefined
                    }
                    onClick={() => onVerifyAndOpenEntry(entry, true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    <span>
                      {entry.status === "verified" ? "Abrir" : "Probar y abrir"}
                    </span>
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => onVerifyAndOpenEntry(entry, false)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    <span>
                      {entry.status === "verified" ? "Abrir" : "Probar y abrir"}
                    </span>
                  </button>
                ))}
            </div>
          );
        })}
      </div>

      {report.entries.length > 8 && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="mt-2.5 text-xs font-medium text-teal-700 hover:text-teal-800 cursor-pointer"
        >
          {showAll
            ? "Mostrar resumen"
            : `Mostrar todas las aplicaciones (${report.entries.length})`}
        </button>
      )}
    </div>
  );
}
