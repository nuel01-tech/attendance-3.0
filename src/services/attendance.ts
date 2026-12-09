import type {
  AcademicLevelRow,
  AttendanceRecord,
  ClaimStudentDeviceArgs,
  CreateDeviceChangeRequestArgs,
  Department,
  DeviceChangeRequest,
  LectureSession,
  ResolvedHallQr,
  ReviewDeviceChangeArgs,
  SavedAttendanceSheet,
  StartLectureSessionArgs,
  Student,
  StudentDevice,
  SubmitAttendanceArgs,
  SubmitAttendanceResult,
} from "../types/attendance";
import { requireSupabase } from "../lib/supabase";

export type HallQrInfo = ResolvedHallQr;

function throwOnError(error: { message: string } | null): void {
  if (error) {
    throw new Error(error.message);
  }
}

export async function listActiveDepartments(): Promise<Department[]> {
  const { data, error } = await requireSupabase()
    .from("departments")
    .select("id,code,name,is_active")
    .eq("is_active", true)
    .order("code")
    .returns<Department[]>();
  throwOnError(error);
  return data ?? [];
}

export async function listAcademicLevels(): Promise<AcademicLevelRow[]> {
  const { data, error } = await requireSupabase()
    .from("academic_levels")
    .select("level,name")
    .order("level")
    .returns<AcademicLevelRow[]>();
  throwOnError(error);
  return data ?? [];
}

export async function restoreStudentSessionByDevice(deviceId: string): Promise<boolean> {
  const { data, error } = await requireSupabase().rpc(
    "restore_student_session_by_device",
    { p_device_id: deviceId },
  );
  throwOnError(error);
  return data === true;
}

export async function getStudentByAuthUserId(userId: string): Promise<Student | null> {
  const { data, error } = await requireSupabase()
    .from("students")
    .select("id,matric_number,full_name,department_id,level,is_active,auth_user_id,created_at,updated_at")
    .eq("auth_user_id", userId)
    .limit(1)
    .returns<Student[]>();
  throwOnError(error);
  return data?.[0] ?? null;
}

export async function getStudentDevice(matricNumber: string): Promise<StudentDevice | null> {
  const { data, error } = await requireSupabase()
    .from("student_devices")
    .select("id,matric_number,device_id,user_agent,bound_at,is_active")
    .eq("matric_number", matricNumber)
    .limit(1)
    .returns<StudentDevice[]>();
  throwOnError(error);
  return data?.[0] ?? null;
}

export async function claimStudentDevice(
  args: ClaimStudentDeviceArgs,
): Promise<"BOUND" | "CHANGE_REQUIRED"> {
  const { data, error } = await requireSupabase()
    .rpc("claim_student_device", args);
  throwOnError(error);
  if (data !== "BOUND" && data !== "CHANGE_REQUIRED") {
    throw new Error("Unexpected device-binding response.");
  }
  return data;
}

export async function createDeviceChangeRequest(
  request: CreateDeviceChangeRequestArgs,
): Promise<void> {
  const { error } = await requireSupabase().from("device_change_requests").insert({
    matric_number: request.matric_number,
    requested_device_id: request.requested_device_id,
    reason: request.reason,
    status: "PENDING",
  });
  throwOnError(error);
}

export async function listStudentDeviceChangeRequests(
  matricNumber: string,
): Promise<DeviceChangeRequest[]> {
  const { data, error } = await requireSupabase()
    .from("device_change_requests")
    .select("id,matric_number,requested_device_id,reason,status,reviewed_by,reviewed_at,created_at")
    .eq("matric_number", matricNumber)
    .order("created_at", { ascending: false })
    .returns<DeviceChangeRequest[]>();
  throwOnError(error);
  return data ?? [];
}

export async function resolveHallQr(qrToken: string): Promise<HallQrInfo> {
  const { data, error } = await requireSupabase()
    .rpc("resolve_hall_qr", { p_qr_token: qrToken });
  throwOnError(error);
  if (!data?.[0]) {
    throw new Error("No active hall matches that QR code.");
  }
  return data[0];
}

export async function startLectureSession(
  args: StartLectureSessionArgs,
): Promise<string> {
  const { data, error } = await requireSupabase()
    .rpc("start_lecture_session", args);
  throwOnError(error);
  if (!data) {
    throw new Error("The lecture session was not created.");
  }
  return data;
}

export async function listOpenSessionsForHall(hallId: string): Promise<LectureSession[]> {
  const { data, error } = await requireSupabase()
    .from("lecture_sessions")
    .select(
      "id,hall_id,course_code,department_id,is_general_course,level,lecturer_identifier,start_time,end_time,duration_minutes,is_active",
    )
    .eq("hall_id", hallId)
    .eq("is_active", true)
    .order("start_time")
    .returns<LectureSession[]>();
  throwOnError(error);

  const now = Date.now();
  const graceMs = 5 * 60 * 1000;
  return (data ?? []).filter((session) => {
    const start = Date.parse(session.start_time);
    const end = Date.parse(session.end_time);
    return now >= start && now <= end + graceMs;
  });
}

export async function submitAttendance(
  args: SubmitAttendanceArgs,
): Promise<SubmitAttendanceResult> {
  const { data, error } = await requireSupabase()
    .rpc("submit_attendance", args);
  throwOnError(error);
  return data ?? [];
}

export async function listLecturerSessions(
  lecturerIdentifier: string,
): Promise<LectureSession[]> {
  const { data, error } = await requireSupabase()
    .from("lecture_sessions")
    .select(
      "id,hall_id,course_code,department_id,is_general_course,level,lecturer_identifier,start_time,end_time,duration_minutes,is_active",
    )
    .eq("lecturer_identifier", lecturerIdentifier)
    .order("start_time", { ascending: false })
    .returns<LectureSession[]>();
  throwOnError(error);
  return data ?? [];
}

export async function listAttendanceForSession(
  sessionId: string,
): Promise<AttendanceRecord[]> {
  const { data, error } = await requireSupabase()
    .from("attendance_records")
    .select(
      "id,session_id,hall_id,matric_number,device_id,student_lat,student_lng,gps_accuracy_m,distance_m,is_carryover_confirmed,status,reason,marked_at",
    )
    .eq("session_id", sessionId)
    .order("marked_at")
    .returns<AttendanceRecord[]>();
  throwOnError(error);
  return data ?? [];
}

export async function listSavedSheets(
  sessionIds: string[],
): Promise<SavedAttendanceSheet[]> {
  if (sessionIds.length === 0) {
    return [];
  }
  const { data, error } = await requireSupabase()
    .from("saved_attendance_sheets")
    .select(
      "id,session_id,course_code,department_id,level,hall_code,generated_by,total_marked,total_carryover,records_json,created_at",
    )
    .in("session_id", sessionIds)
    .order("created_at", { ascending: false })
    .returns<SavedAttendanceSheet[]>();
  throwOnError(error);
  return data ?? [];
}

export async function saveAttendanceSheet(sessionId: string): Promise<string> {
  const { data, error } = await requireSupabase()
    .rpc("save_attendance_sheet", { p_session_id: sessionId });
  throwOnError(error);
  if (!data) {
    throw new Error("The attendance sheet could not be saved.");
  }
  return data;
}

export async function listPendingDeviceChanges(): Promise<DeviceChangeRequest[]> {
  const { data, error } = await requireSupabase()
    .from("device_change_requests")
    .select("id,matric_number,requested_device_id,reason,status,reviewed_by,reviewed_at,created_at")
    .eq("status", "PENDING")
    .order("created_at")
    .returns<DeviceChangeRequest[]>();
  throwOnError(error);
  return data ?? [];
}

export async function reviewDeviceChange(
  args: ReviewDeviceChangeArgs,
): Promise<DeviceChangeRequest> {
  const { data, error } = await requireSupabase()
    .rpc("review_device_change", args);
  throwOnError(error);
  if (!data) {
    throw new Error("The device-change request was not updated.");
  }
  return data;
}
