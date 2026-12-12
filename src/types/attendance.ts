export type AcademicLevel = 100 | 200 | 300 | 400 | 500;

export type DeviceChangeRequestStatus = "PENDING" | "APPROVED" | "REJECTED";

export type AttendanceStatus = "MARKED" | "CARRY_OVER_FLAG" | "REJECTED";

export interface AcademicLevelRow {
  level: AcademicLevel;
  name: string;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  is_active: boolean;
}

export interface Student {
  id: string;
  matric_number: string;
  full_name: string;
  department_id: string;
  level: AcademicLevel;
  is_active: boolean;
  auth_user_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface LectureHall {
  id: string;
  code: string;
  name: string;
  latitude: number;
  longitude: number;
  allowed_radius_meters: number;
  is_active: boolean;
  created_at: string;
}

export interface AdminHallQrResult {
  hall_id: string;
  hall_code: string;
  hall_name: string;
  qr_token: string;
}

export interface ResolvedHallQr {
  id: string;
  code: string;
  name: string;
  latitude: number;
  longitude: number;
  allowed_radius_meters: number;
}

export interface StudentDevice {
  id: string;
  matric_number: string;
  device_id: string;
  user_agent: string | null;
  bound_at: string;
  is_active: boolean;
}

export interface DeviceChangeRequest {
  id: string;
  matric_number: string;
  requested_device_id: string;
  reason: string;
  status: DeviceChangeRequestStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  student_full_name?: string;
  department_code?: string;
  department_name?: string;
}

export interface LectureSession {
  id: string;
  hall_id: string;
  course_code: string;
  department_id: string | null;
  is_general_course: boolean;
  level: AcademicLevel;
  lecturer_identifier: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  is_active: boolean;
}

export interface AttendanceRecord {
  id: string;
  session_id: string;
  hall_id: string;
  matric_number: string;
  device_id: string;
  student_lat: number;
  student_lng: number;
  gps_accuracy_m: number;
  distance_m: number;
  is_carryover_confirmed: boolean;
  status: AttendanceStatus;
  reason: string | null;
  marked_at: string;
}

export interface SavedAttendanceSheetRecord {
  matric_number: string;
  full_name: string;
  department_code: string;
  department_name?: string;
  level: AcademicLevel;
  device_id: string;
  status: Exclude<AttendanceStatus, "REJECTED">;
  reason: string | null;
  distance_m: number;
  marked_at: string;
}

export interface SavedAttendanceSheet {
  id: string;
  session_id: string;
  course_code: string;
  department_id: string | null;
  level: AcademicLevel;
  hall_code: string;
  generated_by: string;
  total_marked: number;
  total_carryover: number;
  records_json: SavedAttendanceSheetRecord[];
  created_at: string;
}

export interface ClaimStudentDeviceArgs {
  p_matric_number: string;
  p_device_id: string;
  p_user_agent?: string | null;
}

export interface RequestDeviceRecoveryArgs {
  p_matric_number: string;
  p_requested_device_id: string;
  p_reason: string;
}

export type RequestDeviceRecoveryStatus = "SUBMITTED" | "ALREADY_PENDING";

export interface CreateDeviceChangeRequestArgs {
  matric_number: string;
  requested_device_id: string;
  reason: string;
}

export interface StartLectureSessionArgs {
  p_qr_token: string;
  p_course_code: string;
  p_department_ids: string[];
  p_is_general_course: boolean;
  p_level: AcademicLevel;
  p_duration_minutes: number;
}

export interface SubmitAttendanceArgs {
  p_session_id: string;
  p_device_id: string;
  p_student_lat: number;
  p_student_lng: number;
  p_gps_accuracy_m: number;
  p_qr_token: string;
  p_is_carryover_confirmed: boolean;
}

export interface SubmitAttendanceRow {
  attendance_id: string;
  attendance_status: AttendanceStatus;
  attendance_reason: string | null;
  marked_at: string;
  distance_m: number;
}

export type SubmitAttendanceResult = SubmitAttendanceRow[];

export interface ReviewDeviceChangeArgs {
  p_request_id: string;
  p_approve: boolean;
}

export interface SaveAttendanceSheetArgs {
  p_session_id: string;
}
