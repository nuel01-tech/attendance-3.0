export interface DeviceLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
  sampleCount: number;
  spreadMeters: number;
}

function readBrowserLocation(options: PositionOptions): Promise<DeviceLocation> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy,
        sampleCount: 1,
        spreadMeters: 0,
      }),
      reject,
      options,
    );
  });
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

/**
 * Collect three fresh high-accuracy readings and use their coordinate median.
 * The spread is retained so the UI can show whether the readings agree.
 * A stable cluster is not proof of GPS accuracy; server-side geofence checks
 * remain authoritative.
 */
export async function getCurrentLocation(): Promise<DeviceLocation> {
  if (!("geolocation" in navigator)) {
    throw new Error("This browser does not support location services.");
  }

  const readings: DeviceLocation[] = [];

  for (let index = 0; index < 3; index += 1) {
    try {
      const reading = await readBrowserLocation({
        enableHighAccuracy: true,
        timeout: 10_000,
        maximumAge: 0,
      });
      readings.push(reading);
    } catch (error) {
      const locationError = error as GeolocationPositionError;
      if (locationError?.code === locationError?.PERMISSION_DENIED) {
        throw new Error("Location permission is required to mark attendance.");
      }
      if (locationError?.code === locationError?.TIMEOUT) {
        throw new Error("GPS timed out before three readings were collected. Try again in an open area.");
      }
      throw new Error("Could not collect three GPS readings. Check your device settings and try again.");
    }

    if (index < 2) {
      await wait(1_000);
    }
  }

  const latitude = median(readings.map((reading) => reading.latitude));
  const longitude = median(readings.map((reading) => reading.longitude));
  const accuracy = median(readings.map((reading) => reading.accuracy));

  const spreadMeters = Math.max(
    ...readings.map((reading) =>
      haversineDistanceMeters(latitude, longitude, reading.latitude, reading.longitude),
    ),
  );

  return {
    latitude,
    longitude,
    accuracy,
    sampleCount: readings.length,
    spreadMeters,
  };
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
