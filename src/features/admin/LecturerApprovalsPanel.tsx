import { useCallback, useEffect, useState } from "react";
import {
  listLecturerApplications,
  reviewLecturerApplication,
  type LecturerApplication,
} from "../../services/lecturers";

export function LecturerApprovalsPanel() {
  const [applications, setApplications] = useState<LecturerApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    setApplications(await listLecturerApplications());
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
      await reviewLecturerApplication(application.id, decision);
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

  return (
    <section className="panel-card">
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
      {error && <p className="notice-error mt-4" role="alert">{error}</p>}
      {notice && <p className="notice-success mt-4" role="status">{notice}</p>}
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
                <div className="flex shrink-0 gap-2">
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
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
