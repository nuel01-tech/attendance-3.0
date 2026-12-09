import { useCallback, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import type { Department } from "../../types/attendance";
import { listAdminDepartments } from "../../services/admin";
import { AdminDeviceChangesPanel, AdminSavedSheetsPanel } from "./AdminRecordsPanels";
import { DepartmentsPanel } from "./DepartmentsPanel";
import { HallsPanel } from "./HallsPanel";
import { LecturerApprovalsPanel } from "./LecturerApprovalsPanel";
import { StudentsPanel } from "./StudentsPanel";

interface SuperAdminPortalProps {
  user: User;
}

export function SuperAdminPortal({ user }: SuperAdminPortalProps) {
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

  return (
    <div className="space-y-6">
      <section className="panel-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="eyebrow">Protected workspace</p>
            <h2 className="section-title">Super Admin dashboard</h2>
            <p className="mt-2 text-sm text-slate-600">{user.email} · Campus attendance oversight and access control.</p>
          </div>
          <span className="status-pill status-good">Super Admin</span>
        </div>
      </section>

      {departmentError && <p className="notice-error" role="alert">{departmentError}</p>}

      <section aria-label="Lecturer access approvals">
        <LecturerApprovalsPanel />
      </section>

      <section aria-label="Lecture halls">
        <HallsPanel />
      </section>

      <section aria-label="Student records">
        {loadingDepartments ? (
          <div className="panel-card text-sm text-slate-600" role="status">Loading department options…</div>
        ) : (
          <StudentsPanel departments={departments} />
        )}
      </section>

      <section aria-label="Departments">
        <DepartmentsPanel onChanged={loadDepartments} />
      </section>

      <section aria-label="Saved attendance sheets">
        <AdminSavedSheetsPanel />
      </section>

      <section aria-label="Device audit">
        <AdminDeviceChangesPanel />
      </section>
    </div>
  );
}
