import { requireSupabase } from "../lib/supabase";

export interface LecturerApplication {
  id: string;
  user_id: string;
  full_name: string;
  lecturer_identifier: string;
  email: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  created_at: string;
}

export async function listLecturerApplications(): Promise<LecturerApplication[]> {
  const { data, error } = await requireSupabase()
    .from("lecturer_applications")
    .select("id,user_id,full_name,lecturer_identifier,email,status,created_at")
    .eq("status", "PENDING")
    .order("created_at", { ascending: true })
    .returns<LecturerApplication[]>();
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function reviewLecturerApplication(
  applicationId: string,
  decision: "approve" | "reject",
): Promise<void> {
  const { data, error } = await requireSupabase().functions.invoke(
    "manage-lecturer-application",
    { body: { applicationId, decision } },
  );
  if (error) throw new Error(error.message);
  if (!data?.ok) throw new Error(data?.error ?? "The lecturer application could not be reviewed.");
}
