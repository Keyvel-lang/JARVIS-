export interface AcquireGpsOptions {
  /** Desired accuracy threshold in meters to resolve early (default: 18m) */
  targetAccuracyMeters?: number;
  /** Maximum sampling window once first coarse fix arrives (default: 4200ms) */
  refinementWindowMs?: number;
  /** Hard overall timeout waiting for initial fix (default: 15000ms) */
  timeoutMs?: number;
  /** Optional callback fired if an even sharper fix arrives during sampling */
  onBetterFix?: (pos: GeolocationPosition) => void;
}

/**
 * Acquires the sharpest available hardware GNSS/GPS position instead of settling
 * for the browser's first coarse Wi-Fi / ISP router estimate (often 800m–15km off).
 *
 * Uses `watchPosition` with `enableHighAccuracy: true, maximumAge: 0` to sample
 * incoming fixes, resolving immediately as soon as `accuracy <= targetAccuracyMeters`
 * or returning the lowest-uncertainty fix after `refinementWindowMs`.
 */
export function acquireBestGpsPosition(
  options: AcquireGpsOptions = {}
): Promise<GeolocationPosition> {
  const targetAccuracy = options.targetAccuracyMeters ?? 18;
  const refinementWindowMs = options.refinementWindowMs ?? 4_200;
  const timeoutMs = options.timeoutMs ?? 15_000;

  return new Promise<GeolocationPosition>((resolve, reject) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      reject(new Error("Este navegador no dispone de sensor GPS."));
      return;
    }

    let settled = false;
    let bestPos: GeolocationPosition | null = null;
    let watchId: number | null = null;
    let refineTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (watchId !== null) {
        try {
          navigator.geolocation.clearWatch(watchId);
        } catch {
          // Ignore cleanup errors
        }
        watchId = null;
      }
      if (refineTimer !== null) {
        clearTimeout(refineTimer);
        refineTimer = null;
      }
      clearTimeout(hardTimer);
    };

    const finishSuccess = (pos: GeolocationPosition) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(pos);
    };

    const finishError = (err: GeolocationPositionError | Error) => {
      if (settled) return;
      if (bestPos) {
        finishSuccess(bestPos);
        return;
      }
      settled = true;
      cleanup();
      reject(err);
    };

    const hardTimer = setTimeout(() => {
      if (bestPos) {
        finishSuccess(bestPos);
      } else {
        // Fallback single-shot low-accuracy attempt if strict GNSS timed out indoors
        navigator.geolocation.getCurrentPosition(
          (fallbackPos) => finishSuccess(fallbackPos),
          (fallbackErr) => finishError(fallbackErr),
          { enableHighAccuracy: false, maximumAge: 15_000, timeout: 6_000 }
        );
      }
    }, timeoutMs);

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const acc =
          typeof pos.coords.accuracy === "number" &&
          Number.isFinite(pos.coords.accuracy)
            ? pos.coords.accuracy
            : 9999;

        const prevAcc = bestPos?.coords.accuracy ?? Infinity;
        if (!bestPos || acc < prevAcc) {
          bestPos = pos;
          options.onBetterFix?.(pos);
        }

        // Immediate resolution once street-house satellite lock (<= 18m) is achieved
        if (acc <= targetAccuracy) {
          finishSuccess(pos);
          return;
        }

        // Start short refinement window after first coarse fix so GNSS chip can lock satellites
        if (refineTimer === null) {
          refineTimer = setTimeout(() => {
            if (bestPos) {
              finishSuccess(bestPos);
            }
          }, refinementWindowMs);
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          finishError(err);
          return;
        }
        if (bestPos) {
          finishSuccess(bestPos);
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: timeoutMs,
      }
    );
  });
}
