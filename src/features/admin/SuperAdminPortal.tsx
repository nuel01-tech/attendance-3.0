import { useCallback, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import type { Department } from "../../types/attendance";
import { listAdminDepartments } from "../../services/admin";
import { FeedbackDialog } from "../../components/FeedbackDialog";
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
  const [navigationOpen, setNavigationOpen] = useState(false);
  const sections = [
    { id: "lecturer-approvals", label: "Lecturer approvals" },
    { id: "lecture-halls", label: "Lecture halls" },
    { id: "student-records", label: "Student records" },
    { id: "departments", label: "Departments" },
    { id: "saved-sheets", label: "Saved attendance" },
    { id: "device-audit", label: "Device audit" },
  ];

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
        <p className="text-sm leading-6 text-slate-700">Super Admin access is required to open this portal.</p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <FeedbackDialog message={departmentError} tone="error" onClose={() => setDepartmentError("")} />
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

      <div className="grid min-w-0 gap-5 lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start">
        <aside className="min-w-0 lg:sticky lg:top-6">
          <button
            aria-expanded={navigationOpen}
            className="button-secondary w-full justify-between lg:hidden"
            type="button"
            onClick={() => setNavigationOpen((open) => !open)}
          >
            Dashboard sections
            <span aria-hidden="true">{navigationOpen ? "−" : "+"}</span>
          </button>
          <nav
            aria-label="Super Admin dashboard sections"
            className={`${navigationOpen ? "grid" : "hidden"} mt-3 gap-1 rounded-2xl border border-slate-100 bg-white p-2 shadow-card lg:mt-0 lg:grid`}
          >
            {sections.map((section) => (
              <a
                key={section.id}
                className="rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-mint hover:text-forest focus:outline-none focus:ring-2 focus:ring-forest"
                href={`#${section.id}`}
                onClick={() => setNavigationOpen(false)}
              >
                {section.label}
              </a>
            ))}
          </nav>
        </aside>

        <div className="min-w-0 space-y-6">
          <section aria-label="Lecturer access approvals" className="scroll-mt-6" id="lecturer-approvals">
            <LecturerApprovalsPanel />
          </section>

          <section aria-label="Lecture halls" className="scroll-mt-6" id="lecture-halls">
            <HallsPanel />
          </section>

          <section aria-label="Student records" className="scroll-mt-6" id="student-records">
            {loadingDepartments ? (
              <div className="panel-card text-sm text-slate-600" role="status">Loading department options…</div>
            ) : (
              <StudentsPanel departments={departments} />
            )}
          </section>

          <section aria-label="Departments" className="scroll-mt-6" id="departments">
            <DepartmentsPanel onChanged={loadDepartments} />
          </section>

          <section aria-label="Saved attendance sheets" className="scroll-mt-6" id="saved-sheets">
            <AdminSavedSheetsPanel />
          </section>

          <section aria-label="Device audit" className="scroll-mt-6" id="device-audit">
            <AdminDeviceChangesPanel />
          </section>
        </div>
      </div>
    </div>
  );
}
