import { FunctionsFetchError, FunctionsHttpError, FunctionsRelayError } from "@supabase/supabase-js";
import { requireSupabase } from "../lib/supabase";

export interface LecturerApplication {
  id: string;
  user_id: string;
  full_name: string;
  lecturer_identifier: string;
  email: string;
  department_id: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  created_at: string;
}

async function listApplicationsByStatus(
  status: LecturerApplication["status"],
): Promise<LecturerApplication[]> {
  const { data, error } = await requireSupabase()
    .from("lecturer_applications")
    .select("id,user_id,full_name,lecturer_identifier,email,department_id,status,created_at")
    .eq("status", status)
    .order("created_at", { ascending: true })
    .returns<LecturerApplication[]>();
  if (error) throw new Error(error.message);
  return data ?? [];
}

export function listLecturerApplications(): Promise<LecturerApplication[]> {
  return listApplicationsByStatus("PENDING");
}

export function listApprovedLecturers(): Promise<LecturerApplication[]> {
  return listApplicationsByStatus("APPROVED");
}

async function readFunctionError(error: unknown): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    const response = error.context as Response | undefined;
    if (response) {
      try {
        const payload = (await response.json()) as { error?: unknown; detail?: unknown; message?: unknown };
        const message = typeof payload.error === "string"
          ? payload.error
          : typeof payload.message === "string"
            ? payload.message
            : null;
        if (message) {
          return typeof payload.detail === "string" ? `${message} (${payload.detail})` : message;
        }
      } catch {
        // Ignore non-JSON error bodies and fall back to status/error message.
      }
    }
    return error.message;
  }

  if (error instanceof FunctionsFetchError) {
    return "Could not reach the manage-lecturer-application Edge Function. Confirm your connection and that the manage-lecturer-application Edge Function is deployed to Supabase.";
  }

  if (error instanceof FunctionsRelayError) {
    return "Supabase could not reach the manage-lecturer-application Edge Function. Verify it is deployed in Supabase Edge Functions.";
  }

  return error instanceof Error ? error.message : "The lecturer application could not be reviewed.";
}

async function invokeLecturerManagement(body: {
  applicationId: string;
  decision: "approve" | "reject" | "assign_department";
  departmentId?: string;
}): Promise<void> {
  const client = requireSupabase();
  let { data: sessionData, error: sessionError } = await client.auth.getSession();
  if (sessionError) throw new Error(sessionError.message);

  // Refresh the session proactively if it is missing or expires within the next 30 seconds.
  const expiresAtMs = (sessionData.session?.expires_at ?? 0) * 1000;
  if (!sessionData.session?.access_token || expiresAtMs < Date.now() + 30_000) {
    const { data: refreshed, error: refreshError } = await client.auth.refreshSession();
    if (refreshError || !refreshed.session?.access_token) {
      throw new Error("Your Super Admin session expired. Sign out and sign in again.");
    }
    sessionData = refreshed;
  }

  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throw new Error("A signed-in Super Admin session is required.");
  }

  const { data, error } = await client.functions.invoke(
    "manage-lecturer-application",
    {
      body,
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (error) {
    throw new Error(await readFunctionError(error));
  }
  if (!data?.ok) throw new Error(data?.error ?? "The lecturer application could not be reviewed.");
}

export function reviewLecturerApplication(
  applicationId: string,
  decision: "approve" | "reject",
  departmentId?: string,
): Promise<void> {
  return invokeLecturerManagement({ applicationId, decision, ...(departmentId ? { departmentId } : {}) });
}

export function assignLecturerDepartment(
  applicationId: string,
  departmentId: string,
): Promise<void> {
  return invokeLecturerManagement({ applicationId, decision: "assign_department", departmentId });
}
