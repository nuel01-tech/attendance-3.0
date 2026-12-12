import type {
  AcademicLevelRow,
  AttendanceRecord,
  AdminHallQrResult,
  CreateDeviceChangeRequestArgs,
  Department,
  DeviceChangeRequest,
  LectureHall,
  LectureSession,
  ResolvedHallQr,
  SavedAttendanceSheet,
  Student,
  StudentDevice,
  SubmitAttendanceRow,
} from "./attendance";

type Table<
  Row extends object,
  Insert extends object,
  Update extends object = Partial<Insert>,
> = {
  Row: Row & Record<string, unknown>;
  Insert: Insert & Record<string, unknown>;
  Update: Update & Record<string, unknown>;
  Relationships: [];
};

type HallRow = LectureHall & { qr_token: string };

export interface Database {
  public: {
    Tables: {
      departments: Table<
        Department,
        { id?: string; code: string; name: string; is_active?: boolean }
      >;
      academic_levels: Table<AcademicLevelRow, { level: AcademicLevelRow["level"]; name: string }>;
      students: Table<
        Student,
        {
          id?: string;
          matric_number: string;
          full_name: string;
          department_id: string;
          level: Student["level"];
          is_active?: boolean;
          auth_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
        }
      >;
      lecture_halls: Table<
        HallRow,
        {
          id?: string;
          code: string;
          name: string;
          latitude: number;
          longitude: number;
          allowed_radius_meters?: number;
          qr_token: string;
          is_active?: boolean;
          created_at?: string;
        }
      >;
      student_devices: Table<
        StudentDevice,
        {
          id?: string;
          matric_number: string;
          device_id: string;
          user_agent?: string | null;
          bound_at?: string;
          is_active?: boolean;
        }
      >;
      device_change_requests: Table<
        DeviceChangeRequest,
        Omit<CreateDeviceChangeRequestArgs, "matric_number"> & {
          id?: string;
          matric_number: string;
          status?: DeviceChangeRequest["status"];
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          created_at?: string;
        }
      >;
      lecture_sessions: Table<
        LectureSession,
        {
          id?: string;
          hall_id: string;
          course_code: string;
          department_id: string | null;
          is_general_course?: boolean;
          level: LectureSession["level"];
          lecturer_identifier: string;
          start_time: string;
          end_time: string;
          duration_minutes: number;
          is_active?: boolean;
        }
      >;
      lecture_session_departments: Table<
        { session_id: string; department_id: string; created_at: string },
        { session_id: string; department_id: string; created_at?: string }
      >;
      attendance_records: Table<
        AttendanceRecord,
        Omit<AttendanceRecord, "id" | "marked_at"> & {
          id?: string;
          marked_at?: string;
        }
      >;
      saved_attendance_sheets: Table<
        SavedAttendanceSheet,
        Omit<SavedAttendanceSheet, "id" | "created_at"> & {
          id?: string;
          created_at?: string;
        }
      >;
      lecturer_applications: Table<
        {
          id: string;
          user_id: string;
          full_name: string;
          lecturer_identifier: string;
          email: string;
          department_id: string | null;
          status: "PENDING" | "APPROVED" | "REJECTED";
          reviewed_by: string | null;
          reviewed_at: string | null;
          created_at: string;
        },
        {
          id?: string;
          user_id: string;
          full_name: string;
          lecturer_identifier: string;
          email: string;
          department_id?: string | null;
          status?: "PENDING" | "APPROVED" | "REJECTED";
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          created_at?: string;
        }
      >;
    };
    Views: Record<string, never>;
    Functions: {
      restore_student_session_by_device: {
        Args: { p_device_id: string };
        Returns: boolean;
      };
      claim_student_device: {
        Args: { p_matric_number: string; p_device_id: string; p_user_agent?: string | null };
        Returns: "BOUND" | "CHANGE_REQUIRED";
      };
      request_student_device_recovery: {
        Args: { p_matric_number: string; p_requested_device_id: string; p_reason: string };
        Returns: "SUBMITTED" | "ALREADY_PENDING";
      };
      admin_unbind_student_device: {
        Args: { p_matric_number: string };
        Returns: void;
      };
      current_lecturer_identifier: {
        Args: Record<string, never>;
        Returns: string | null;
      };
      current_student_matric: {
        Args: Record<string, never>;
        Returns: string | null;
      };
      delete_lecture_session: {
        Args: { p_session_id: string };
        Returns: void;
      };
      haversine_distance_m: {
        Args: {
          p_lat1: number;
          p_lng1: number;
          p_lat2: number;
          p_lng2: number;
        };
        Returns: number;
      };
      is_lecturer_or_admin: {
        Args: Record<string, never>;
        Returns: boolean;
      };
      list_department_device_change_requests: {
        Args: { p_search?: string | null };
        Returns: DeviceChangeRequest[];
      };
      list_public_departments: {
        Args: Record<string, never>;
        Returns: Pick<Department, "id" | "code" | "name">[];
      };
      is_super_admin: {
        Args: Record<string, never>;
        Returns: boolean;
      };
      lecture_session_is_open: {
        Args: {
          p_start_time: string;
          p_end_time: string;
          p_grace?: string;
        };
        Returns: boolean;
      };
      resolve_hall_qr: {
        Args: { p_qr_token: string };
        Returns: ResolvedHallQr[];
      };
      review_device_change: {
        Args: { p_request_id: string; p_approve: boolean };
        Returns: DeviceChangeRequest;
      };
      save_attendance_sheet: {
        Args: { p_session_id: string };
        Returns: string;
      };
      admin_rotate_hall_qr: {
        Args: { p_hall_id: string };
        Returns: AdminHallQrResult[];
      };
      admin_delete_hall: {
        Args: { p_hall_id: string };
        Returns: string;
      };
      admin_create_hall: {
        Args: {
          p_name: string;
          p_latitude: number;
          p_longitude: number;
          p_allowed_radius_meters: number;
          p_qr_token_hash: string;
        };
        Returns: LectureHall[];
      };
      admin_rotate_all_hall_qrs: {
        Args: Record<string, never>;
        Returns: AdminHallQrResult[];
      };
      start_lecture_session: {
        Args: {
          p_qr_token: string;
          p_course_code: string;
          p_department_ids: string[];
          p_is_general_course: boolean;
          p_level: number;
          p_duration_minutes: number;
        };
        Returns: string;
      };
      submit_attendance: {
        Args: {
          p_session_id: string;
          p_device_id: string;
          p_student_lat: number;
          p_student_lng: number;
          p_gps_accuracy_m: number;
          p_qr_token: string;
          p_is_carryover_confirmed?: boolean;
        };
        Returns: SubmitAttendanceRow[];
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
