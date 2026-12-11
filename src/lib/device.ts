const DEVICE_STORAGE_KEY = "lecture-attendance.device-id";
const DEVICE_IDB_NAME = "camp-oou-device";
const DEVICE_IDB_STORE = "kv";
const DEVICE_ID_PATTERN = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-f]{32})$/i;

function createDeviceId(): string {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isValidDeviceId(value: string | null): value is string {
  return Boolean(value && DEVICE_ID_PATTERN.test(value));
}

function openDeviceDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DEVICE_IDB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DEVICE_IDB_STORE)) {
          db.createObjectStore(DEVICE_IDB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIdbDeviceId(): Promise<string | null> {
  const db = await openDeviceDb();
  if (!db) return null;
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction(DEVICE_IDB_STORE, "readonly");
      const req = tx.objectStore(DEVICE_IDB_STORE).get(DEVICE_STORAGE_KEY);
      req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    db.close();
  }
}

async function writeIdbDeviceId(deviceId: string): Promise<void> {
  const db = await openDeviceDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(DEVICE_IDB_STORE, "readwrite");
      tx.objectStore(DEVICE_IDB_STORE).put(deviceId, DEVICE_STORAGE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IndexedDB quota/private-mode errors; localStorage remains primary.
  } finally {
    db.close();
  }
}

export function getStableDeviceId(): string {
  const savedId = localStorage.getItem(DEVICE_STORAGE_KEY);
  if (isValidDeviceId(savedId)) {
    return savedId;
  }
  const deviceId = createDeviceId();
  localStorage.setItem(DEVICE_STORAGE_KEY, deviceId);
  return deviceId;
}

/**
 * Restore a bound device ID from IndexedDB if localStorage was cleared,
 * or back up the active localStorage ID into IndexedDB for resilience.
 */
export async function recoverStableDeviceId(): Promise<string> {
  const localId = localStorage.getItem(DEVICE_STORAGE_KEY);
  const idbId = await readIdbDeviceId();

  if (isValidDeviceId(localId)) {
    if (idbId !== localId) {
      await writeIdbDeviceId(localId);
    }
    return localId;
  }

  if (isValidDeviceId(idbId)) {
    localStorage.setItem(DEVICE_STORAGE_KEY, idbId);
    return idbId;
  }

  const nextId = createDeviceId();
  localStorage.setItem(DEVICE_STORAGE_KEY, nextId);
  await writeIdbDeviceId(nextId);
  return nextId;
}

export function getUserAgent(): string {
  return navigator.userAgent;
}
