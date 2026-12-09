import { createClient } from "@supabase/supabase-js";
import type { Database } from "../types/database";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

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

// Staff keeps the existing default storage key so current lecturer/admin sessions survive this release.
export const supabase = createAuthClient();

// Students use a completely separate persisted session. Staff sign-out can no longer clear it.
export const studentSupabase = createAuthClient("camp-oou.student.auth");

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
