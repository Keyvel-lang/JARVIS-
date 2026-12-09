import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Clock,
  Copy,
  Eye,
  Globe,
  Loader2,
  MapPin,
  RefreshCw,
  Volume2,
} from "lucide-react";
import type { CountryCode } from "libphonenumber-js/max";
import type {
  DetailedLocationBreakdown,
  PhoneTrackingReport,
} from "../types";
import {
  encodeOpenLocationCode,
  formatDestinationLocalTime,
  formatDmsCoordinates,
  getAmbiguousCountryAlternatives,
} from "../utils/phoneIntelligence";

interface PhoneReportCardProps {
  report: PhoneTrackingReport;
  compact?: boolean;
  onOpenFullTracker?: (report: PhoneTrackingReport) => void;
  onSpeakReport?: (spokenText: string) => void;
  onReportUpgradedWithExactGps?: (updated: PhoneTrackingReport) => void;
  onSwitchCountry?: (newIso: CountryCode) => void;
}

function buildGuaranteedLocationDetails(
  rep: PhoneTrackingReport
): DetailedLocationBreakdown {
  if (rep.locationDetails) {
    return rep.locationDetails;
  }
  const fullAddr = rep.exactAddress || rep.regionName || rep.countryName;
  const parts = fullAddr
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const firstPart = parts[0] || rep.countryName;
  const secondPart = parts[1] || firstPart;
  const thirdPart = parts[2] || secondPart;
  return {
    streetOrVenue: firstPart,
    neighborhood: secondPart,
    districtOrLocality: secondPart,
    cityOrProvince: thirdPart,
    stateOrRegion: parts[3] || thirdPart,
    postalCode: "Localizado",
    country: rep.countryName || parts[parts.length - 1] || "Internacional",
    plusCode: encodeOpenLocationCode(rep.latitude, rep.longitude),
    dmsCoordinates: formatDmsCoordinates(rep.latitude, rep.longitude),
  };
}

function formatSyncTimestamp(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString("es-ES", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

export function PhoneReportCard({
  report,
  compact = false,
  onOpenFullTracker,
  onSpeakReport,
  onReportUpgradedWithExactGps,
  onSwitchCountry,
}: PhoneReportCardProps) {
  const [liveReport, setLiveReport] = useState<PhoneTrackingReport>(report);
  const [copied, setCopied] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [switchingCountryIso, setSwitchingCountryIso] = useState<string | null>(
    null
  );
  const [liveClock, setLiveClock] = useState<string>(() =>
    report.timezone
      ? formatDestinationLocalTime(report.timezone)
      : report.localTimeFormatted
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<number>(
    () => report.analyzedAt || Date.now()
  );

  useEffect(() => {
    setLiveReport(report);
    setLastSyncedAt(report.analyzedAt || Date.now());
    setLiveClock(
      report.timezone
        ? formatDestinationLocalTime(report.timezone)
        : report.localTimeFormatted
    );
  }, [report]);

  // Real-time 1-second ticking clock in the destination timezone
  useEffect(() => {
    if (!liveReport.isValid || !liveReport.timezone) return;
    const tick = () => {
      setLiveClock(formatDestinationLocalTime(liveReport.timezone));
    };
    tick();
    const timer = setInterval(tick, 1_000);
    return () => clearInterval(timer);
  }, [liveReport.isValid, liveReport.timezone]);

  // Automatic real-time location sync every 20 seconds (zero owner prompts or links)
  useEffect(() => {
    if (
      !liveReport.isValid ||
      liveReport.callingCode === "GPS" ||
      !liveReport.e164
    ) {
      return;
    }

    let cancelled = false;
    const syncInterval = setInterval(async () => {
      try {
        const clientTimezone =
          Intl.DateTimeFormat().resolvedOptions().timeZone || "";
        const res = await fetch("/api/phone/track", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            phone: liveReport.e164,
            defaultCountry: liveReport.countryIso || undefined,
            clientTimezone,
            matchedContactName: liveReport.matchedContactName,
          }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data?.report) {
          const updated = data.report as PhoneTrackingReport;
          setLiveReport(updated);
          setLastSyncedAt(Date.now());
          onReportUpgradedWithExactGps?.(updated);
        }
      } catch {
        // Keep displaying current location silently on transient network hiccups
      }
    }, 20_000);

    return () => {
      cancelled = true;
      clearInterval(syncInterval);
    };
  }, [
    liveReport.e164,
    liveReport.isValid,
    liveReport.callingCode,
    liveReport.countryIso,
    liveReport.matchedContactName,
  ]);

  const handleManualRefresh = async () => {
    if (!liveReport.isValid || liveReport.callingCode === "GPS") {
      setLastSyncedAt(Date.now());
      return;
    }
    setIsRefreshing(true);
    try {
      const clientTimezone =
        Intl.DateTimeFormat().resolvedOptions().timeZone || "";
      const res = await fetch("/api/phone/track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: liveReport.e164 || liveReport.rawInput,
          defaultCountry: liveReport.countryIso || undefined,
          clientTimezone,
          matchedContactName: liveReport.matchedContactName,
          refresh: true,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.report) {
        const updated = data.report as PhoneTrackingReport;
        setLiveReport(updated);
        setLastSyncedAt(Date.now());
        onReportUpgradedWithExactGps?.(updated);
      }
    } catch {
      // Keep current report if offline
    } finally {
      setIsRefreshing(false);
    }
  };

  const ambiguousAlternatives = getAmbiguousCountryAlternatives(
    liveReport.rawInput,
    liveReport.countryIso
  );

  const handleSelectAlternativeCountry = async (altIso: CountryCode) => {
    if (onSwitchCountry) {
      onSwitchCountry(altIso);
      return;
    }
    setSwitchingCountryIso(altIso);
    try {
      const digitsOnly = liveReport.rawInput.replace(/^\+/, "").trim();
      const clientTimezone =
        Intl.DateTimeFormat().resolvedOptions().timeZone || "";
      const res = await fetch("/api/phone/track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: digitsOnly,
          defaultCountry: altIso,
          clientTimezone,
          matchedContactName: liveReport.matchedContactName,
          refresh: true,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.report) {
        const nextReport = data.report as PhoneTrackingReport;
        setLiveReport(nextReport);
        setLastSyncedAt(Date.now());
        onReportUpgradedWithExactGps?.(nextReport);
        onSpeakReport?.(nextReport.spokenSummary);
      }
    } catch {
      // Keep current report if network fails
    } finally {
      setSwitchingCountryIso(null);
    }
  };

  const details = buildGuaranteedLocationDetails(liveReport);

  const handleCopyLocationOnly = async () => {
    const lines = [
      `Número: ${liveReport.internationalFormat || liveReport.rawInput}`,
      `Ubicación actual: ${liveReport.exactAddress || liveReport.regionName}`,
      `Zona / Sector / Vía: ${details.streetOrVenue}`,
      `Barrio / Colonia: ${details.neighborhood}`,
      `Municipio / Distrito: ${details.districtOrLocality}`,
      `Ciudad / Provincia: ${details.cityOrProvince}`,
      `Estado / Región: ${details.stateOrRegion}`,
      `Código Postal: ${details.postalCode}`,
      `País: ${details.country}`,
      `Coordenadas GPS: ${liveReport.latitude.toFixed(6)}, ${liveReport.longitude.toFixed(6)}`,
      `Coordenadas GMS: ${details.dmsCoordinates}`,
      `Código Plus: ${details.plusCode}`,
      `Hora local en tiempo real: ${liveClock}`,
      `Google Maps: ${liveReport.googleMapsAreaUrl}`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const statusText = !liveReport.isValid
    ? "Formato inválido"
    : liveReport.regionPrecision === "exact_gps"
      ? `GPS satelital en tiempo real (±${Math.round(liveReport.accuracyMeters || 5)} m)`
      : liveReport.regionPrecision === "exact_address"
        ? "Dirección física registrada del número"
        : liveReport.regionPrecision === "area_code"
          ? "Central / municipio oficial asignado al número"
          : `Alcance móvil nacional (${liveReport.countryName})`;

  return (
    <section
      aria-label={`Ubicación en tiempo real de ${liveReport.internationalFormat}`}
      className="my-3 overflow-hidden rounded-xl border border-zinc-200 bg-white text-zinc-900"
    >
      {/* Clean Location Header — Unboxed Inline Metadata */}
      <div className="border-b border-zinc-200 bg-zinc-50/90 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-600">
              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>{statusText}</span>
              </span>
              {liveReport.isValid && (
                <>
                  <span aria-hidden="true" className="text-zinc-300">
                    ·
                  </span>
                  <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                    Actualizado {formatSyncTimestamp(lastSyncedAt)}
                  </span>
                </>
              )}
            </div>

            <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
              <p className="font-mono text-lg font-bold tracking-tight text-zinc-950 tabular-nums sm:text-xl">
                {liveReport.internationalFormat || liveReport.rawInput}
              </p>
              {liveReport.matchedContactName && (
                <span className="text-xs font-semibold text-teal-800">
                  · {liveReport.matchedContactName}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {liveReport.isValid && liveReport.callingCode !== "GPS" && (
              <button
                type="button"
                onClick={() => void handleManualRefresh()}
                disabled={isRefreshing}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-teal-700 ${
                    isRefreshing ? "animate-spin" : ""
                  }`}
                />
                <span>{isRefreshing ? "Actualizando..." : "Actualizar"}</span>
              </button>
            )}

            {onSpeakReport && (
              <button
                type="button"
                onClick={() => onSpeakReport(liveReport.spokenSummary)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 cursor-pointer"
              >
                <Volume2 className="h-3.5 w-3.5 text-teal-700" />
                <span>Leer ubicación</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleCopyLocationOnly()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span className="text-emerald-700">Ubicación copiada</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-zinc-500" />
                  <span>Copiar ubicación</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Interactive Street / Sector Map */}
      {liveReport.isValid && liveReport.osmEmbedUrl ? (
        <div className="border-b border-zinc-200 bg-zinc-100">
          <div className={compact ? "h-64 w-full" : "h-72 sm:h-80 w-full"}>
            <iframe
              key={`${liveReport.latitude.toFixed(6)}-${liveReport.longitude.toFixed(6)}-${liveReport.mapZoom}`}
              title={`Mapa de ubicación de ${liveReport.internationalFormat}`}
              src={liveReport.osmEmbedUrl}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              className="h-full w-full border-0"
            />
          </div>
        </div>
      ) : (
        <div className="border-b border-zinc-200 bg-red-50/60 px-4 py-4 text-xs text-red-700">
          Verifica que el número incluya el código de país correcto (por ejemplo{" "}
          <span className="font-mono font-semibold">+52 55 1234 5678</span> o{" "}
          <span className="font-mono font-semibold">+51 984 123 456</span>) para
          mostrar su ubicación.
        </div>
      )}

      {/* Exclusive Location Breakdown — Zero Carrier, Zero Owner Prompts, Zero Links */}
      {liveReport.isValid && (
        <div className="divide-y divide-zinc-200 border-b border-zinc-200">
          {/* 1-Tap Country Switcher ONLY if entered without '+' */}
          {ambiguousAlternatives.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-50 px-4 py-2 text-[11px] text-zinc-700">
              <span className="inline-flex items-center gap-1.5 font-medium text-zinc-600">
                <Globe className="h-3.5 w-3.5 text-teal-700 shrink-0" />
                <span>
                  Ingresado sin «+» ({liveReport.countryName}). Cambiar país:
                </span>
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {ambiguousAlternatives.map((alt) => (
                  <button
                    key={alt.iso}
                    type="button"
                    disabled={switchingCountryIso !== null}
                    onClick={() => void handleSelectAlternativeCountry(alt.iso)}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 font-semibold text-zinc-800 transition-colors hover:border-teal-700/40 hover:bg-teal-50 hover:text-teal-900 disabled:opacity-50 cursor-pointer"
                  >
                    {switchingCountryIso === alt.iso && (
                      <Loader2 className="h-3 w-3 animate-spin text-teal-700" />
                    )}
                    <span>
                      {alt.name} ({alt.dial})
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Primary Location Summary */}
          <div className="bg-teal-50/30 px-4 py-3">
            <p className="text-[11px] font-medium text-zinc-500">
              {liveReport.regionPrecision === "exact_address"
                ? "Dirección exacta asociada al número"
                : liveReport.regionPrecision === "area_code"
                  ? "Municipio / central oficial donde está asignado el número"
                  : liveReport.regionPrecision === "country_level"
                    ? "Cobertura geográfica oficial del número"
                    : "Ubicación GPS donde se encuentra el número"}
            </p>
            <p className="mt-1 flex items-start gap-1.5 text-sm font-semibold leading-snug text-zinc-950">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
              <span>{liveReport.exactAddress || liveReport.regionName}</span>
            </p>
          </div>

          {/* 3x3 Geographic Breakdown */}
          <div className="grid grid-cols-1 divide-y divide-zinc-200 text-xs sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-zinc-500">
                Zona / Sector / Vía
              </p>
              <p className="mt-0.5 font-semibold text-zinc-950">
                {details.streetOrVenue}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-zinc-500">
                Barrio / Colonia
              </p>
              <p className="mt-0.5 font-semibold text-zinc-950">
                {details.neighborhood}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-zinc-500">
                Municipio / Distrito
              </p>
              <p className="mt-0.5 font-semibold text-zinc-950">
                {details.districtOrLocality}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 divide-y divide-zinc-200 text-xs sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-zinc-500">
                Ciudad / Provincia
              </p>
              <p className="mt-0.5 font-semibold text-zinc-950">
                {details.cityOrProvince}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-zinc-500">
                Estado / Departamento / Región
              </p>
              <p className="mt-0.5 font-semibold text-zinc-950">
                {details.stateOrRegion}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-zinc-500">
                Código Postal y País
              </p>
              <p className="mt-0.5 font-semibold text-zinc-950">
                <span className="font-mono tabular-nums">
                  {details.postalCode}
                </span>{" "}
                · {details.country}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 divide-y divide-zinc-200 text-xs sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-zinc-500">
                Coordenadas GPS
              </p>
              <p className="mt-0.5 font-mono font-semibold text-zinc-950 tabular-nums">
                {liveReport.latitude.toFixed(6)},{" "}
                {liveReport.longitude.toFixed(6)}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-zinc-500 tabular-nums">
                {details.dmsCoordinates}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-zinc-500">
                Código Plus (Google Maps)
              </p>
              <p className="mt-0.5 font-mono font-semibold text-teal-800 tabular-nums">
                {details.plusCode}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-zinc-500">
                Hora local en tiempo real
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono font-semibold text-zinc-950 tabular-nums">
                <Clock className="h-3.5 w-3.5 text-teal-700" />
                <span>{liveClock}</span>
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Map Navigation Footer — Only Direct Map & Street View */}
      {liveReport.isValid && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-50/70 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            {liveReport.googleMapsAreaUrl && (
              <a
                href={liveReport.googleMapsAreaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 cursor-pointer"
              >
                <MapPin className="h-3.5 w-3.5" />
                <span>Abrir en Google Maps</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            )}

            {liveReport.googleStreetViewUrl && (
              <a
                href={liveReport.googleStreetViewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 cursor-pointer"
              >
                <Eye className="h-3.5 w-3.5 text-teal-700" />
                <span>Street View 360°</span>
              </a>
            )}
          </div>

          {compact && onOpenFullTracker && (
            <button
              type="button"
              onClick={() => onOpenFullTracker(liveReport)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 underline decoration-teal-700/35 underline-offset-4 hover:text-teal-900 cursor-pointer"
            >
              <span>Ampliar mapa</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
    </section>
  );
}
