import { useCallback, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import type { Department } from "../../types/attendance";
import { listAdminDepartments } from "../../services/admin";
import { AdminDeviceChangesPanel, AdminSavedSheetsPanel } from "./AdminRecordsPanels";
import { DepartmentsPanel } from "./DepartmentsPanel";
import { HallsPanel } from "./HallsPanel";
import { StudentsPanel } from "./StudentsPanel";
import { LecturerApprovalsPanel } from "./LecturerApprovalsPanel";

type AdminView = "halls" | "students" | "departments" | "sheets" | "requests" | "lecturers";

interface SuperAdminPortalProps {
  user: User;
}

export function SuperAdminPortal({ user }: SuperAdminPortalProps) {
  const [view, setView] = useState<AdminView>("halls");
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loadingDepartments, setLoadingDepartments] = useState(true);
  const [departmentError, setDepartmentError] = useState("");

  const loadDepartments = useCallback(async () => {
    setDepartments(await listAdminDepartments());
  }, []);

  useEffect(() => {
    let active = true;
    void loadDepartments()
      .catch((error: unknown) => {
        if (active) setDepartmentError(error instanceof Error ? error.message : "Could not load departments.");
      })
      .finally(() => {
        if (active) setLoadingDepartments(false);
      });
    return () => { active = false; };
  }, [loadDepartments]);

  if (user.app_metadata.role !== "super_admin") {
    return (
      <section className="panel-card">
        <p className="notice-error">Super Admin access is required to open this portal.</p>
      </section>
    );
  }

  const menu: { id: AdminView; label: string }[] = [
    { id: "halls", label: "Lecture halls" },
    { id: "students", label: "Students" },
    { id: "departments", label: "Departments" },
    { id: "sheets", label: "Saved sheets" },
    { id: "requests", label: "Device audit" },
    { id: "lecturers", label: "Lecturer access" },
  ];

  return (
    <div className="space-y-5">
      <section className="panel-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="eyebrow">Restricted workspace</p>
            <h2 className="section-title">Super Admin Portal</h2>
            <p className="mt-2 text-sm text-slate-600">{user.email} · Manage campus attendance data and audits.</p>
          </div>
          <span className="status-pill status-good">Super Admin</span>
        </div>
      </section>

      <nav className="flex flex-wrap gap-2" aria-label="Super Admin features">
        {menu.map((item) => (
          <button
            aria-current={view === item.id ? "page" : undefined}
            className={`rounded-2xl px-4 py-2.5 text-sm font-bold transition ${
              view === item.id ? "bg-forest text-white shadow-sm" : "border border-white bg-white text-slate-700"
            }`}
            key={item.id}
            onClick={() => setView(item.id)}
            type="button"
          >
            {item.label}
          </button>
        ))}
      </nav>

      {departmentError && <p className="notice-error" role="alert">{departmentError}</p>}
      {view === "halls" && <HallsPanel />}
      {view === "students" && (
        loadingDepartments ? (
          <section className="panel-card text-sm text-slate-600" role="status">Loading department options…</section>
        ) : (
          <StudentsPanel departments={departments} />
        )
      )}
      {view === "departments" && <DepartmentsPanel onChanged={loadDepartments} />}
      {view === "sheets" && <AdminSavedSheetsPanel />}
      {view === "requests" && <AdminDeviceChangesPanel />}
      {view === "lecturers" && <LecturerApprovalsPanel />}
    </div>
  );
}
