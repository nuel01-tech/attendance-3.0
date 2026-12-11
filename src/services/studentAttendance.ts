import type {
  ClaimStudentDeviceArgs,
  CreateDeviceChangeRequestArgs,
  Department,
  DeviceChangeRequest,
  LectureSession,
  RequestDeviceRecoveryArgs,
  RequestDeviceRecoveryStatus,
  Student,
  StudentDevice,
  SubmitAttendanceArgs,
  SubmitAttendanceResult,
} from "../types/attendance";
import { requireStudentSupabase } from "../lib/supabase";
import {
  listActiveDepartmentsForClient,
  resolveHallQrForClient,
  throwOnError,
  type HallQrInfo,
} from "./attendanceHelpers";

export type { HallQrInfo };

export async function listActiveDepartments(): Promise<Department[]> {
  return listActiveDepartmentsForClient(requireStudentSupabase());
}

export async function restoreStudentSessionByDevice(deviceId: string): Promise<boolean> {
  const { data, error } = await requireStudentSupabase().rpc(
    "restore_student_session_by_device",
    { p_device_id: deviceId },
  );
  throwOnError(error);
  return data === true;
}

export async function getStudentByAuthUserId(userId: string): Promise<Student | null> {
  const { data, error } = await requireStudentSupabase()
    .from("students")
    .select("id,matric_number,full_name,department_id,level,is_active,auth_user_id,created_at,updated_at")
    .eq("auth_user_id", userId)
    .limit(1)
    .returns<Student[]>();
  throwOnError(error);
  return data?.[0] ?? null;
}

export async function getStudentDevice(matricNumber: string): Promise<StudentDevice | null> {
  const { data, error } = await requireStudentSupabase()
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
  const { data, error } = await requireStudentSupabase().rpc("claim_student_device", args);
  throwOnError(error);
  if (data !== "BOUND" && data !== "CHANGE_REQUIRED") {
    throw new Error("Unexpected device-binding response.");
  }
  return data;
}

export async function requestStudentDeviceRecovery(
  args: RequestDeviceRecoveryArgs,
): Promise<RequestDeviceRecoveryStatus> {
  const { data, error } = await requireStudentSupabase().rpc("request_student_device_recovery", args);
  throwOnError(error);
  if (data !== "SUBMITTED" && data !== "ALREADY_PENDING") {
    throw new Error("Unexpected device-recovery response.");
  }
  return data;
}

export async function createDeviceChangeRequest(request: CreateDeviceChangeRequestArgs): Promise<void> {
  const { error } = await requireStudentSupabase().from("device_change_requests").insert({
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
  const { data, error } = await requireStudentSupabase()
    .from("device_change_requests")
    .select("id,matric_number,requested_device_id,reason,status,reviewed_by,reviewed_at,created_at")
    .eq("matric_number", matricNumber)
    .order("created_at", { ascending: false })
    .returns<DeviceChangeRequest[]>();
  throwOnError(error);
  return data ?? [];
}

export async function resolveHallQr(qrToken: string): Promise<HallQrInfo> {
  return resolveHallQrForClient(requireStudentSupabase(), qrToken);
}

export async function listOpenSessionsForHall(hallId: string): Promise<LectureSession[]> {
  const { data, error } = await requireStudentSupabase()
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

export async function submitAttendance(args: SubmitAttendanceArgs): Promise<SubmitAttendanceResult> {
  const { data, error } = await requireStudentSupabase().rpc("submit_attendance", args);
  throwOnError(error);
  return data ?? [];
}
