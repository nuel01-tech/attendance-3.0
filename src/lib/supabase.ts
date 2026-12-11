import { createClient } from "@supabase/supabase-js";
import type { Database } from "../types/database";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

const STUDENT_STORAGE_KEY = "camp-oou.student.auth";

function getLegacyDefaultStorageKey(): string | null {
  if (!supabaseUrl) return null;
  try {
    const hostname = new URL(supabaseUrl).hostname;
    const projectRef = hostname.split(".")[0];
    return projectRef ? `sb-${projectRef}-auth-token` : null;
  } catch {
    return null;
  }
}

/**
 * Migrate an existing anonymous student session once from the shared default key
 * so students already signed in are not pushed out when auth clients isolate.
 * Never copies non-anonymous (lecturer/admin) sessions.
 */
function migrateAnonymousStudentSession(): void {
  if (typeof window === "undefined") return;
  try {
    if (window.localStorage.getItem(STUDENT_STORAGE_KEY)) return;
    const legacyKey = getLegacyDefaultStorageKey();
    if (!legacyKey) return;
    const raw = window.localStorage.getItem(legacyKey);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { user?: { is_anonymous?: unknown } } | null;
    if (parsed?.user?.is_anonymous === true) {
      window.localStorage.setItem(STUDENT_STORAGE_KEY, raw);
    }
  } catch {
    // Ignore storage/parse issues; student session restoration handles recovery.
  }
}

function createAuthClient(storageKey?: string) {
  if (!supabaseConfigured) return null;
  return createClient<Database>(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      ...(storageKey ? { storageKey } : {}),
    },
  });
}

migrateAnonymousStudentSession();

// Staff keeps the existing default storage key so current lecturer/admin sessions survive this release.
export const supabase = createAuthClient();

// Students use a completely separate persisted session. Staff sign-out can no longer clear it.
export const studentSupabase = createAuthClient(STUDENT_STORAGE_KEY);

export function requireSupabase() {
  if (!supabase) {
    throw new Error("Supabase is not configured. Add the URL and anon key to your environment.");
  }
  return supabase;
}

export function requireStudentSupabase() {
  if (!studentSupabase) {
    throw new Error("Supabase is not configured. Add the URL and anon key to your environment.");
  }
  return studentSupabase;
}
