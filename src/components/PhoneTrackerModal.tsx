import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Crosshair,
  Download,
  History,
  Loader2,
  LocateFixed,
  Radar,
  Search,
  Square,
  Trash2,
  X,
} from "lucide-react";
import type { CountryCode } from "libphonenumber-js/max";
import type { PhoneTrackingReport, QuickContact } from "../types";
import {
  COUNTRY_SELECTOR_OPTIONS,
  analyzePhoneNumberDeterministically,
  detectUserDefaultCountry,
} from "../utils/phoneIntelligence";
import { acquireBestGpsPosition } from "../utils/highPrecisionGps";
import { PhoneReportCard } from "./PhoneReportCard";

const STORAGE_PHONE_HISTORY_KEY = "jarvis_phone_tracker_history_v3";

function loadPhoneLookupHistory(): PhoneTrackingReport[] {
  try {
    const raw = localStorage.getItem(STORAGE_PHONE_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PhoneTrackingReport[];
    return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
  } catch {
    return [];
  }
}

function savePhoneLookupHistory(items: PhoneTrackingReport[]): void {
  try {
    localStorage.setItem(
      STORAGE_PHONE_HISTORY_KEY,
      JSON.stringify(items.slice(0, 12))
    );
  } catch {
    // Ignore storage quota issues
  }
}

interface PhoneTrackerModalProps {
  initialReport?: PhoneTrackingReport | null;
  initialTab?: "lookup" | "self_gps";
  quickContacts: QuickContact[];
  isAppInstalled?: boolean;
  onOpenInstallModal?: () => void;
  onSpeakText: (text: string) => void;
  onSendToChat?: (promptText: string) => void;
  onClose: () => void;
}

export function PhoneTrackerModal({
  initialReport,
  initialTab = "lookup",
  quickContacts,
  isAppInstalled = false,
  onOpenInstallModal,
  onSpeakText,
  onClose,
}: PhoneTrackerModalProps) {
  const [activeTab, setActiveTab] = useState<"lookup" | "self_gps">(initialTab);
  const [phoneInput, setPhoneInput] = useState<string>(
    initialReport?.internationalFormat || ""
  );
  const [defaultCountry, setDefaultCountry] = useState<CountryCode>(
    () =>
      (initialReport?.countryIso as CountryCode) || detectUserDefaultCountry()
  );
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [currentReport, setCurrentReport] =
    useState<PhoneTrackingReport | null>(initialReport || null);
  const [history, setHistory] = useState<PhoneTrackingReport[]>(
    loadPhoneLookupHistory
  );

  // Optional Self Device GPS State
  const [isWatchingSelfGps, setIsWatchingSelfGps] = useState(false);
  const [isAcquiringSelfGps, setIsAcquiringSelfGps] = useState(false);
  const [selfGpsLockAcc, setSelfGpsLockAcc] = useState<number | null>(null);
  const [selfGpsError, setSelfGpsError] = useState<string | null>(null);
  const [selfGpsReport, setSelfGpsReport] =
    useState<PhoneTrackingReport | null>(null);
  const selfWatchIdRef = useRef<number | null>(null);
  const selfBestAccRef = useRef<number>(Infinity);
  const selfHasSpokenRef = useRef(false);

  useEffect(() => {
    if (initialReport) {
      setCurrentReport(initialReport);
      setPhoneInput(
        initialReport.internationalFormat || initialReport.rawInput
      );
      if (initialReport.countryIso && initialReport.countryIso.length === 2) {
        setDefaultCountry(initialReport.countryIso as CountryCode);
      }
    }
  }, [initialReport]);

  useEffect(() => {
    return () => {
      if (selfWatchIdRef.current !== null && "geolocation" in navigator) {
        navigator.geolocation.clearWatch(selfWatchIdRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (activeTab === "self_gps" && !selfGpsReport && !isAcquiringSelfGps) {
      void startSelfExactGps(false);
    }
  }, [activeTab]);

  const stopSelfExactGps = () => {
    if (selfWatchIdRef.current !== null && "geolocation" in navigator) {
      navigator.geolocation.clearWatch(selfWatchIdRef.current);
      selfWatchIdRef.current = null;
    }
    setIsWatchingSelfGps(false);
    setIsAcquiringSelfGps(false);
  };

  const resolveSelfCoordsToExactReport = async (
    pos: GeolocationPosition,
    shouldSpeak: boolean
  ) => {
    try {
      const res = await fetch("/api/phone/reverse-geocode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyMeters: pos.coords.accuracy,
          label: "Mi ubicación GPS actual",
        }),
      });
      const data = await res.json();
      if (res.ok && data?.report) {
        const rep = data.report as PhoneTrackingReport;
        setSelfGpsReport(rep);
        if (shouldSpeak && !selfHasSpokenRef.current) {
          selfHasSpokenRef.current = true;
          onSpeakText(rep.spokenSummary);
        }
      }
    } catch {
      // Ignore offline error
    }
  };

  const startSelfExactGps = async (speakOnFirstFix = true) => {
    if (!("geolocation" in navigator)) {
      setSelfGpsError(
        "Tu navegador no expone API de geolocalización GPS en este entorno."
      );
      return;
    }

    setSelfGpsError(null);
    setIsAcquiringSelfGps(true);
    setSelfGpsLockAcc(null);
    selfBestAccRef.current = Infinity;
    selfHasSpokenRef.current = false;

    try {
      const pos = await acquireBestGpsPosition({
        targetAccuracyMeters: 15,
        refinementWindowMs: 4_500,
        timeoutMs: 15_000,
        onBetterFix: (candidatePos) => {
          if (Number.isFinite(candidatePos.coords.accuracy)) {
            setSelfGpsLockAcc(Math.round(candidatePos.coords.accuracy));
          }
        },
      });

      selfBestAccRef.current = pos.coords.accuracy || 15;
      setIsAcquiringSelfGps(false);
      setSelfGpsLockAcc(null);
      setIsWatchingSelfGps(true);
      await resolveSelfCoordsToExactReport(pos, speakOnFirstFix);

      if (selfWatchIdRef.current !== null) {
        navigator.geolocation.clearWatch(selfWatchIdRef.current);
      }
      selfWatchIdRef.current = navigator.geolocation.watchPosition(
        (nextPos) => {
          const acc = nextPos.coords.accuracy || 9999;
          if (acc <= Math.max(45, selfBestAccRef.current * 1.4)) {
            if (acc < selfBestAccRef.current) {
              selfBestAccRef.current = acc;
            }
            void resolveSelfCoordsToExactReport(nextPos, false);
          }
        },
        () => {},
        {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: 15_000,
        }
      );
    } catch (err) {
      setIsAcquiringSelfGps(false);
      setSelfGpsLockAcc(null);
      setIsWatchingSelfGps(false);
      const code = (err as GeolocationPositionError | undefined)?.code;
      if (code === 1) {
        setSelfGpsError(
          "Autoriza el permiso de Ubicación en tu navegador para ver el GPS de este dispositivo."
        );
      } else {
        setSelfGpsError(
          "No se pudo fijar la señal satelital. Activa el GPS de alta precisión del dispositivo."
        );
      }
    }
  };

  const findMatchingSavedContact = (e164: string): string | undefined => {
    const targetDigits = e164.replace(/\D/g, "");
    if (!targetDigits || targetDigits.length < 7) return undefined;
    const tail = targetDigits.slice(-9);
    const match = quickContacts.find((c) => {
      const cDigits = (c.phone || "").replace(/\D/g, "");
      return (
        cDigits.length >= 7 &&
        (cDigits === targetDigits || cDigits.endsWith(tail))
      );
    });
    return match?.name;
  };

  const handleRunLookup = async (
    e?: FormEvent,
    overrideNumber?: string,
    overrideCountry?: CountryCode
  ) => {
    e?.preventDefault();
    const raw = (overrideNumber ?? phoneInput).trim();
    if (!raw) {
      setErrorMsg("Ingresa el número telefónico para mostrar su ubicación.");
      return;
    }

    const effectiveCountry = overrideCountry || defaultCountry;
    setErrorMsg(null);
    setIsLoading(true);

    const instantLocal = analyzePhoneNumberDeterministically(
      raw,
      effectiveCountry
    );
    if (
      instantLocal.isValid &&
      instantLocal.countryIso &&
      instantLocal.countryIso.length === 2
    ) {
      setDefaultCountry(instantLocal.countryIso as CountryCode);
    }
    const matchedName = findMatchingSavedContact(instantLocal.e164);
    if (matchedName) {
      instantLocal.matchedContactName = matchedName;
    }
    setCurrentReport(instantLocal);

    if (!instantLocal.isValid) {
      setIsLoading(false);
      return;
    }

    try {
      const clientTimezone =
        Intl.DateTimeFormat().resolvedOptions().timeZone || "";
      const res = await fetch("/api/phone/track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: raw,
          defaultCountry:
            overrideCountry || instantLocal.countryIso || effectiveCountry,
          clientTimezone,
          matchedContactName: matchedName,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.report) {
        throw new Error(
          data?.error || "No se pudo consultar la ubicación en tiempo real."
        );
      }

      const fullReport = data.report as PhoneTrackingReport;
      setCurrentReport(fullReport);
      if (fullReport.countryIso && fullReport.countryIso.length === 2) {
        setDefaultCountry(fullReport.countryIso as CountryCode);
      }

      const updatedHistory = [
        fullReport,
        ...history.filter((h) => h.e164 !== fullReport.e164),
      ].slice(0, 12);
      setHistory(updatedHistory);
      savePhoneLookupHistory(updatedHistory);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Mostrando ubicación base mientras se completa la verificación."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleClearHistory = () => {
    setHistory([]);
    savePhoneLookupHistory([]);
  };

  const contactsWithPhone = quickContacts.filter(
    (c) => (c.phone || "").replace(/\D/g, "").length >= 7
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/45 p-3 sm:p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="phone-tracker-modal-title"
    >
      <div className="flex max-h-[93vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-zinc-200 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Radar className="h-4 w-4 text-teal-700 shrink-0" />
              <h2
                id="phone-tracker-modal-title"
                className="font-display text-base sm:text-lg font-bold tracking-tight text-zinc-950"
              >
                Ubicación en Tiempo Real del Número
              </h2>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-zinc-600">
              Visualización directa del mapa, sector, barrio, municipio, código
              postal y coordenadas GPS donde se encuentra el número.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              stopSelfExactGps();
              onClose();
            }}
            aria-label="Cerrar localizador"
            className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Clean 2-Tab Mode Switch (Zero Remote Beacon / Link Sharing Tab) */}
        <div className="border-b border-zinc-200 bg-zinc-50/80 px-5 py-2.5 sm:px-6 overflow-x-auto">
          <div
            className="inline-flex rounded-lg border border-zinc-200 bg-white p-0.5 min-w-max"
            role="tablist"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "lookup"}
              onClick={() => setActiveTab("lookup")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === "lookup"
                  ? "bg-teal-700 text-white"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              <Search className="h-3.5 w-3.5" />
              <span>Ubicación del número</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "self_gps"}
              onClick={() => setActiveTab("self_gps")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === "self_gps"
                  ? "bg-teal-700 text-white"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              <LocateFixed className="h-3.5 w-3.5" />
              <span>Mi GPS actual</span>
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
          {activeTab === "lookup" && (
            <>
              <form onSubmit={handleRunLookup} className="space-y-3">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                  <div className="sm:col-span-4">
                    <label
                      htmlFor="tracker-country-select"
                      className="mb-1 block text-[11px] font-semibold text-zinc-600"
                    >
                      País del número
                    </label>
                    <select
                      id="tracker-country-select"
                      value={defaultCountry}
                      onChange={(e) => {
                        const nextIso = e.target.value as CountryCode;
                        setDefaultCountry(nextIso);
                        const trimmed = phoneInput.trim();
                        if (
                          trimmed &&
                          !/^(?:\+|00)/.test(trimmed) &&
                          trimmed.replace(/\D/g, "").length >= 7
                        ) {
                          void handleRunLookup(undefined, trimmed, nextIso);
                        }
                      }}
                      className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-xs font-medium text-zinc-900 focus:border-teal-700 focus:outline-none"
                    >
                      {COUNTRY_SELECTOR_OPTIONS.map((opt) => (
                        <option key={opt.iso} value={opt.iso}>
                          {opt.name} ({opt.dial})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-8">
                    <label
                      htmlFor="tracker-phone-input"
                      className="mb-1 block text-[11px] font-semibold text-zinc-600"
                    >
                      Número de teléfono
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="tracker-phone-input"
                        type="tel"
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(e.target.value)}
                        placeholder="Ej. +52 55 5870 1234, +1 619 420 5555, +57 310 123 4567, +51 984 123 456"
                        className="min-w-0 flex-1 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 font-mono text-sm text-zinc-950 tabular-nums placeholder:font-sans placeholder:text-xs placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={isLoading || !phoneInput.trim()}
                        className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isLoading ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Localizando...</span>
                          </>
                        ) : (
                          <>
                            <Crosshair className="h-3.5 w-3.5" />
                            <span>Ver ubicación</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {contactsWithPhone.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                    <span className="font-medium text-zinc-500">
                      Tus contactos:
                    </span>
                    {contactsWithPhone.slice(0, 6).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setPhoneInput(c.phone || "");
                          void handleRunLookup(undefined, c.phone || "");
                        }}
                        className="rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 font-medium text-zinc-800 hover:bg-teal-50 hover:border-teal-700/30 cursor-pointer"
                      >
                        {c.name} ({c.phone})
                      </button>
                    ))}
                  </div>
                )}
              </form>

              {errorMsg && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  {errorMsg}
                </div>
              )}

              {currentReport && (
                <div>
                  {isLoading && (
                    <div className="mb-2 flex items-center gap-2 text-xs text-teal-800">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" />
                      <span>
                        Verificando sector, municipio, código postal y
                        coordenadas exactas del número...
                      </span>
                    </div>
                  )}
                  <PhoneReportCard
                    report={currentReport}
                    onSpeakReport={(spoken) => onSpeakText(spoken)}
                    onSwitchCountry={(newIso) => {
                      setDefaultCountry(newIso);
                      const rawDigits = currentReport.rawInput
                        .replace(/^\+/, "")
                        .trim();
                      setPhoneInput(rawDigits);
                      void handleRunLookup(undefined, rawDigits, newIso);
                    }}
                    onReportUpgradedWithExactGps={(upgraded) => {
                      setCurrentReport(upgraded);
                      const updatedHist = [
                        upgraded,
                        ...history.filter((h) => h.e164 !== upgraded.e164),
                      ].slice(0, 12);
                      setHistory(updatedHist);
                      savePhoneLookupHistory(updatedHist);
                    }}
                  />
                </div>
              )}

              {history.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700">
                      <History className="h-3.5 w-3.5 text-zinc-400" />
                      <span>Ubicaciones recientes</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleClearHistory}
                      className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Limpiar</span>
                    </button>
                  </div>

                  <div className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white">
                    {history.map((item) => (
                      <button
                        key={item.e164}
                        type="button"
                        onClick={() => {
                          const targetNum = item.e164 || item.internationalFormat;
                          setPhoneInput(item.internationalFormat);
                          void handleRunLookup(
                            undefined,
                            targetNum,
                            (item.countryIso as CountryCode) || undefined
                          );
                        }}
                        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-zinc-50 cursor-pointer"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-mono font-semibold text-zinc-950 tabular-nums">
                            {item.internationalFormat}
                          </span>
                          <span className="mx-2 text-zinc-300">·</span>
                          <span className="text-zinc-600">
                            {item.exactAddress || item.regionName}
                          </span>
                        </div>
                        <span className="shrink-0 text-[11px] text-teal-700 font-medium">
                          Ver mapa
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {activeTab === "self_gps" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-zinc-50/80 p-4">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-zinc-950">
                    Ubicación GPS actual de este equipo
                  </h3>
                  <p className="mt-0.5 text-xs text-zinc-600">
                    Calle exacta y coordenadas satelitales en tiempo real.
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {isWatchingSelfGps ? (
                    <button
                      type="button"
                      onClick={stopSelfExactGps}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                    >
                      <Square className="h-3 w-3 fill-current text-red-600" />
                      <span>Pausar GPS</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void startSelfExactGps(true)}
                      disabled={isAcquiringSelfGps}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                    >
                      {isAcquiringSelfGps ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>
                            {selfGpsLockAcc
                              ? `Afinando GPS (±${selfGpsLockAcc} m)...`
                              : "Fijando satélites..."}
                          </span>
                        </>
                      ) : (
                        <>
                          <LocateFixed className="h-3.5 w-3.5" />
                          <span>Obtener mi ubicación</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>

              {selfGpsError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
                  {selfGpsError}
                </div>
              )}

              {isAcquiringSelfGps && !selfGpsReport && (
                <div className="flex items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white py-10 text-xs text-zinc-700">
                  <Loader2 className="h-4 w-4 animate-spin text-teal-700" />
                  <span>
                    {selfGpsLockAcc
                      ? `Afinando precisión satelital GNSS (±${selfGpsLockAcc} m)...`
                      : "Resolviendo calle y coordenada GPS satelital..."}
                  </span>
                </div>
              )}

              {selfGpsReport && (
                <PhoneReportCard
                  report={selfGpsReport}
                  onSpeakReport={(spoken) => onSpeakText(spoken)}
                />
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-zinc-50 px-5 py-3 sm:px-6">
          <span className="text-[11px] text-zinc-500">
            Ubicación en tiempo real del número · Coordenadas GPS, municipio, CP y Plus Code
          </span>
          <div className="flex items-center gap-2">
            {!isAppInstalled && onOpenInstallModal && (
              <button
                type="button"
                onClick={() => {
                  stopSelfExactGps();
                  onClose();
                  onOpenInstallModal();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Instalar como App</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                stopSelfExactGps();
                onClose();
              }}
              className="rounded-lg border border-zinc-200 bg-white px-4 py-1.5 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-100 cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
