import type { SavedAttendanceSheet } from "../types/attendance";

export async function exportAttendanceSheet(sheet: SavedAttendanceSheet): Promise<void> {
  const { default: XLSX } = await import("xlsx/dist/xlsx.mini.min.js");
  const records = sheet.records_json ?? [];
  const marked = records
    .filter((record) => record.status === "MARKED")
    .map((record) => ({
      "Matric Number": record.matric_number,
      "Full Name": record.full_name,
      "Department Code": record.department_code,
      Department: record.department_name ?? record.department_code,
      Level: `${record.level} Level`,
      "Marked At": new Date(record.marked_at).toLocaleString(),
      "Distance (m)": Math.round(record.distance_m),
    }));
  const carryover = records
    .filter((record) => record.status === "CARRY_OVER_FLAG")
    .map((record) => ({
      "Matric Number": record.matric_number,
      "Full Name": record.full_name,
      "Department Code": record.department_code,
      Department: record.department_name ?? record.department_code,
      Level: `${record.level} Level`,
      Reason: record.reason ?? "Carry-over",
      "Marked At": new Date(record.marked_at).toLocaleString(),
      "Distance (m)": Math.round(record.distance_m),
    }));

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(marked, {
      header: ["Matric Number", "Full Name", "Department Code", "Department", "Level", "Marked At", "Distance (m)"],
    }),
    "Marked",
  );
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(carryover, {
      header: ["Matric Number", "Full Name", "Department Code", "Department", "Level", "Reason", "Marked At", "Distance (m)"],
    }),
    "Carry-over",
  );
  const safeCourse = sheet.course_code.replace(/[^A-Z0-9_-]/gi, "_");
  XLSX.writeFile(workbook, `${safeCourse}-${sheet.hall_code}-attendance.xlsx`, {
    bookType: "xlsx",
    compression: true,
  });
}
