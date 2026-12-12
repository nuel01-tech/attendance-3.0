import { useCallback, useEffect, useState } from "react";
import type { Department } from "../../types/attendance";
import { listActiveDepartments } from "../../services/attendance";
import { FeedbackDialog } from "../../components/FeedbackDialog";
import {
  assignLecturerDepartment,
  listApprovedLecturers,
  listLecturerApplications,
  reviewLecturerApplication,
  type LecturerApplication,
} from "../../services/lecturers";

export function LecturerApprovalsPanel() {
  const [applications, setApplications] = useState<LecturerApplication[]>([]);
  const [approvedLecturers, setApprovedLecturers] = useState<LecturerApplication[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [departmentSelections, setDepartmentSelections] = useState<Record<string, string>>({});
  const [lecturerSearch, setLecturerSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [savingDepartmentId, setSavingDepartmentId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    const [pending, approved, activeDepartments] = await Promise.all([
      listLecturerApplications(),
      listApprovedLecturers(),
      listActiveDepartments(),
    ]);
    setApplications(pending);
    setApprovedLecturers(approved);
    setDepartments(activeDepartments);
    setDepartmentSelections((current) => {
      const next = { ...current };
      for (const application of [...pending, ...approved]) {
        if (!(application.id in next)) next[application.id] = application.department_id ?? "";
      }
      return next;
    });
  }, []);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await load();
    } catch (loadError: unknown) {
      setError(loadError instanceof Error ? loadError.message : "Could not refresh lecturer applications.");
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    let active = true;
    void load()
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load lecturer applications.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [load]);

  const review = async (application: LecturerApplication, decision: "approve" | "reject") => {
    const departmentId = departmentSelections[application.id] ?? application.department_id ?? "";
    if (decision === "approve" && !departmentId) {
      setError("Select the lecturer's department before approving their application.");
      return;
    }
    const confirmed = window.confirm(
      decision === "approve"
        ? `Approve lecturer access for ${application.full_name}?`
        : `Reject the lecturer application from ${application.full_name}?`,
    );
    if (!confirmed) return;
    setBusyId(application.id);
    setError("");
    setNotice("");
    try {
      await reviewLecturerApplication(application.id, decision, departmentId || undefined);
      await load();
      setNotice(decision === "approve"
        ? `${application.full_name} has been approved. They must sign in again to refresh access.`
        : `The application from ${application.full_name} was rejected.`);
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : "Could not review this application.");
    } finally {
      setBusyId("");
    }
  };

  const saveDepartment = async (application: LecturerApplication) => {
    const departmentId = departmentSelections[application.id] ?? application.department_id ?? "";
    if (!departmentId) {
      setError("Select a department for this lecturer.");
      return;
    }
    setSavingDepartmentId(application.id);
    setError("");
    setNotice("");
    try {
      await assignLecturerDepartment(application.id, departmentId);
      await load();
      setNotice(`Department assignment saved for ${application.full_name}. They should sign out and back in for the new request permissions.`);
    } catch (saveError: unknown) {
      setError(saveError instanceof Error ? saveError.message : "Could not save this lecturer's department.");
    } finally {
      setSavingDepartmentId("");
    }
  };

  const filteredLecturers = approvedLecturers.filter((lecturer) => {
    const term = lecturerSearch.trim().toLowerCase();
    if (!term) return true;
    const department = departments.find((row) => row.id === lecturer.department_id);
    return lecturer.full_name.toLowerCase().includes(term)
      || lecturer.lecturer_identifier.toLowerCase().includes(term)
      || Boolean(department && `${department.code} ${department.name}`.toLowerCase().includes(term));
  });

  return (
    <section className="panel-card">
      <FeedbackDialog
        message={error || notice}
        tone={error ? "error" : "success"}
        onClose={() => {
          setError("");
          setNotice("");
        }}
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow">Staff access control</p>
          <h2 className="section-title">Lecturer applications</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">Review each request before lecturer permissions are granted.</p>
        </div>
        <button className="button-secondary" disabled={loading || refreshing} type="button" onClick={() => void refresh()}>
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>
      {loading ? (
        <p className="mt-6 text-sm text-slate-600" role="status">Loading applications…</p>
      ) : applications.length === 0 ? (
        <div className="mt-6 rounded-2xl bg-canvas p-6">
          <p className="font-semibold text-ink">No pending applications</p>
          <p className="mt-1 text-sm text-slate-600">New lecturer registration requests will appear here.</p>
        </div>
      ) : (
        <div className="mt-5 divide-y divide-slate-100">
          {applications.map((application) => (
            <article key={application.id} className="py-5 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="font-bold text-ink">{application.full_name}</h3>
                  {!application.email.endsWith("@login.invalid") && (
                    <p className="mt-1 break-all text-sm text-slate-600">{application.email}</p>
                  )}
                  <p className="mt-1 text-sm text-slate-600">Staff ID: <strong className="text-ink">{application.lecturer_identifier}</strong></p>
                  <p className="mt-1 text-xs text-slate-500">Submitted {new Date(application.created_at).toLocaleString()}</p>
                </div>
                <div className="grid w-full gap-3 sm:max-w-sm">
                  <label className="field-label">Confirm department
                    <select
                      value={departmentSelections[application.id] ?? application.department_id ?? ""}
                      onChange={(event) => setDepartmentSelections((current) => ({
                        ...current,
                        [application.id]: event.target.value,
                      }))}
                    >
                      <option value="">Select department</option>
                      {departments.map((department) => (
                        <option value={department.id} key={department.id}>{department.code} · {department.name}</option>
                      ))}
                    </select>
                  </label>
                  <div className="flex gap-2">
                    <button
                      className="button-primary"
                      type="button"
                      disabled={busyId === application.id}
                      onClick={() => void review(application, "approve")}
                    >{busyId === application.id ? "Processing…" : "Approve"}</button>
                    <button
                      className="button-secondary"
                      type="button"
                      disabled={busyId === application.id}
                      onClick={() => void review(application, "reject")}
                    >Reject</button>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <div className="mt-8 border-t border-slate-100 pt-6">
        <p className="eyebrow">Existing staff</p>
        <h3 className="text-lg font-bold text-ink">Lecturer departments</h3>
        <p className="mt-1 text-sm leading-6 text-slate-600">
          Assign or update departments for approved lecturers. Their department controls which student phone-change requests they can review.
        </p>
        <label className="field-label mt-4">
          Search lecturers
          <input
            type="search"
            value={lecturerSearch}
            onChange={(event) => setLecturerSearch(event.target.value)}
            placeholder="Name, lecturer ID, or department"
          />
        </label>
        {filteredLecturers.length === 0 ? (
          <p className="mt-4 rounded-2xl bg-canvas p-4 text-sm text-slate-600">No approved lecturers match this search.</p>
        ) : (
          <div className="mt-4 divide-y divide-slate-100">
            {filteredLecturers.map((lecturer) => (
              <article key={lecturer.id} className="grid gap-3 py-4 sm:grid-cols-[1fr_auto] sm:items-end">
                <div>
                  <p className="font-bold text-ink">{lecturer.full_name}</p>
                  <p className="mt-1 text-sm text-slate-600">Lecturer ID: {lecturer.lecturer_identifier}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Current department: {departments.find((department) => department.id === lecturer.department_id)?.code ?? "Not assigned"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <label className="field-label min-w-56">
                    Department
                    <select
                      value={departmentSelections[lecturer.id] ?? lecturer.department_id ?? ""}
                      onChange={(event) => setDepartmentSelections((current) => ({
                        ...current,
                        [lecturer.id]: event.target.value,
                      }))}
                    >
                      <option value="">Select department</option>
                      {departments.map((department) => (
                        <option value={department.id} key={department.id}>{department.code} · {department.name}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="button-secondary self-end"
                    type="button"
                    disabled={savingDepartmentId === lecturer.id}
                    onClick={() => void saveDepartment(lecturer)}
                  >
                    {savingDepartmentId === lecturer.id ? "Saving…" : "Save department"}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
