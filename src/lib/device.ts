const DEVICE_STORAGE_KEY = "lecture-attendance.device-id";

function createDeviceId(): string {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function getStableDeviceId(): string {
  const savedId = localStorage.getItem(DEVICE_STORAGE_KEY);
  if (savedId) {
    return savedId;
  }
  const deviceId = createDeviceId();
  localStorage.setItem(DEVICE_STORAGE_KEY, deviceId);
  return deviceId;
}

export function getUserAgent(): string {
  return navigator.userAgent;
}
