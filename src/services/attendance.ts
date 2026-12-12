import type {
  AcademicLevelRow,
  AttendanceRecord,
  Department,
  DeviceChangeRequest,
  LectureSession,
  ReviewDeviceChangeArgs,
  SavedAttendanceSheet,
  StartLectureSessionArgs,
} from "../types/attendance";
import { requireSupabase } from "../lib/supabase";
import {
  listActiveDepartmentsForClient,
  resolveHallQrForClient,
  throwOnError,
  type HallQrInfo,
} from "./attendanceHelpers";

export type { HallQrInfo };

export async function listActiveDepartments(): Promise<Department[]> {
  return listActiveDepartmentsForClient(requireSupabase());
}

export async function listDepartmentsForRegistration(): Promise<Pick<Department, "id" | "code" | "name">[]> {
  const { data, error } = await requireSupabase()
    .rpc("list_public_departments")
    .returns<Pick<Department, "id" | "code" | "name">[]>();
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

export async function resolveHallQr(qrToken: string): Promise<HallQrInfo> {
  return resolveHallQrForClient(requireSupabase(), qrToken);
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

export async function deleteLectureSession(sessionId: string): Promise<void> {
  const { error } = await requireSupabase()
    .rpc("delete_lecture_session", { p_session_id: sessionId });
  throwOnError(error);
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

export async function listPendingDeviceChanges(search = ""): Promise<DeviceChangeRequest[]> {
  const { data, error } = await requireSupabase()
    .rpc("list_department_device_change_requests", { p_search: search.trim() || null })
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
