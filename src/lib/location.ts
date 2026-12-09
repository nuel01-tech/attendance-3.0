export interface DeviceLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
}

function readBrowserLocation(options: PositionOptions): Promise<DeviceLocation> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy,
      }),
      reject,
      options,
    );
  });
}

/**
 * Read location in two stages.
 *
 * First request a fresh high-accuracy fix. If that request fails for a
 * non-permission reason, or returns a very coarse fix, try the browser's
 * network/Wi-Fi positioning as a fallback. Keep whichever reading reports
 * the smaller uncertainty; never choose a reading because it is closer to
 * the lecture hall.
 */
export async function getCurrentLocation(): Promise<DeviceLocation> {
  if (!("geolocation" in navigator)) {
    throw new Error("This browser does not support location services.");
  }

  let highAccuracyLocation: DeviceLocation | null = null;
  let highAccuracyError: GeolocationPositionError | null = null;

  try {
    highAccuracyLocation = await readBrowserLocation({
      enableHighAccuracy: true,
      timeout: 6_000,
      maximumAge: 30_000,
    });
  } catch (error) {
    highAccuracyError = error as GeolocationPositionError;
    if (highAccuracyError?.code === highAccuracyError?.PERMISSION_DENIED) {
      throw new Error("Location permission is required to mark attendance.");
    }
  }

  // A reported uncertainty above 100m is too coarse to rely on as the only
  // reading for a small lecture-hall geofence. Try network/Wi-Fi positioning.
  const shouldTryFallback =
    !highAccuracyLocation || highAccuracyLocation.accuracy > 100;

  if (!shouldTryFallback && highAccuracyLocation) {
    return highAccuracyLocation;
  }

  try {
    const fallbackLocation = await readBrowserLocation({
      enableHighAccuracy: false,
      timeout: 10_000,
      maximumAge: 60_000,
    });

    if (
      !highAccuracyLocation ||
      fallbackLocation.accuracy < highAccuracyLocation.accuracy
    ) {
      return fallbackLocation;
    }
    return highAccuracyLocation;
  } catch (fallbackError) {
    if (highAccuracyLocation) {
      // Preserve a usable first reading if the fallback is unavailable.
      return highAccuracyLocation;
    }

    const error = fallbackError as GeolocationPositionError;
    if (error?.code === error?.PERMISSION_DENIED) {
      throw new Error("Location permission is required to mark attendance.");
    }
    if (
      error?.code === error?.TIMEOUT ||
      highAccuracyError?.code === highAccuracyError?.TIMEOUT
    ) {
      throw new Error("Location lookup timed out. Try again in an open area.");
    }
    throw new Error("Could not read your location. Check your device settings and try again.");
  }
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
