import { requireSupabase } from "../lib/supabase";
import type {
  AcademicLevel,
  AdminHallQrResult,
  Department,
  DeviceChangeRequest,
  LectureHall,
  SavedAttendanceSheet,
  Student,
  StudentDevice,
} from "../types/attendance";

const hallColumns =
  "id,code,name,latitude,longitude,allowed_radius_meters,is_active,created_at";
const studentColumns =
  "id,matric_number,full_name,department_id,level,is_active,auth_user_id,created_at,updated_at";
const requestColumns =
  "id,matric_number,requested_device_id,reason,status,reviewed_by,reviewed_at,created_at";
const sheetColumns =
  "id,session_id,course_code,department_id,level,hall_code,generated_by,total_marked,total_carryover,records_json,created_at";

function throwOnError(error: { message: string } | null): void {
  if (error) {
    throw new Error(error.message);
  }
}

export async function listAdminHalls(): Promise<LectureHall[]> {
  const { data, error } = await requireSupabase()
    .from("lecture_halls")
    .select(hallColumns)
    .order("code")
    .returns<LectureHall[]>();
  throwOnError(error);
  return data ?? [];
}

export type HallFormValues = Pick<
  LectureHall,
  "name" | "latitude" | "longitude" | "allowed_radius_meters"
>;

export async function createAdminHall(
  values: HallFormValues,
  tokenHash: string,
): Promise<LectureHall> {
  const { data, error } = await requireSupabase()
    .rpc("admin_create_hall", {
      p_name: values.name,
      p_latitude: values.latitude,
      p_longitude: values.longitude,
      p_allowed_radius_meters: values.allowed_radius_meters,
      p_qr_token_hash: tokenHash,
    });
  throwOnError(error);
  if (!data?.[0]) {
    throw new Error("The lecture hall was not created.");
  }
  return data[0];
}

export async function updateAdminHall(
  hallId: string,
  values: HallFormValues,
): Promise<LectureHall> {
  const { data, error } = await requireSupabase()
    .from("lecture_halls")
    .update(values)
    .eq("id", hallId)
    .select(hallColumns)
    .single()
    .returns<LectureHall>();
  throwOnError(error);
  if (!data) {
    throw new Error("The lecture hall was not updated.");
  }
  return data;
}

export async function setAdminHallActive(hallId: string, isActive: boolean): Promise<void> {
  const { error } = await requireSupabase()
    .from("lecture_halls")
    .update({ is_active: isActive })
    .eq("id", hallId);
  throwOnError(error);
}

export async function deleteAdminHall(hallId: string): Promise<"DELETED" | "DEACTIVATED"> {
  const { data, error } = await requireSupabase()
    .rpc("admin_delete_hall", { p_hall_id: hallId });
  throwOnError(error);
  if (data !== "DELETED" && data !== "DEACTIVATED") {
    throw new Error("The lecture hall could not be deleted or deactivated.");
  }
  return data;
}

export async function rotateAdminHallQr(hallId: string): Promise<AdminHallQrResult> {
  const { data, error } = await requireSupabase()
    .rpc("admin_rotate_hall_qr", { p_hall_id: hallId });
  throwOnError(error);
  if (!data?.[0]) {
    throw new Error("The QR token was not issued.");
  }
  return data[0];
}

export async function rotateAllAdminHallQrs(): Promise<AdminHallQrResult[]> {
  const { data, error } = await requireSupabase().rpc("admin_rotate_all_hall_qrs");
  throwOnError(error);
  return data ?? [];
}

export async function listAdminDepartments(): Promise<Department[]> {
  const { data, error } = await requireSupabase()
    .from("departments")
    .select("id,code,name,is_active")
    .order("code")
    .returns<Department[]>();
  throwOnError(error);
  return data ?? [];
}

export async function createAdminDepartment(values: Pick<Department, "code" | "name">): Promise<void> {
  const { error } = await requireSupabase()
    .from("departments")
    .insert({ code: values.code.trim().toUpperCase(), name: values.name.trim() });
  throwOnError(error);
}

export async function updateAdminDepartment(
  departmentId: string,
  values: Pick<Department, "code" | "name" | "is_active">,
): Promise<void> {
  const { error } = await requireSupabase()
    .from("departments")
    .update({ ...values, code: values.code.trim().toUpperCase(), name: values.name.trim() })
    .eq("id", departmentId);
  throwOnError(error);
}

export async function deleteAdminDepartment(departmentId: string): Promise<void> {
  const { error } = await requireSupabase().from("departments").delete().eq("id", departmentId);
  throwOnError(error);
}

export interface AdminStudentPage {
  students: Student[];
  total: number;
}

export async function listAdminStudents(options: {
  search: string;
  departmentId: string;
  level: string;
  active: "all" | "active" | "inactive";
  page: number;
  pageSize: number;
}): Promise<AdminStudentPage> {
  const { search, departmentId, level, active, page, pageSize } = options;
  let query = requireSupabase()
    .from("students")
    .select(studentColumns, { count: "exact" })
    .order("matric_number")
    .range(page * pageSize, page * pageSize + pageSize - 1);

  const term = search.trim().replace(/[,%()"'\\]/g, " ").replace(/[_*]/g, " ").trim();
  if (term) {
    query = query.or(`matric_number.ilike.%${term}%,full_name.ilike.%${term}%`);
  }
  if (departmentId) {
    query = query.eq("department_id", departmentId);
  }
  if (level) {
    const academicLevel = ([100, 200, 300, 400, 500] as AcademicLevel[])
      .find((item) => item === Number(level));
    if (academicLevel) {
      query = query.eq("level", academicLevel);
    }
  }
  if (active !== "all") {
    query = query.eq("is_active", active === "active");
  }

  const { data, count, error } = await query.returns<Student[]>();
  throwOnError(error);
  return { students: data ?? [], total: count ?? 0 };
}

export async function listAdminDevices(matricNumbers: string[]): Promise<StudentDevice[]> {
  if (!matricNumbers.length) {
    return [];
  }
  const { data, error } = await requireSupabase()
    .from("student_devices")
    .select("id,matric_number,device_id,user_agent,bound_at,is_active")
    .in("matric_number", matricNumbers)
    .returns<StudentDevice[]>();
  throwOnError(error);
  return data ?? [];
}

export async function createAdminStudent(
  values: Pick<Student, "matric_number" | "full_name" | "department_id" | "level">,
): Promise<void> {
  const { error } = await requireSupabase().from("students").insert({
    ...values,
    matric_number: values.matric_number.trim().toUpperCase(),
    full_name: values.full_name.trim(),
  });
  throwOnError(error);
}

export interface StudentImportRow {
  matric_number: string;
  full_name: string;
  department_id: string;
  level: Student["level"];
}

export async function importAdminStudents(rows: StudentImportRow[]): Promise<number> {
  const client = requireSupabase();
  let imported = 0;
  for (let offset = 0; offset < rows.length; offset += 250) {
    const batch = rows.slice(offset, offset + 250).map((row) => ({
      ...row,
      matric_number: row.matric_number.trim().toUpperCase(),
      full_name: row.full_name.trim(),
    }));
    const { error } = await client.from("students").upsert(batch, { onConflict: "matric_number" });
    if (error) {
      throw new Error(`Imported ${imported} rows before a batch failed: ${error.message}`);
    }
    imported += batch.length;
  }
  return imported;
}

export async function updateAdminStudent(
  studentId: string,
  values: Pick<Student, "full_name" | "department_id" | "level" | "is_active">,
): Promise<void> {
  const { error } = await requireSupabase()
    .from("students")
    .update({ ...values, full_name: values.full_name.trim() })
    .eq("id", studentId);
  throwOnError(error);
}

export async function unbindAdminStudentDevice(matricNumber: string): Promise<void> {
  const client = requireSupabase();
  const normalizedMatric = matricNumber.trim().toUpperCase();
  const { error: rpcError } = await client.rpc("admin_unbind_student_device", {
    p_matric_number: normalizedMatric,
  });
  if (!rpcError) {
    return;
  }

  // Fall back to direct admin table updates if the latest migration has not been applied yet.
  const isMissingFunction =
    rpcError.code === "PGRST202" || rpcError.message.toLowerCase().includes("could not find the function");
  if (!isMissingFunction) {
    throw new Error(rpcError.message);
  }

  const { error: deviceError } = await client
    .from("student_devices")
    .delete()
    .eq("matric_number", normalizedMatric);
  throwOnError(deviceError);

  const { error: studentError } = await client
    .from("students")
    .update({ auth_user_id: null })
    .eq("matric_number", normalizedMatric);
  throwOnError(studentError);
}

export async function listAdminSavedSheets(
  page: number,
  pageSize: number,
): Promise<{ sheets: SavedAttendanceSheet[]; total: number }> {
  const { data, count, error } = await requireSupabase()
    .from("saved_attendance_sheets")
    .select(sheetColumns, { count: "exact" })
    .order("created_at", { ascending: false })
    .range(page * pageSize, page * pageSize + pageSize - 1)
    .returns<SavedAttendanceSheet[]>();
  throwOnError(error);
  return { sheets: data ?? [], total: count ?? 0 };
}

export async function listAdminDeviceChanges(
  status: "ALL" | DeviceChangeRequest["status"],
  page: number,
  pageSize: number,
): Promise<{ requests: DeviceChangeRequest[]; total: number }> {
  let query = requireSupabase()
    .from("device_change_requests")
    .select(requestColumns, { count: "exact" })
    .order("created_at", { ascending: false })
    .range(page * pageSize, page * pageSize + pageSize - 1);
  if (status !== "ALL") {
    query = query.eq("status", status);
  }
  const { data, count, error } = await query.returns<DeviceChangeRequest[]>();
  throwOnError(error);
  return { requests: data ?? [], total: count ?? 0 };
}
