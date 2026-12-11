import type { SupabaseClient } from "@supabase/supabase-js";
import type { Department, ResolvedHallQr } from "../types/attendance";
import type { Database } from "../types/database";

export type AppSupabaseClient = SupabaseClient<Database>;
export type HallQrInfo = ResolvedHallQr;

export function throwOnError(error: { message: string } | null): void {
  if (error) {
    throw new Error(error.message);
  }
}

export async function listActiveDepartmentsForClient(
  client: AppSupabaseClient,
): Promise<Department[]> {
  const { data, error } = await client
    .from("departments")
    .select("id,code,name,is_active")
    .eq("is_active", true)
    .order("code")
    .returns<Department[]>();
  throwOnError(error);
  return data ?? [];
}

export async function resolveHallQrForClient(
  client: AppSupabaseClient,
  qrToken: string,
): Promise<HallQrInfo> {
  const { data, error } = await client
    .rpc("resolve_hall_qr", { p_qr_token: qrToken });
  throwOnError(error);
  if (!data?.[0]) {
    throw new Error("No active hall matches that QR code.");
  }
  return data[0];
}
