import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import type { AcademicLevel, Department, Student, StudentDevice } from "../../types/attendance";
import {
  createAdminStudent,
  importAdminStudents,
  issueStudentActivationCode,
  listAdminDevices,
  listAdminStudents,
  unbindAdminStudentDevice,
  updateAdminStudent,
  type StudentImportRow,
} from "../../services/admin";

type ActiveFilter = "all" | "active" | "inactive";
type MappingKey = keyof StudentImportRow;
type ImportMapping = Record<MappingKey, string>;
type PreviewRow = {
  rowNumber: number;
  cells: unknown[];
  errors: string[];
  value: StudentImportRow | null;
};
type StudentEdit = Pick<Student, "full_name" | "department_id" | "level" | "is_active">;

const LEVELS: AcademicLevel[] = [100, 200, 300, 400, 500];
const PAGE_SIZE = 50;
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_IMPORT_ROWS = 1000;
const REQUIRED_FIELDS: { key: MappingKey; label: string }[] = [
  { key: "matric_number", label: "Matric number" },
  { key: "full_name", label: "Full name" },
  { key: "department_id", label: "Department code or name" },
  { key: "level", label: "Level" },
];

const blankMapping: ImportMapping = {
  matric_number: "",
  full_name: "",
  department_id: "",
  level: "",
};

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

function guessColumn(headers: string[], candidates: string[]): string {
  const index = headers.findIndex((header) => candidates.includes(normalizeHeader(header)));
  return index < 0 ? "" : String(index);
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  return String(value).trim();
}

function parseLevel(value: string): AcademicLevel | null {
  const match = value.match(/^(100|200|300|400|500)(?:\s*(?:level|lvl))?$/i);
  return match ? Number(match[1]) as AcademicLevel : null;
}

function departmentForValue(value: string, departments: Department[]): Department[] {
  const normalized = value.trim().toLocaleLowerCase();
  return departments.filter((department) =>
    department.code.toLocaleLowerCase() === normalized
    || department.name.trim().toLocaleLowerCase() === normalized,
  );
}

export function StudentsPanel({ departments }: { departments: Department[] }) {
  const [students, setStudents] = useState<Student[]>([]);
  const [devices, setDevices] = useState<StudentDevice[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [levelFilter, setLevelFilter] = useState("");
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>("all");
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyMatric, setBusyMatric] = useState("");
  const [activationCodes, setActivationCodes] = useState<Record<string, string>>({});
  const [issuingCodeFor, setIssuingCodeFor] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newStudent, setNewStudent] = useState({
    matric_number: "",
    full_name: "",
    department_id: "",
    level: "" as AcademicLevel | "",
  });
  const [editingId, setEditingId] = useState("");
  const [editValues, setEditValues] = useState<StudentEdit | null>(null);

  const [columns, setColumns] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<unknown[][]>([]);
  const [mapping, setMapping] = useState<ImportMapping>(blankMapping);
  const [importing, setImporting] = useState(false);
  const [fileName, setFileName] = useState("");

  const loadStudents = useCallback(async () => {
    const result = await listAdminStudents({
      search,
      departmentId: departmentFilter,
      level: levelFilter,
      active: activeFilter,
      page,
      pageSize: PAGE_SIZE,
    });
    const pageDevices = await listAdminDevices(result.students.map((student) => student.matric_number));
    setStudents(result.students);
    setDevices(pageDevices);
    setTotal(result.total);
  }, [activeFilter, departmentFilter, levelFilter, page, search]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void loadStudents()
        .catch((loadError: unknown) => {
          if (active) {
            setError(loadError instanceof Error ? loadError.message : "Could not load students.");
          }
        })
        .finally(() => {
          if (active) {
            setLoading(false);
          }
        });
    }, search.trim() ? 200 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [loadStudents, search]);

  const deviceByMatric = useMemo(
    () => new Map(devices.map((device) => [device.matric_number, device])),
    [devices],
  );

  const previewRows = useMemo<PreviewRow[]>(() => {
    if (!columns.length || !rawRows.length || REQUIRED_FIELDS.some(({ key }) => !mapping[key])) {
      return [];
    }

    const built = rawRows.map((cells, index) => {
      if (cells.every((cell) => cellText(cell) === "")) {
        return null;
      }

      const matric = cellText(cells[Number(mapping.matric_number)]).toUpperCase();
      const fullName = cellText(cells[Number(mapping.full_name)]);
      const departmentValue = cellText(cells[Number(mapping.department_id)]);
      const levelText = cellText(cells[Number(mapping.level)]);
      const errors: string[] = [];
      if (!matric) errors.push("Matric number is required");
      if (!fullName) errors.push("Full name is required");
      const departmentMatches = departmentForValue(departmentValue, departments);
      if (!departmentValue) {
        errors.push("Department is required");
      } else if (departmentMatches.length === 0) {
        errors.push(`Department "${departmentValue}" was not found`);
      } else if (departmentMatches.length > 1) {
        errors.push(`Department "${departmentValue}" is ambiguous; use its code`);
      }
      const level = parseLevel(levelText);
      if (!level) errors.push(`Invalid level "${levelText}"`);

      const value = errors.length === 0
        ? {
            matric_number: matric,
            full_name: fullName,
            department_id: departmentMatches[0].id,
            level: level as AcademicLevel,
          }
        : null;
      return { rowNumber: index + 2, cells, errors, value };
    }).filter((row): row is NonNullable<typeof row> => row !== null);

    const matricCounts = new Map<string, number>();
    for (const row of built) {
      if (row.value) {
        matricCounts.set(row.value.matric_number, (matricCounts.get(row.value.matric_number) ?? 0) + 1);
      }
    }
    return built.map((row) => {
      if (row.value && (matricCounts.get(row.value.matric_number) ?? 0) > 1) {
        return { ...row, value: null, errors: [...row.errors, "Matric number occurs more than once in this file"] };
      }
      return row;
    });
  }, [columns.length, departments, mapping, rawRows]);

  const importableRows = useMemo(
    () => previewRows.flatMap((row) => row.value ? [row.value] : []),
    [previewRows],
  );
  const errorRows = useMemo(
    () => previewRows.filter((row) => row.errors.length > 0),
    [previewRows],
  );

  const addStudent = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!newStudent.level) {
      setError("Choose the student's academic level.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await createAdminStudent({
        ...newStudent,
        matric_number: newStudent.matric_number.trim().toUpperCase(),
        full_name: newStudent.full_name.trim(),
        level: newStudent.level,
      });
      setNewStudent({ matric_number: "", full_name: "", department_id: "", level: "" });
      setPage(0);
      await loadStudents();
      setNotice("Student added to the roster.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not add this student.");
    } finally {
      setSaving(false);
    }
  };

  const beginEdit = (student: Student) => {
    setEditingId(student.id);
    setEditValues({
      full_name: student.full_name,
      department_id: student.department_id,
      level: student.level,
      is_active: student.is_active,
    });
  };

  const saveEdit = async (event: FormEvent<HTMLFormElement>, studentId: string) => {
    event.preventDefault();
    if (!editValues) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await updateAdminStudent(studentId, editValues);
      setEditingId("");
      setEditValues(null);
      await loadStudents();
      setNotice("Student details updated.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not update student details.");
    } finally {
      setSaving(false);
    }
  };

  const issueActivationCode = async (student: Student) => {
    setIssuingCodeFor(student.matric_number); setError(""); setNotice("");
    try {
      const code = await issueStudentActivationCode(student.matric_number);
      setActivationCodes((current) => ({ ...current, [student.matric_number]: code }));
      setNotice(`A one-time activation code was generated for ${student.matric_number}. Share it directly with that student.`);
    } catch (issueError) {
      setError(issueError instanceof Error ? issueError.message : "Could not generate an activation code.");
    } finally { setIssuingCodeFor(""); }
  };

  const unbindDevice = async (student: Student) => {
    if (!window.confirm(`Unbind the device for ${student.matric_number}? Their next device must be claimed by signing in again.`)) {
      return;
    }
    setBusyMatric(student.matric_number);
    setError("");
    setNotice("");
    try {
      await unbindAdminStudentDevice(student.matric_number);
      await loadStudents();
      setNotice(`Device binding reset for ${student.matric_number}.`);
    } catch (unbindError) {
      setError(unbindError instanceof Error ? unbindError.message : "Could not reset the device binding.");
    } finally {
      setBusyMatric("");
    }
  };

  const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError("");
    setNotice("");
    setRawRows([]);
    setColumns([]);
    setFileName("");
    if (file.size > MAX_FILE_SIZE) {
      setError("Choose a file smaller than 5 MB.");
      event.target.value = "";
      return;
    }
    try {
      const extension = file.name.split(".").pop()?.toLowerCase();
      if (!["csv", "xlsx", "xls"].includes(extension ?? "")) {
        throw new Error("Choose a .csv, .xlsx, or .xls file.");
      }
      const { default: XLSX } = await import("xlsx/dist/xlsx.full.min.js");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: false });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) {
        throw new Error("The workbook does not contain a worksheet.");
      }
      const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
        header: 1,
        raw: false,
        defval: "",
        blankrows: false,
      }) as unknown[][];
      if (rows.length < 2) {
        throw new Error("Add a header row and at least one student row.");
      }
      if (rows.length - 1 > MAX_IMPORT_ROWS) {
        throw new Error(`The file contains more than ${MAX_IMPORT_ROWS} student rows. Split it into smaller files.`);
      }
      const headers = rows[0].map((cell, index) => cellText(cell) || `Column ${index + 1}`);
      setColumns(headers);
      setRawRows(rows.slice(1));
      setMapping({
        matric_number: guessColumn(headers, ["matricnumber", "matricno", "studentid", "registrationnumber"]),
        full_name: guessColumn(headers, ["fullname", "studentname", "name"]),
        department_id: guessColumn(headers, ["departmentcode", "departmentname", "department", "deptcode", "deptname"]),
        level: guessColumn(headers, ["level", "academiclevel", "studentlevel"]),
      });
      setFileName(file.name);
    } catch (fileError) {
      setError(fileError instanceof Error ? fileError.message : "Could not read the student file.");
    } finally {
      event.target.value = "";
    }
  };

  const submitImport = async () => {
    if (!importableRows.length) {
      setError("There are no valid student rows to import.");
      return;
    }
    if (!window.confirm(
      `Import ${importableRows.length} valid students? Existing matric numbers will have their name, department, and level updated; account links and active status are preserved.`,
    )) {
      return;
    }
    setImporting(true);
    setError("");
    setNotice("");
    try {
      const count = await importAdminStudents(importableRows);
      setNotice(`${count} student rows imported successfully.`);
      setRawRows([]);
      setColumns([]);
      setFileName("");
      setPage(0);
      await loadStudents();
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : "Could not import student rows.");
    } finally {
      setImporting(false);
    }
  };

  const lastPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);

  return (
    <div className="space-y-5">
      {error && <p className="notice-error" role="alert">{error}</p>}
      {notice && <p className="notice-success" role="status">{notice}</p>}

      <section className="panel-card">
        <p className="eyebrow">Roster onboarding</p>
        <h2 className="section-title">Add a student</h2>
        <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={(event) => void addStudent(event)}>
          <label className="field-label">
            Matric number
            <input required maxLength={40} value={newStudent.matric_number} onChange={(event) => setNewStudent({ ...newStudent, matric_number: event.target.value })} />
          </label>
          <label className="field-label">
            Full name
            <input required maxLength={160} value={newStudent.full_name} onChange={(event) => setNewStudent({ ...newStudent, full_name: event.target.value })} />
          </label>
          <label className="field-label">
            Department
            <select required value={newStudent.department_id} onChange={(event) => setNewStudent({ ...newStudent, department_id: event.target.value })}>
              <option value="">Select department</option>
              {departments.map((department) => <option key={department.id} value={department.id}>{department.code} — {department.name}{department.is_active ? "" : " (inactive)"}</option>)}
            </select>
          </label>
          <label className="field-label">
            Level
            <select required value={newStudent.level} onChange={(event) => setNewStudent({ ...newStudent, level: event.target.value ? Number(event.target.value) as AcademicLevel : "" })}>
              <option value="">Select level</option>
              {LEVELS.map((level) => <option key={level} value={level}>{level} Level</option>)}
            </select>
          </label>
          <button className="button-primary sm:col-span-2" disabled={saving}>{saving ? "Adding student…" : "Add student"}</button>
        </form>
      </section>

      <section className="panel-card">
        <div>
          <p className="eyebrow">Bulk onboarding</p>
          <h2 className="section-title">Import from Excel or CSV</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Use a header row and map matric number, full name, department code or name, and level. Imports update matching matric numbers while preserving account links and active status.
          </p>
        </div>
        <label className="field-label mt-5 max-w-xl">
          Student roster file
          <input type="file" accept=".csv,.xlsx,.xls" onChange={(event) => void readFile(event)} />
        </label>
        {fileName && (
          <div className="mt-5 space-y-4">
            <p className="text-sm font-bold text-ink">File: {fileName}</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {REQUIRED_FIELDS.map(({ key, label }) => (
                <label className="field-label" key={key}>
                  {label}
                  <select
                    required
                    value={mapping[key]}
                    onChange={(event) => setMapping({ ...mapping, [key]: event.target.value })}
                  >
                    <option value="">Choose column</option>
                    {columns.map((column, index) => (
                      <option key={`${column}-${index}`} value={String(index)}>{column}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            {REQUIRED_FIELDS.some(({ key }) => !mapping[key]) && (
              <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
                Map all four required fields to preview and validate this file.
              </p>
            )}
            <div className="flex flex-wrap gap-3 text-sm">
              <span className="status-pill status-good">{importableRows.length} valid</span>
              <span className={`status-pill ${errorRows.length ? "status-warn" : "status-good"}`}>{errorRows.length} with errors</span>
              <button className="button-primary" disabled={importing || !importableRows.length} onClick={() => void submitImport()} type="button">
                {importing ? "Importing…" : `Import ${importableRows.length} valid rows`}
              </button>
            </div>
            {previewRows.length > 0 && (
              <div className="max-h-[34rem] overflow-auto rounded-2xl border border-slate-100">
                <table className="min-w-full text-left text-sm">
                  <thead className="sticky top-0 bg-canvas text-xs uppercase text-slate-600">
                    <tr><th className="p-3">File row</th><th className="p-3">Matric number</th><th className="p-3">Full name</th><th className="p-3">Department</th><th className="p-3">Level</th><th className="p-3">Validation</th></tr>
                  </thead>
                  <tbody>
                    {previewRows.map((row) => (
                      <tr className="border-t border-slate-100 align-top" key={row.rowNumber}>
                        <td className="p-3">{row.rowNumber}</td>
                        <td className="p-3">{cellText(row.cells[Number(mapping.matric_number)])}</td>
                        <td className="p-3">{cellText(row.cells[Number(mapping.full_name)])}</td>
                        <td className="p-3">{cellText(row.cells[Number(mapping.department_id)])}</td>
                        <td className="p-3">{cellText(row.cells[Number(mapping.level)])}</td>
                        <td className={`p-3 ${row.errors.length ? "font-medium text-rose-800" : "text-emerald-800"}`}>
                          {row.errors.length ? row.errors.join("; ") : "Ready"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="panel-card">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow">Roster management</p>
            <h2 className="section-title">Students <span className="text-base font-semibold text-slate-500">({total})</span></h2>
          </div>
          <button className="button-secondary" disabled={loading} onClick={() => void loadStudents().catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : "Could not refresh students."))} type="button">Refresh</button>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="field-label lg:col-span-2">
            Search name or matric number
            <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="Search roster" />
          </label>
          <label className="field-label">
            Department
            <select value={departmentFilter} onChange={(event) => { setDepartmentFilter(event.target.value); setPage(0); }}>
              <option value="">All departments</option>
              {departments.map((department) => <option key={department.id} value={department.id}>{department.code}</option>)}
            </select>
          </label>
          <label className="field-label">
            Level and status
            <div className="grid grid-cols-2 gap-2">
              <select aria-label="Filter by level" value={levelFilter} onChange={(event) => { setLevelFilter(event.target.value); setPage(0); }}>
                <option value="">All levels</option>
                {LEVELS.map((level) => <option key={level} value={level}>{level}</option>)}
              </select>
              <select aria-label="Filter by status" value={activeFilter} onChange={(event) => { setActiveFilter(event.target.value as ActiveFilter); setPage(0); }}>
                <option value="all">All status</option><option value="active">Active</option><option value="inactive">Inactive</option>
              </select>
            </div>
          </label>
        </div>
        {loading ? (
          <p className="mt-5 text-sm text-slate-600" role="status">Loading students…</p>
        ) : students.length === 0 ? (
          <p className="mt-5 rounded-2xl bg-canvas p-4 text-sm text-slate-600">No students match these filters.</p>
        ) : (
          <>
            <div className="mt-5 space-y-3">
              {students.map((student) => {
                const device = deviceByMatric.get(student.matric_number);
                const department = departments.find((item) => item.id === student.department_id);
                const isEditing = editingId === student.id && editValues;
                return (
                  <article className="rounded-2xl border border-slate-100 p-4" key={student.id}>
                    {isEditing ? (
                      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void saveEdit(event, student.id)}>
                        <label className="field-label sm:col-span-2">Full name
                          <input required value={editValues.full_name} onChange={(event) => setEditValues({ ...editValues, full_name: event.target.value })} />
                        </label>
                        <label className="field-label">Department
                          <select required value={editValues.department_id} onChange={(event) => setEditValues({ ...editValues, department_id: event.target.value })}>
                            {departments.map((item) => <option key={item.id} value={item.id}>{item.code} — {item.name}</option>)}
                          </select>
                        </label>
                        <label className="field-label">Level
                          <select value={editValues.level} onChange={(event) => setEditValues({ ...editValues, level: Number(event.target.value) as AcademicLevel })}>
                            {LEVELS.map((level) => <option key={level} value={level}>{level} Level</option>)}
                          </select>
                        </label>
                        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 sm:col-span-2">
                          <input type="checkbox" checked={editValues.is_active} onChange={(event) => setEditValues({ ...editValues, is_active: event.target.checked })} />
                          Student account is active
                        </label>
                        <div className="flex gap-2 sm:col-span-2">
                          <button className="button-primary" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
                          <button className="button-secondary" onClick={() => { setEditingId(""); setEditValues(null); }} type="button">Cancel</button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-bold text-ink">{student.full_name}</h3>
                            <span className={`status-pill ${student.is_active ? "status-good" : "status-warn"}`}>{student.is_active ? "Active" : "Inactive"}</span>
                          </div>
                          <p className="mt-1 text-sm text-slate-600">{student.matric_number} · {department?.code ?? "Unknown department"} · {student.level} Level</p>
                          <p className="mt-1 break-all text-xs text-slate-500">
                            {device?.is_active ? `Bound device: ${device.device_id}` : "No active device binding"} · {student.auth_user_id ? "Account linked" : "No sign-in account linked"}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button className="button-secondary" disabled={issuingCodeFor === student.matric_number} onClick={() => void issueActivationCode(student)} type="button">{issuingCodeFor === student.matric_number ? "Generating…" : "Issue activation code"}</button>
                          <button className="button-secondary" onClick={() => beginEdit(student)} type="button">Edit</button>
                          {device && (
                            <button className="button-secondary text-rose-700" disabled={busyMatric === student.matric_number} onClick={() => void unbindDevice(student)} type="button">
                              {busyMatric === student.matric_number ? "Resetting…" : "Unbind device"}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                    {activationCodes[student.matric_number] && (
                      <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                        <p className="text-xs font-bold uppercase tracking-wide text-emerald-900">One-time activation code · expires in 48 hours</p>
                        <div className="mt-2 flex flex-wrap items-center gap-3">
                          <code className="text-lg font-extrabold tracking-widest text-emerald-950">{activationCodes[student.matric_number]}</code>
                          <button className="button-secondary" type="button" onClick={() => void navigator.clipboard.writeText(activationCodes[student.matric_number])}>Copy code</button>
                        </div>
                        <p className="mt-2 text-xs leading-5 text-emerald-900">Share privately with the student. It can be used once to register or authorize a device change.</p>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-slate-500">Page {page + 1} of {lastPage + 1}</p>
              <div className="flex gap-2">
                <button className="button-secondary" disabled={page === 0} onClick={() => setPage((current) => current - 1)} type="button">Previous</button>
                <button className="button-secondary" disabled={page >= lastPage} onClick={() => setPage((current) => current + 1)} type="button">Next</button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
