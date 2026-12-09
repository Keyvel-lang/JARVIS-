import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  Loader2,
  LocateFixed,
  MapPin,
  Radar,
  Square,
  X,
} from "lucide-react";
import type { LiveGpsFix } from "../types";
import { acquireBestGpsPosition } from "../utils/highPrecisionGps";

interface LiveLocateBeaconModalProps {
  sessionId: string;
  onClose: () => void;
}

export function LiveLocateBeaconModal({
  sessionId,
  onClose,
}: LiveLocateBeaconModalProps) {
  const [targetLabel, setTargetLabel] = useState<string>("");
  const [isTransmitting, setIsTransmitting] = useState(false);
  const [isRequesting, setIsRequesting] = useState(false);
  const [lockProgressAcc, setLockProgressAcc] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [latestFix, setLatestFix] = useState<LiveGpsFix | null>(null);
  const [pingCount, setPingCount] = useState(0);
  const watchIdRef = useRef<number | null>(null);
  const bestAccRef = useRef<number>(Infinity);

  useEffect(() => {
    void fetch(`/api/phone/live-session/${encodeURIComponent(sessionId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (data?.session) {
          setTargetLabel(
            data.session.targetLabel || data.session.targetPhone || ""
          );
          if (data.session.lastFix) {
            setLatestFix(data.session.lastFix as LiveGpsFix);
          }
        }
      })
      .catch(() => {});

    return () => {
      if (watchIdRef.current !== null && "geolocation" in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, [sessionId]);

  const stopBeacon = () => {
    if (watchIdRef.current !== null && "geolocation" in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setIsTransmitting(false);
    setIsRequesting(false);
  };

  const sendCoordinatesToServer = async (pos: GeolocationPosition) => {
    try {
      const res = await fetch("/api/phone/live-beacon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyMeters: pos.coords.accuracy,
          altitude: pos.coords.altitude,
          speed: pos.coords.speed,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.fix) {
        setLatestFix(data.fix as LiveGpsFix);
        setPingCount((c) => c + 1);
      }
    } catch {
      // Next watchPosition ping will retry automatically
    }
  };

  const startLiveGpsBeacon = async () => {
    if (!("geolocation" in navigator)) {
      setErrorMsg(
        "Este navegador no dispone de sensor de geolocalización GPS."
      );
      return;
    }

    setErrorMsg(null);
    setIsRequesting(true);
    setLockProgressAcc(null);
    bestAccRef.current = Infinity;

    try {
      const pos = await acquireBestGpsPosition({
        targetAccuracyMeters: 15,
        refinementWindowMs: 4_500,
        timeoutMs: 15_000,
        onBetterFix: (candidatePos) => {
          if (Number.isFinite(candidatePos.coords.accuracy)) {
            setLockProgressAcc(Math.round(candidatePos.coords.accuracy));
          }
        },
      });

      bestAccRef.current = pos.coords.accuracy || 15;
      setIsRequesting(false);
      setLockProgressAcc(null);
      setIsTransmitting(true);
      await sendCoordinatesToServer(pos);

      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      watchIdRef.current = navigator.geolocation.watchPosition(
        (nextPos) => {
          const acc = nextPos.coords.accuracy || 9999;
          if (acc <= Math.max(45, bestAccRef.current * 1.4)) {
            if (acc < bestAccRef.current) {
              bestAccRef.current = acc;
            }
            void sendCoordinatesToServer(nextPos);
          }
        },
        () => {
          // Keep active on minor GPS jitter
        },
        {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: 15_000,
        }
      );
    } catch (geoErr) {
      setIsRequesting(false);
      setLockProgressAcc(null);
      setIsTransmitting(false);
      const code = (geoErr as GeolocationPositionError | undefined)?.code;
      if (code === 1) {
        setErrorMsg(
          "Permiso de ubicación denegado. Autoriza el acceso al GPS en el navegador para enviar la coordenada exacta."
        );
      } else {
        setErrorMsg(
          "No se pudo fijar la señal satelital GPS. Activa la Ubicación de alta precisión del teléfono e inténtalo de nuevo."
        );
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-beacon-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-zinc-200 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Radar className="h-4 w-4 text-teal-700 shrink-0" />
              <h2
                id="live-beacon-title"
                className="font-display text-base font-bold tracking-tight text-zinc-950"
              >
                Enlace de ubicación GPS exacta — JARVIS
              </h2>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-zinc-600">
              Sesión{" "}
              <span className="font-mono text-zinc-800">{sessionId}</span>
              {targetLabel ? ` · Destino: ${targetLabel}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopBeacon();
              onClose();
            }}
            aria-label="Cerrar enlace GPS"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-5">
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/80 p-3.5 text-xs leading-relaxed text-zinc-700">
            Al pulsar el botón inferior, tu teléfono usará su sensor GPS de alta
            precisión (con permiso explícito del navegador) para enviar la
            calle y coordenada exacta en tiempo real al panel de JARVIS.
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {errorMsg}
            </div>
          )}

          {!isTransmitting ? (
            <button
              type="button"
              onClick={startLiveGpsBeacon}
              disabled={isRequesting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
            >
              {isRequesting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>
                    {lockProgressAcc
                      ? `Afinando satélites GPS (±${lockProgressAcc} m)...`
                      : "Fijando satélites GPS de alta precisión..."}
                  </span>
                </>
              ) : (
                <>
                  <LocateFixed className="h-4 w-4" />
                  <span>Compartir mi ubicación GPS exacta ahora</span>
                </>
              )}
            </button>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-950">
                <div className="flex items-center gap-2 font-semibold">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 ring-4 ring-emerald-500/25" />
                  <span>
                    Transmitiendo GPS exacto en vivo ({pingCount} lecturas)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={stopBeacon}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-700/30 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100 cursor-pointer"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span>Detener</span>
                </button>
              </div>
            </div>
          )}

          {latestFix && (
            <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white">
              <div className="border-b border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-teal-800">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Ubicación exacta confirmada (±
                    {Math.round(latestFix.accuracyMeters)} m)
                  </span>
                </div>
                <p className="mt-1 flex items-start gap-1.5 font-medium text-zinc-900">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-700" />
                  <span>{latestFix.exactAddress}</span>
                </p>
                <p className="mt-1 font-mono text-[11px] text-zinc-600 tabular-nums">
                  Lat {latestFix.latitude.toFixed(6)} · Lng{" "}
                  {latestFix.longitude.toFixed(6)}
                </p>
              </div>

              <div className="h-48 w-full">
                <iframe
                  title="Mapa GPS exacto"
                  src={latestFix.osmEmbedUrl}
                  className="h-full w-full border-0"
                />
              </div>

              <div className="flex items-center justify-between bg-zinc-50 px-3.5 py-2.5 text-xs">
                <a
                  href={latestFix.googleMapsExactUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-teal-700 underline decoration-teal-700/35 underline-offset-2 hover:text-teal-900"
                >
                  <span>Abrir pin exacto en Google Maps</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
