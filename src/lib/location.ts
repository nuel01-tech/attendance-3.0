export interface DeviceLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
}

export interface LocationRequestOptions {
  /** Reuse a valid in-session watcher fix no older than this many ms (default: 0 = require new reading). */
  maxFreshAgeMs?: number;
  /** Maximum accepted uncertainty in meters (default: MAX_GPS_ACCURACY_METERS = 40). */
  maxAccuracyMeters?: number;
  /** Resolve immediately when accuracy is at or below this threshold (default: 25 m). */
  refineTargetMeters?: number;
  /** Max time to wait for a sharper fix after receiving a 25-40m reading (default: 850 ms). */
  settleMs?: number;
  /** Overall deadline before failing if no reading meets maxAccuracyMeters (default: 10000 ms). */
  timeoutMs?: number;
}

export const MAX_GPS_ACCURACY_METERS = 40;
export const FRESH_LOCATION_MAX_AGE_MS = 8_000;

type LocationListener = {
  onReading: (location: DeviceLocation) => void;
  onError?: (error: GeolocationPositionError) => void;
};

const listeners = new Set<LocationListener>();
let activeWatchId: number | null = null;
let stopGraceTimer: number | null = null;
let lastAcceptedLocation: DeviceLocation | null = null;

function ensureWatcherRunning(): void {
  if (stopGraceTimer !== null) {
    window.clearTimeout(stopGraceTimer);
    stopGraceTimer = null;
  }
  if (activeWatchId !== null || !("geolocation" in navigator)) {
    return;
  }
  activeWatchId = navigator.geolocation.watchPosition(
    ({ coords }) => {
      const reading: DeviceLocation = {
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy,
        timestamp: Date.now(),
      };
      if (Number.isFinite(reading.accuracy) && reading.accuracy <= MAX_GPS_ACCURACY_METERS) {
        lastAcceptedLocation = reading;
      }
      for (const listener of listeners) {
        listener.onReading(reading);
      }
    },
    (error) => {
      for (const listener of listeners) {
        listener.onError?.(error);
      }
    },
    {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 15_000,
    },
  );
}

function scheduleWatcherShutdown(): void {
  if (listeners.size > 0 || activeWatchId === null || stopGraceTimer !== null) {
    return;
  }
  // Brief grace period keeps GNSS warm across scanner -> hall view transitions.
  stopGraceTimer = window.setTimeout(() => {
    stopGraceTimer = null;
    if (listeners.size === 0 && activeWatchId !== null && "geolocation" in navigator) {
      navigator.geolocation.clearWatch(activeWatchId);
      activeWatchId = null;
    }
  }, 2_000);
}

/**
 * Subscribe to live high-accuracy GPS readings for the current page session.
 * Returns an unsubscribe callback.
 */
export function subscribeLocation(
  onReading: (location: DeviceLocation) => void,
  onError?: (error: GeolocationPositionError) => void,
): () => void {
  if (!("geolocation" in navigator)) {
    return () => undefined;
  }
  const listener: LocationListener = { onReading, onError };
  listeners.add(listener);
  ensureWatcherRunning();
  return () => {
    listeners.delete(listener);
    scheduleWatcherShutdown();
  };
}

/**
 * Pre-warm the GPS hardware for up to `durationMs` so subsequent QR/attendance
 * checks receive a satellite lock almost immediately.
 */
export function startLocationWarmup(durationMs = 12_000): () => void {
  if (!("geolocation" in navigator)) {
    return () => undefined;
  }
  let stopped = false;
  const unsubscribe = subscribeLocation((reading) => {
    if (!stopped && Number.isFinite(reading.accuracy) && reading.accuracy <= 20) {
      stopped = true;
      window.clearTimeout(timer);
      unsubscribe();
    }
  });
  const timer = window.setTimeout(() => {
    if (!stopped) {
      stopped = true;
      unsubscribe();
    }
  }, durationMs);
  return () => {
    if (!stopped) {
      stopped = true;
      window.clearTimeout(timer);
      unsubscribe();
    }
  };
}

/**
 * Check whether browser geolocation permission is already granted without prompting.
 */
export async function isLocationPermissionGranted(): Promise<boolean> {
  if (!("permissions" in navigator) || typeof navigator.permissions.query !== "function") {
    return false;
  }
  try {
    const status = await navigator.permissions.query({ name: "geolocation" });
    return status.state === "granted";
  } catch {
    return false;
  }
}

export function getFreshCachedLocation(
  maxFreshAgeMs = FRESH_LOCATION_MAX_AGE_MS,
  maxAccuracyMeters = MAX_GPS_ACCURACY_METERS,
): DeviceLocation | null {
  if (
    maxFreshAgeMs > 0
    && lastAcceptedLocation
    && Date.now() - lastAcceptedLocation.timestamp <= maxFreshAgeMs
    && lastAcceptedLocation.accuracy <= maxAccuracyMeters
  ) {
    return lastAcceptedLocation;
  }
  return null;
}

/**
 * Read a fresh, high-accuracy location fix using a shared watchPosition stream.
 * Unlike single-shot getCurrentPosition, this does not abort on an initial coarse
 * Wi-Fi/cell estimate while GNSS is still converging, and can reuse an active
 * in-session fix within `maxFreshAgeMs` for instant submission.
 */
export async function getCurrentLocation(
  options: LocationRequestOptions = {},
): Promise<DeviceLocation> {
  if (!("geolocation" in navigator)) {
    throw new Error("This browser does not support location services.");
  }

  const maxFreshAgeMs = options.maxFreshAgeMs ?? 0;
  const maxAccuracyMeters = options.maxAccuracyMeters ?? MAX_GPS_ACCURACY_METERS;
  const refineTargetMeters = options.refineTargetMeters ?? 25;
  const settleMs = options.settleMs ?? 850;
  const timeoutMs = options.timeoutMs ?? 10_000;

  const cached = getFreshCachedLocation(maxFreshAgeMs, maxAccuracyMeters);
  if (cached) {
    return cached;
  }

  return new Promise<DeviceLocation>((resolve, reject) => {
    let done = false;
    let bestAccepted: DeviceLocation | null = null;
    let bestAnyAccuracy: number | null = null;
    let lastErrorCode: number | null = null;
    let settleTimer: number | null = null;
    let deadlineTimer: number | null = null;
    let unsubscribe = () => {};

    const cleanup = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
      if (deadlineTimer !== null) {
        window.clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
      unsubscribe();
    };

    const finishSuccess = (location: DeviceLocation) => {
      if (done) return;
      done = true;
      cleanup();
      resolve(location);
    };

    const finishFailure = (message: string) => {
      if (done) return;
      done = true;
      cleanup();
      reject(new Error(message));
    };

    unsubscribe = subscribeLocation(
      (reading) => {
        if (done) return;
        if (Number.isFinite(reading.accuracy)) {
          bestAnyAccuracy = bestAnyAccuracy === null
            ? reading.accuracy
            : Math.min(bestAnyAccuracy, reading.accuracy);
        }

        if (!Number.isFinite(reading.accuracy) || reading.accuracy > maxAccuracyMeters) {
          return;
        }

        if (!bestAccepted || reading.accuracy <= bestAccepted.accuracy) {
          bestAccepted = reading;
        }

        if (reading.accuracy <= refineTargetMeters) {
          finishSuccess(reading);
          return;
        }

        if (settleTimer === null) {
          settleTimer = window.setTimeout(() => {
            if (bestAccepted) {
              finishSuccess(bestAccepted);
            }
          }, settleMs);
        }
      },
      (error) => {
        if (done) return;
        lastErrorCode = error.code;
        if (error.code === error.PERMISSION_DENIED) {
          finishFailure("Location permission is required to mark attendance.");
        }
      },
    );

    deadlineTimer = window.setTimeout(() => {
      if (bestAccepted) {
        finishSuccess(bestAccepted);
        return;
      }
      if (bestAnyAccuracy !== null) {
        finishFailure(
          `GPS accuracy is ±${Math.round(bestAnyAccuracy)} m. Camp OOU requires ${maxAccuracyMeters} m accuracy or better; move to a more open area and retry.`,
        );
        return;
      }
      if (lastErrorCode === 2) {
        finishFailure("Could not read your location. Enable high-accuracy GPS and try again.");
        return;
      }
      finishFailure("Location lookup timed out. Move to an open area and try again.");
    }, timeoutMs);
  });
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const earthRadiusMeters = 6_371_008.8;
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const deltaLat = radians(lat2 - lat1);
  const deltaLng = radians(lng2 - lng1);
  const a = Math.sin(deltaLat / 2) ** 2
    + Math.cos(radians(lat1))
    * Math.cos(radians(lat2))
    * Math.sin(deltaLng / 2) ** 2;
  return earthRadiusMeters * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

export function distanceLabel(distanceMeters: number): string {
  return distanceMeters < 1000
    ? `${Math.round(distanceMeters)} m`
    : `${(distanceMeters / 1000).toFixed(2)} km`;
}
