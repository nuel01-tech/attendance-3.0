import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { User } from "@supabase/supabase-js";
import { FeedbackDialog } from "../../components/FeedbackDialog";
import type {
  AcademicLevel,
  Department,
  DeviceChangeRequest,
  LectureSession,
  SavedAttendanceSheet,
  SavedAttendanceSheetRecord,
} from "../../types/attendance";
import { exportAttendanceSheet } from "../../lib/exportAttendanceSheet";
import { QrScanner } from "../../components/QrScanner";
import {
  deleteLectureSession,
  listActiveDepartments,
  listAcademicLevels,
  listLecturerSessions,
  listPendingDeviceChanges,
  listSavedSheets,
  resolveHallQr,
  reviewDeviceChange,
  saveAttendanceSheet,
  startLectureSession,
  type HallQrInfo,
} from "../../services/attendance";
import { extractHallToken, removeHallTokenFromAddress } from "../../lib/qr";

interface LecturerPortalProps {
  user: User;
  lecturerIdentifier: string;
  showDeviceRequests: boolean;
}

function navigateToLecturerPath(path: string): void {
  window.history.pushState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function LecturerPortal({ user, lecturerIdentifier, showDeviceRequests }: LecturerPortalProps) {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [levels, setLevels] = useState<AcademicLevel[]>([]);
  const [hall, setHall] = useState<HallQrInfo | null>(null);
  const [hallToken, setHallToken] = useState("");
  const [manualQr, setManualQr] = useState("");
  const [showScanner, setShowScanner] = useState(false);
  const [qrBusy, setQrBusy] = useState(false);
  const [courseCode, setCourseCode] = useState("");
  const [selectedDepartmentIds, setSelectedDepartmentIds] = useState<string[]>([]);
  const [isGeneralCourse, setIsGeneralCourse] = useState(false);
  const [level, setLevel] = useState<AcademicLevel | "">("");
  const [duration, setDuration] = useState(60);
  const [starting, setStarting] = useState(false);
  const [sessions, setSessions] = useState<LectureSession[]>([]);
  const [sheets, setSheets] = useState<SavedAttendanceSheet[]>([]);
  const [requests, setRequests] = useState<DeviceChangeRequest[]>([]);
  const [expandedSheetId, setExpandedSheetId] = useState("");
  const [savingSessionId, setSavingSessionId] = useState("");
  const [sessionToDelete, setSessionToDelete] = useState<LectureSession | null>(null);
  const [deletingSessionId, setDeletingSessionId] = useState("");
  const [exportingSheetId, setExportingSheetId] = useState("");
  const [reviewingRequestId, setReviewingRequestId] = useState("");
  const [requestSearch, setRequestSearch] = useState("");
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const initialQrAttempted = useRef(false);

  const loadSessionsAndSheets = useCallback(async () => {
    const lecturerSessions = await listLecturerSessions(lecturerIdentifier);
    setSessions(lecturerSessions);
    setSheets(await listSavedSheets(lecturerSessions.map((session) => session.id)));
  }, [lecturerIdentifier]);

  const loadRequests = useCallback(async (search = "") => {
    setRequests(await listPendingDeviceChanges(search));
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([listActiveDepartments(), listAcademicLevels()])
      .then(([departmentRows, levelRows]) => {
        if (active) {
          setDepartments(departmentRows);
          setLevels(levelRows.map((row) => row.level));
        }
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : "Could not load lecturer options.");
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    void loadSessionsAndSheets().catch((loadError: unknown) => {
      setError(loadError instanceof Error ? loadError.message : "Could not load saved sheets.");
    });
    void loadRequests().catch((loadError: unknown) => {
      setError(loadError instanceof Error ? loadError.message : "Could not load phone requests.");
    });
  }, [loadRequests, loadSessionsAndSheets]);

  useEffect(() => {
    if (!showDeviceRequests) return;
    const timer = window.setTimeout(() => {
      setLoadingRequests(true);
      void loadRequests(requestSearch)
        .catch((loadError: unknown) => {
          setError(loadError instanceof Error ? loadError.message : "Could not search phone requests.");
        })
        .finally(() => setLoadingRequests(false));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [loadRequests, requestSearch, showDeviceRequests]);

  const processHallQr = useCallback(async (value: string) => {
    setQrBusy(true);
    setError("");
    try {
      const token = extractHallToken(value);
      if (!/^[0-9a-f]{64}$/i.test(token)) {
        throw new Error("Use the hall QR or paste its QR token to start a lecture session. Short hall codes are for student attendance lookup.");
      }
      const result = await resolveHallQr(token);
      setHall(result);
      setHallToken(token);
      setShowScanner(false);
      setManualQr("");
      removeHallTokenFromAddress();
    } catch (scanError) {
      setError(scanError instanceof Error ? scanError.message : "Could not verify the hall QR.");
    } finally {
      setQrBusy(false);
    }
  }, []);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("hall");
    if (token && !initialQrAttempted.current) {
      initialQrAttempted.current = true;
      void processHallQr(token);
    }
  }, [processHallQr]);

  const beginSession = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!hall || !hallToken || !level) {
      setError("Verify a hall QR and select a course level first.");
      return;
    }
    if (!isGeneralCourse && selectedDepartmentIds.length === 0) {
      setError("Select at least one department, or mark the course as General / All Departments.");
      return;
    }
    setStarting(true);
    setError("");
    setNotice("");
    try {
      const sessionId = await startLectureSession({
        p_qr_token: hallToken,
        p_course_code: courseCode.trim().toUpperCase(),
        p_department_ids: isGeneralCourse ? [] : selectedDepartmentIds,
        p_is_general_course: isGeneralCourse,
        p_level: level,
        p_duration_minutes: duration,
      });
      setNotice(`Session started for ${courseCode.trim().toUpperCase()} at ${hall.code}.`);
      setCourseCode("");
      await loadSessionsAndSheets();
      setExpandedSheetId(sessionId);
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : "Could not start the lecture.");
    } finally {
      setStarting(false);
    }
  };

  const updateSnapshot = async (session: LectureSession) => {
    setSavingSessionId(session.id);
    setError("");
    try {
      await saveAttendanceSheet(session.id);
      await loadSessionsAndSheets();
      setExpandedSheetId(session.id);
      setNotice(`Saved sheet updated for ${session.course_code}.`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save the attendance sheet.");
    } finally {
      setSavingSessionId("");
    }
  };

  const removeSession = async (session: LectureSession) => {
    setDeletingSessionId(session.id);
    setError("");
    setNotice("");
    try {
      await deleteLectureSession(session.id);
      setSessions((current) => current.filter((item) => item.id !== session.id));
      setSheets((current) => current.filter((sheet) => sheet.session_id !== session.id));
      setExpandedSheetId("");
      setNotice(`Session ${session.course_code} was deleted.`);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete the lecture session.");
    } finally {
      setDeletingSessionId("");
      setSessionToDelete(null);
    }
  };

  const downloadSheet = async (sheet: SavedAttendanceSheet) => {
    setExportingSheetId(sheet.id);
    setError("");
    try {
      await exportAttendanceSheet(sheet);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "Could not export the Excel workbook.");
    } finally {
      setExportingSheetId("");
    }
  };

  const handleReview = async (request: DeviceChangeRequest, approve: boolean) => {
    setReviewingRequestId(request.id);
    setError("");
    setNotice("");
    try {
      await reviewDeviceChange({ p_request_id: request.id, p_approve: approve });
      await loadRequests();
      setNotice(approve
        ? `Device change approved for ${request.matric_number}.`
        : `Device change rejected for ${request.matric_number}.`);
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : "Could not review the request.");
    } finally {
      setReviewingRequestId("");
    }
  };

  const savedSheetBySession = useMemo(
    () => new Map(sheets.map((sheet) => [sheet.session_id, sheet])),
    [sheets],
  );
  const dismissFeedback = () => {
    setError("");
    setNotice("");
  };
  const dialogs = (
    <>
      {(error || notice) && (
        <FeedbackDialog
          message={error || notice}
          tone={error ? "error" : "success"}
          onClose={dismissFeedback}
        />
      )}
      {sessionToDelete && (
        <LecturerDialog
          title="Delete lecture session?"
          message={`Delete ${sessionToDelete.course_code}? Sessions with attendance history cannot be deleted so those records remain intact.`}
          tone="error"
          cancelLabel="Cancel"
          confirmLabel={deletingSessionId === sessionToDelete.id ? "Deleting…" : "Delete session"}
          confirmDisabled={Boolean(deletingSessionId)}
          onCancel={() => {
            if (!deletingSessionId) setSessionToDelete(null);
          }}
          onConfirm={() => void removeSession(sessionToDelete)}
        />
      )}
    </>
  );

  if (showDeviceRequests) {
    return (
      <div className="min-w-0 w-full max-w-full space-y-5 overflow-x-clip">
        <section className="panel-card">
          <button
            className="button-secondary mb-4"
            type="button"
            onClick={() => navigateToLecturerPath("/lecturer")}
          >
            ← Lecturer dashboard
          </button>
          <p className="eyebrow">Department device support</p>
          <h2 className="section-title">Phone change requests</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            {user.app_metadata.role === "super_admin"
              ? "Search pending student phone-change requests across departments."
              : "Requests shown here belong to students in your approved department. Search by student name or matric number."}
          </p>
          <label className="field-label mt-5">
            Search requests
            <input
              className="min-w-0 w-full"
              type="search"
              value={requestSearch}
              onChange={(event) => setRequestSearch(event.target.value)}
              placeholder="Student name or matric number"
            />
          </label>
          <button
            className="button-secondary mt-3"
            type="button"
            disabled={loadingRequests}
            onClick={() => {
              setLoadingRequests(true);
              void loadRequests(requestSearch)
                .catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : "Could not refresh requests."))
                .finally(() => setLoadingRequests(false));
            }}
          >
            {loadingRequests ? "Searching…" : "Refresh"}
          </button>
        </section>
        {requests.length === 0 ? (
          <p className="panel-card text-sm text-slate-600">
            {loadingRequests ? "Loading requests…" : "No matching pending phone-change requests."}
          </p>
        ) : (
          <section className="panel-card min-w-0 max-w-full">
            <p className="mb-4 text-sm font-semibold text-slate-600">
              {requests.length} pending request{requests.length === 1 ? "" : "s"}
            </p>
            <div className="grid gap-3">
              {requests.map((request) => (
                <article key={request.id} className="min-w-0 max-w-full rounded-2xl border border-slate-100 p-4">
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 break-words [overflow-wrap:anywhere]">
                      <p className="font-bold text-ink">{request.student_full_name ?? "Student"} · {request.matric_number}</p>
                      <p className="mt-1 text-sm text-slate-600">
                        {request.department_code} · {request.department_name}
                      </p>
                      <p className="mt-1 break-all text-sm text-slate-600">Requested device: {request.requested_device_id}</p>
                      <p className="mt-2 text-sm text-slate-700">{request.reason}</p>
                      <p className="mt-2 text-xs text-slate-500">{new Date(request.created_at).toLocaleString()}</p>
                    </div>
                    <div className="grid w-full min-w-0 max-w-full gap-2 sm:flex sm:w-auto sm:flex-wrap">
                      <button
                        className="button-secondary w-full sm:w-auto"
                        disabled={reviewingRequestId === request.id}
                        onClick={() => void handleReview(request, false)}
                      >
                        Reject
                      </button>
                      <button
                        className="button-primary"
                        disabled={reviewingRequestId === request.id}
                        onClick={() => void handleReview(request, true)}
                      >
                        {reviewingRequestId === request.id ? "Reviewing…" : "Approve"}
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}
        {dialogs}
      </div>
    );
  }

  return (
    <div className="min-w-0 w-full max-w-full space-y-5 overflow-x-clip">
      <section className="panel-card">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="eyebrow">Lecturer workspace</p>
            <h2 className="section-title">Welcome</h2>
            <p className="mt-2 break-words text-sm text-slate-600 [overflow-wrap:anywhere]">
              {lecturerIdentifier || user.email} · Start sessions, review device requests, and manage saved sheets.
            </p>
          </div>
          <span className="status-pill status-good">Lecturer access</span>
        </div>
      </section>

      <section className="panel-card flex min-w-0 max-w-full flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="eyebrow">Student support</p>
          <h2 className="font-bold text-ink">Phone change requests</h2>
          <p className="mt-1 text-sm text-slate-600">Review requests from students in your department on a separate page.</p>
        </div>
        <button
          className="button-secondary w-full sm:w-auto"
          type="button"
          onClick={() => navigateToLecturerPath("/lecturer/device-requests")}
        >
          View requests ({requests.length})
        </button>
      </section>

      {(
        <section className="panel-card min-w-0 max-w-full">
          <p className="eyebrow">New lecture</p>
          <h2 className="section-title">Start a session</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Scan the hall QR or paste its QR token. Hall codes are available to students for attendance lookup.
          </p>

          {!hall ? (
            <div className="mt-5 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(250px,0.8fr)]">
              <div className="rounded-2xl bg-canvas p-4">
                {showScanner ? (
                  <QrScanner onScan={(value) => void processHallQr(value)} />
                ) : (
                  <div className="grid min-h-44 place-items-center text-center">
                    <div>
                      <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-mint text-2xl">▦</div>
                      <p className="font-semibold text-ink">Verify lecture hall</p>
                      <button className="button-primary mt-3" onClick={() => setShowScanner(true)}>
                        Open QR scanner
                      </button>
                    </div>
                  </div>
                )}
              </div>
              <form
                className="flex flex-col justify-center gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void processHallQr(manualQr);
                }}
              >
                <label className="field-label">
                  Manual QR fallback
                  <input
                    autoComplete="off"
                    value={manualQr}
                    onChange={(event) => setManualQr(event.target.value)}
                    placeholder="Paste hall QR URL or token"
                  />
                </label>
                <button className="button-secondary" disabled={qrBusy || !manualQr.trim()}>
                  {qrBusy ? "Checking hall…" : "Use QR value"}
                </button>
              </form>
            </div>
          ) : (
            <div className="mt-5 rounded-2xl bg-mint p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.14em] text-forest">QR verified</p>
                  <p className="mt-1 font-bold text-ink">{hall.code} · {hall.name}</p>
                </div>
                <button
                  className="button-secondary"
                  onClick={() => {
                    setHall(null);
                    setHallToken("");
                    setShowScanner(true);
                  }}
                >
                  Change hall
                </button>
              </div>
            </div>
          )}

          {hall && (
            <form className="mt-5 grid min-w-0 gap-4 sm:grid-cols-2" onSubmit={(event) => void beginSession(event)}>
              <label className="field-label">
                Course code
                <input
                  required
                  maxLength={24}
                  value={courseCode}
                  onChange={(event) => setCourseCode(event.target.value.toUpperCase())}
                  placeholder="e.g. CSC 301"
                />
              </label>
              <fieldset
                className="min-w-0 rounded-2xl border border-slate-200 p-4 sm:col-span-2"
                disabled={isGeneralCourse}
              >
                <legend className="px-1 text-sm font-semibold text-slate-700">Departments taking this course</legend>
                <p className="mb-3 text-xs leading-5 text-slate-500">
                  Select every department whose students may attend at the chosen level.
                </p>
                <div className="grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {departments.map((department) => (
                    <label
                      key={department.id}
                      className="flex min-w-0 items-start gap-3 rounded-xl border border-slate-100 p-3 text-sm"
                    >
                      <input
                        className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 text-forest focus:ring-forest"
                        type="checkbox"
                        checked={selectedDepartmentIds.includes(department.id)}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          setSelectedDepartmentIds((current) => checked
                            ? [...current, department.id]
                            : current.filter((id) => id !== department.id));
                        }}
                      />
                      <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                        <span className="block font-bold text-ink">{department.code}</span>
                        <span className="block text-xs leading-5 text-slate-600">{department.name}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="field-label">
                Level
                <select
                  required
                  value={level}
                  onChange={(event) => setLevel(
                    event.target.value ? Number(event.target.value) as AcademicLevel : "",
                  )}
                >
                  <option value="">Select level</option>
                  {levels.map((item) => <option key={item} value={item}>{item} Level</option>)}
                </select>
              </label>
              <label className="field-label">
                Duration
                <select value={duration} onChange={(event) => setDuration(Number(event.target.value))}>
                  {[30, 45, 60, 75, 90, 120, 180, 240].map((minutes) => (
                    <option key={minutes} value={minutes}>{minutes} minutes</option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-3 rounded-2xl bg-canvas p-4 text-sm font-semibold text-ink sm:col-span-2">
                <input
                  className="h-4 w-4 rounded border-slate-300 text-forest focus:ring-forest"
                  type="checkbox"
                  checked={isGeneralCourse}
                  onChange={(event) => {
                    setIsGeneralCourse(event.target.checked);
                    if (event.target.checked) setSelectedDepartmentIds([]);
                  }}
                />
                General / All Departments
              </label>
              <button className="button-primary sm:col-span-2" disabled={starting}>
                {starting ? "Starting session…" : "Start lecture session"}
              </button>
            </form>
          )}
        </section>
      )}

      {(
        <section className="panel-card min-w-0 max-w-full">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 break-words">
              <p className="eyebrow">Session archive</p>
              <h2 className="section-title">Saved Attendance Sheets</h2>
              <p className="mt-2 text-sm text-slate-600">
                Save or refresh a snapshot, inspect marked and carry-over lists, or export an Excel workbook.
              </p>
            </div>
            <button
              className="button-secondary"
              onClick={() => void loadSessionsAndSheets().catch((loadError: unknown) => {
                setError(loadError instanceof Error ? loadError.message : "Could not refresh sheets.");
              })}
            >
              Refresh
            </button>
          </div>
          {sessions.length === 0 ? (
            <p className="mt-5 rounded-2xl bg-canvas p-4 text-sm text-slate-600">
              No sessions are linked to this lecturer account yet.
            </p>
          ) : (
            <div className="mt-5 space-y-3">
              {sessions.map((session) => {
                const sheet = savedSheetBySession.get(session.id);
                const expanded = expandedSheetId === session.id && Boolean(sheet);
                return (
                  <article key={session.id} className="min-w-0 max-w-full rounded-2xl border border-slate-100 p-4">
                    <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-bold text-ink">{session.course_code}</h3>
                          {session.is_general_course && <span className="status-pill status-good">General</span>}
                        </div>
                        <p className="mt-1 text-sm text-slate-600">
                          {session.level} Level · {new Date(session.start_time).toLocaleString()}
                        </p>
                        {sheet && (
                          <p className="mt-2 text-xs text-slate-500">
                            {sheet.hall_code} · {sheet.total_marked} marked · {sheet.total_carryover} carry-over ·
                            {" "}saved {new Date(sheet.created_at).toLocaleString()}
                          </p>
                        )}
                      </div>
                      <div className="grid w-full min-w-0 max-w-full gap-2 sm:flex sm:w-auto sm:flex-wrap">
                        <button
                          className="button-secondary w-full sm:w-auto"
                          disabled={savingSessionId === session.id}
                          onClick={() => void updateSnapshot(session)}
                        >
                          {savingSessionId === session.id ? "Saving…" : sheet ? "Refresh snapshot" : "Save sheet"}
                        </button>
                        {sheet && (
                          <>
                            <button
                              className="button-secondary w-full sm:w-auto"
                              onClick={() => setExpandedSheetId(expanded ? "" : session.id)}
                            >
                              {expanded ? "Hide lists" : "Inspect"}
                            </button>
                            <button
                              className="button-primary w-full sm:w-auto"
                              disabled={exportingSheetId === sheet.id}
                              onClick={() => void downloadSheet(sheet)}
                            >
                              {exportingSheetId === sheet.id ? "Preparing…" : "Export .xlsx"}
                            </button>
                          </>
                        )}
                        <button
                          className="button-secondary w-full text-rose-700 hover:border-rose-300 hover:text-rose-800 sm:w-auto"
                          type="button"
                          onClick={() => setSessionToDelete(session)}
                        >
                          Delete session
                        </button>
                      </div>
                    </div>
                    {expanded && sheet && <SheetDetails sheet={sheet} />}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {dialogs}
    </div>
  );
}

function LecturerDialog({
  title,
  message,
  tone,
  onCancel,
  onConfirm,
  cancelLabel = "Cancel",
  confirmLabel = "OK",
  confirmDisabled = false,
}: {
  title: string;
  message: string;
  tone: "error" | "success";
  onCancel: () => void;
  onConfirm: () => void;
  cancelLabel?: string;
  confirmLabel?: string;
  confirmDisabled?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4">
      <section
        aria-labelledby="lecturer-dialog-title"
        aria-modal="true"
        className="w-full min-w-0 max-w-md rounded-3xl bg-white p-6 shadow-2xl"
        role={tone === "error" ? "alertdialog" : "dialog"}
      >
        <h2 className="text-lg font-extrabold text-ink" id="lecturer-dialog-title">{title}</h2>
        <p className="mt-3 break-words text-sm leading-6 text-slate-700 [overflow-wrap:anywhere]">{message}</p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button className="button-secondary" type="button" disabled={confirmDisabled} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            className={tone === "error" ? "button-primary bg-rose-700 hover:bg-rose-800" : "button-primary"}
            type="button"
            disabled={confirmDisabled}
            autoFocus
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}

function SheetDetails({ sheet }: { sheet: SavedAttendanceSheet }) {
  const marked = sheet.records_json.filter((record) => record.status === "MARKED");
  const carryover = sheet.records_json.filter((record) => record.status === "CARRY_OVER_FLAG");

  return (
    <div className="mt-5 grid min-w-0 gap-4 border-t border-slate-100 pt-4 lg:grid-cols-2">
      <AttendanceList title="Main attendance" rows={marked} empty="No main attendance marks in this snapshot." />
      <AttendanceList title="Carry-over review" rows={carryover} empty="No carry-over submissions in this snapshot." />
    </div>
  );
}

function AttendanceList({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: SavedAttendanceSheetRecord[];
  empty: string;
}) {
  return (
    <div className="min-w-0 max-w-full rounded-2xl bg-canvas p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h4 className="font-bold text-ink">{title}</h4>
        <span className="status-pill status-good">{rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">{empty}</p>
      ) : (
        <div className="max-h-80 space-y-2 overflow-x-hidden overflow-y-auto">
          {rows.map((row) => (
            <div key={`${row.matric_number}-${row.marked_at}`} className="min-w-0 max-w-full rounded-xl bg-white p-3">
              <p className="break-words text-sm font-bold text-ink [overflow-wrap:anywhere]">{row.full_name}</p>
              <p className="mt-1 break-words text-xs text-slate-600 [overflow-wrap:anywhere]">
                {row.matric_number} · {row.department_code} · {row.department_name ?? "Department"} · {row.level} Level
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {new Date(row.marked_at).toLocaleTimeString()} · {Math.round(row.distance_m)} m from hall
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
