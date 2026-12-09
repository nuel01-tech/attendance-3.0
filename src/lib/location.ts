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

export const MAX_GPS_ACCURACY_METERS = 40;

/**
 * Read one fresh, high-accuracy location fix. Attendance does not use cached
 * coordinates or a coarse fallback: fixes worse than the configured quality
 * limit are rejected and the student is asked to retry.
 */
export async function getCurrentLocation(): Promise<DeviceLocation> {
  if (!("geolocation" in navigator)) {
    throw new Error("This browser does not support location services.");
  }

  let coordinates: DeviceLocation;
  try {
    coordinates = await readBrowserLocation({
      enableHighAccuracy: true,
      timeout: 15_000,
      maximumAge: 0,
    });
  } catch (error) {
    const locationError = error as GeolocationPositionError;
    if (locationError?.code === locationError?.PERMISSION_DENIED) {
      throw new Error("Location permission is required to mark attendance.");
    }
    if (locationError?.code === locationError?.TIMEOUT) {
      throw new Error("Location lookup timed out. Move to an open area and try again.");
    }
    throw new Error("Could not read your location. Check your device settings and try again.");
  }

  if (!Number.isFinite(coordinates.accuracy) || coordinates.accuracy > MAX_GPS_ACCURACY_METERS) {
    throw new Error(
      `GPS accuracy is ±${Math.round(coordinates.accuracy)} m. Camp OOU requires 40 m accuracy or better; move to a more open area and retry.`,
    );
  }

  return coordinates;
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
