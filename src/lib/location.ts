export interface DeviceLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
}

export function getCurrentLocation(): Promise<DeviceLocation> {
  if (!("geolocation" in navigator)) {
    return Promise.reject(new Error("This browser does not support location services."));
  }

  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy,
      }),
      (error) => reject(new Error(
        error.code === error.PERMISSION_DENIED
          ? "Location permission is required to mark attendance."
          : error.code === error.TIMEOUT
            ? "Location lookup timed out. Try again in an open area."
            : "Could not read your location. Check your device settings and try again.",
      )),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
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
