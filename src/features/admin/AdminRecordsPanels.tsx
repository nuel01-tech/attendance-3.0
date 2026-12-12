import { useCallback, useEffect, useState } from "react";
import type { DeviceChangeRequest, SavedAttendanceSheet } from "../../types/attendance";
import {
  listAdminDeviceChanges,
  listAdminSavedSheets,
} from "../../services/admin";
import { reviewDeviceChange } from "../../services/attendance";
import { exportAttendanceSheet } from "../../lib/exportAttendanceSheet";
import { FeedbackDialog } from "../../components/FeedbackDialog";

const PAGE_SIZE = 50;
type RequestFilter = "ALL" | DeviceChangeRequest["status"];

export function AdminSavedSheetsPanel() {
  const [sheets, setSheets] = useState<SavedAttendanceSheet[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [exportingId, setExportingId] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const result = await listAdminSavedSheets(page, PAGE_SIZE);
    setSheets(result.sheets);
    setTotal(result.total);
  }, [page]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void load()
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load saved sheets.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [load]);

  const download = async (sheet: SavedAttendanceSheet) => {
    setExportingId(sheet.id);
    setError("");
    try {
      await exportAttendanceSheet(sheet);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "Could not export this sheet.");
    } finally {
      setExportingId("");
    }
  };

  const lastPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);
  return (
    <section className="panel-card">
      <FeedbackDialog message={error} tone="error" onClose={() => setError("")} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Attendance archive</p>
          <h2 className="section-title">Saved attendance sheets</h2>
          <p className="mt-2 text-sm text-slate-600">Browse snapshots from every lecture session and download them as Excel workbooks.</p>
        </div>
        <button className="button-secondary" disabled={loading} onClick={() => void load().catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : "Could not refresh saved sheets."))} type="button">Refresh</button>
      </div>
      {loading ? (
        <p className="mt-5 text-sm text-slate-600" role="status">Loading attendance sheets…</p>
      ) : sheets.length === 0 ? (
        <p className="mt-5 rounded-2xl bg-canvas p-4 text-sm text-slate-600">No saved attendance sheets are available.</p>
      ) : (
        <>
          <div className="mt-5 space-y-3">
            {sheets.map((sheet) => (
              <article className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-100 p-4" key={sheet.id}>
                <div>
                  <h3 className="font-bold text-ink">{sheet.course_code} · {sheet.hall_code}</h3>
                  <p className="mt-1 text-sm text-slate-600">
                    {sheet.level} Level · {sheet.total_marked} marked · {sheet.total_carryover} carry-over
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Generated {new Date(sheet.created_at).toLocaleString()} · by {sheet.generated_by}
                  </p>
                </div>
                <button className="button-primary" disabled={exportingId === sheet.id} onClick={() => void download(sheet)} type="button">
                  {exportingId === sheet.id ? "Preparing…" : "Download .xlsx"}
                </button>
              </article>
            ))}
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-500">Page {page + 1} of {lastPage + 1} · {total} sheets</p>
            <div className="flex gap-2">
              <button className="button-secondary" disabled={page === 0} onClick={() => setPage((value) => value - 1)} type="button">Previous</button>
              <button className="button-secondary" disabled={page >= lastPage} onClick={() => setPage((value) => value + 1)} type="button">Next</button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

export function AdminDeviceChangesPanel() {
  const [requests, setRequests] = useState<DeviceChangeRequest[]>([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState<RequestFilter>("PENDING");
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [reviewingId, setReviewingId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const result = await listAdminDeviceChanges(filter, page, PAGE_SIZE);
    setRequests(result.requests);
    setTotal(result.total);
  }, [filter, page]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void load()
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load device-change requests.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [load]);

  const review = async (request: DeviceChangeRequest, approve: boolean) => {
    setReviewingId(request.id);
    setError("");
    setNotice("");
    try {
      await reviewDeviceChange({ p_request_id: request.id, p_approve: approve });
      await load();
      setNotice(`${request.matric_number} device-change request ${approve ? "approved" : "rejected"}.`);
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : "Could not review this request.");
    } finally {
      setReviewingId("");
    }
  };

  const lastPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);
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
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Device audit</p>
          <h2 className="section-title">Phone-change requests</h2>
          <p className="mt-2 text-sm text-slate-600">Review requests and track decisions. Approval replaces the current device binding.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="field-label">
            Request status
            <select value={filter} onChange={(event) => { setFilter(event.target.value as RequestFilter); setPage(0); }}>
              <option value="PENDING">Pending</option><option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option><option value="ALL">All requests</option>
            </select>
          </label>
          <button className="button-secondary self-end" disabled={loading} onClick={() => void load().catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : "Could not refresh requests."))} type="button">Refresh</button>
        </div>
      </div>
      {loading ? (
        <p className="mt-5 text-sm text-slate-600" role="status">Loading device-change requests…</p>
      ) : requests.length === 0 ? (
        <p className="mt-5 rounded-2xl bg-canvas p-4 text-sm text-slate-600">No requests match this status.</p>
      ) : (
        <>
          <div className="mt-5 space-y-3">
            {requests.map((request) => (
              <article className="rounded-2xl border border-slate-100 p-4" key={request.id}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold text-ink">{request.matric_number}</h3>
                      <span className={`status-pill ${request.status === "PENDING" ? "status-warn" : "status-good"}`}>{request.status}</span>
                    </div>
                    <p className="mt-1 break-all text-sm text-slate-600">Requested device: {request.requested_device_id}</p>
                    <p className="mt-2 text-sm text-slate-700">{request.reason}</p>
                    <p className="mt-2 text-xs text-slate-500">Submitted {new Date(request.created_at).toLocaleString()}</p>
                    {request.reviewed_at && (
                      <p className="mt-1 text-xs text-slate-500">
                        Reviewed {new Date(request.reviewed_at).toLocaleString()} · reviewer {request.reviewed_by}
                      </p>
                    )}
                  </div>
                  {request.status === "PENDING" && (
                    <div className="flex gap-2">
                      <button className="button-secondary" disabled={reviewingId === request.id} onClick={() => void review(request, false)} type="button">Reject</button>
                      <button className="button-primary" disabled={reviewingId === request.id} onClick={() => void review(request, true)} type="button">
                        {reviewingId === request.id ? "Reviewing…" : "Approve"}
                      </button>
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-500">Page {page + 1} of {lastPage + 1} · {total} requests</p>
            <div className="flex gap-2">
              <button className="button-secondary" disabled={page === 0} onClick={() => setPage((value) => value - 1)} type="button">Previous</button>
              <button className="button-secondary" disabled={page >= lastPage} onClick={() => setPage((value) => value + 1)} type="button">Next</button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
