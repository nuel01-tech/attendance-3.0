import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { User } from "@supabase/supabase-js";
import type { AcademicLevel, Department, LectureSession, Student, StudentDevice } from "../../types/attendance";
import { QrScanner } from "../../components/QrScanner";
import {
  claimStudentDevice,
  createDeviceChangeRequest,
  getStudentByAuthUserId,
  getStudentDevice,
  listActiveDepartments,
  listAcademicLevels,
  listOpenSessionsForHall,
  listStudentDeviceChangeRequests,
  resolveHallQr,
  submitAttendance,
  type HallQrInfo,
} from "../../services/attendance";
import { getStableDeviceId, getUserAgent } from "../../lib/device";
import { distanceLabel, getCurrentLocation, haversineDistanceMeters, type DeviceLocation } from "../../lib/location";
import { extractHallToken, removeHallTokenFromAddress } from "../../lib/qr";

type BindingMode = "loading" | "enroll" | "ready" | "phone-change";

interface StudentPortalProps {
  user: User;
}

function mapStatus(status: string): string {
  if (status === "MARKED") {
    return "Attendance marked";
  }
  if (status === "CARRY_OVER_FLAG") {
    return "Carry-over attendance submitted for review";
  }
  return "Attendance was rejected";
}

export function StudentPortal({ user }: StudentPortalProps) {
  const deviceId = useMemo(getStableDeviceId, []);
  const [mode, setMode] = useState<BindingMode>("loading");
  const [departments, setDepartments] = useState<Department[]>([]);
  const [levels, setLevels] = useState<AcademicLevel[]>([]);
  const [student, setStudent] = useState<Student | null>(null);
  const [device, setDevice] = useState<StudentDevice | null>(null);
  const [requests, setRequests] = useState<Awaited<ReturnType<typeof listStudentDeviceChangeRequests>>>([]);
  const [matricNumber, setMatricNumber] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [level, setLevel] = useState<AcademicLevel | "">("");
  const [changeReason, setChangeReason] = useState("");
  const [requestingChange, setRequestingChange] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [hall, setHall] = useState<HallQrInfo | null>(null);
  const [hallToken, setHallToken] = useState("");
  const [location, setLocation] = useState<DeviceLocation | null>(null);
  const [distance, setDistance] = useState<number | null>(null);
  const [sessions, setSessions] = useState<LectureSession[]>([]);
  const [qrInput, setQrInput] = useState("");
  const [showScanner, setShowScanner] = useState(false);
  const [qrBusy, setQrBusy] = useState(false);
  const [pendingCarryover, setPendingCarryover] = useState<LectureSession | null>(null);
  const [submittingSessionId, setSubmittingSessionId] = useState("");
  const [qrError, setQrError] = useState("");
  const [attendanceNotice, setAttendanceNotice] = useState("");
  const initialQrAttempted = useRef(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [departmentRows, levelRows, profile] = await Promise.all([
          listActiveDepartments(),
          listAcademicLevels(),
          getStudentByAuthUserId(user.id),
        ]);
        if (!active) {
          return;
        }
        setDepartments(departmentRows);
        setLevels(levelRows.map((row) => row.level));
        if (!profile) {
          setMode("enroll");
          return;
        }

        setStudent(profile);
        setMatricNumber(profile.matric_number);
        setDepartmentId(profile.department_id);
        setLevel(profile.level);
        const [boundDevice, changeRows] = await Promise.all([
          getStudentDevice(profile.matric_number),
          listStudentDeviceChangeRequests(profile.matric_number),
        ]);
        if (!active) {
          return;
        }
        setDevice(boundDevice);
        setRequests(changeRows);
        setMode(
          boundDevice?.is_active && boundDevice.device_id === deviceId ? "ready" : "phone-change",
        );
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : "Could not load student details.");
          setMode("enroll");
        }
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [deviceId, user.id]);

  const bindThisDevice = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!level) {
      setError("Choose your level.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await claimStudentDevice({
        p_matric_number: matricNumber.trim().toUpperCase(),
        p_department_id: departmentId,
        p_level: level,
        p_device_id: deviceId,
        p_user_agent: getUserAgent(),
      });
      const profile = await getStudentByAuthUserId(user.id);
      setStudent(profile);
      if (result === "BOUND") {
        if (profile) {
          setDevice(await getStudentDevice(profile.matric_number));
        }
        setMode("ready");
        setNotice("Roster verified. This device is now bound to your student record.");
      } else {
        setMode("phone-change");
        setNotice("Your roster details were verified, but a different device is already bound.");
        if (profile) {
          setDevice(await getStudentDevice(profile.matric_number));
        }
      }
    } catch (bindError) {
      setError(bindError instanceof Error ? bindError.message : "Could not verify the student roster.");
    } finally {
      setBusy(false);
    }
  };

  const submitPhoneChange = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!student) {
      setError("Verify your roster before requesting a device change.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await createDeviceChangeRequest({
        matric_number: student.matric_number,
        requested_device_id: deviceId,
        reason: changeReason.trim(),
      });
      setRequests(await listStudentDeviceChangeRequests(student.matric_number));
      setRequestingChange(false);
      setChangeReason("");
      setNotice("Pending Lecturer/Admin Approval. You can use this device after it is approved.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not submit the request.");
    } finally {
      setBusy(false);
    }
  };

  const refreshBindingStatus = async () => {
    if (!student) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const [currentDevice, changeRows] = await Promise.all([
        getStudentDevice(student.matric_number),
        listStudentDeviceChangeRequests(student.matric_number),
      ]);
      setDevice(currentDevice);
      setRequests(changeRows);
      if (currentDevice?.is_active && currentDevice.device_id === deviceId) {
        setMode("ready");
        setNotice("This device is approved and ready to mark attendance.");
      }
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "Could not refresh device status.");
    } finally {
      setBusy(false);
    }
  };

  const refreshHallLocation = useCallback(async (hallInfo: HallQrInfo) => {
    setQrBusy(true);
    setQrError("");
    try {
      const coordinates = await getCurrentLocation();
      const meters = haversineDistanceMeters(
        coordinates.latitude,
        coordinates.longitude,
        hallInfo.latitude,
        hallInfo.longitude,
      );
      setLocation(coordinates);
      setDistance(meters);
      setSessions(await listOpenSessionsForHall(hallInfo.id));
      if (meters > hallInfo.allowed_radius_meters) {
        setQrError(
          `You are ${distanceLabel(meters)} from ${hallInfo.code}; the permitted radius is ${hallInfo.allowed_radius_meters} m.`,
        );
      }
    } catch (locationError) {
      setQrError(locationError instanceof Error ? locationError.message : "Could not read your location.");
    } finally {
      setQrBusy(false);
    }
  }, []);

  const processHallQr = useCallback(async (value: string) => {
    setQrError("");
    setAttendanceNotice("");
    try {
      const token = extractHallToken(value);
      const hallInfo = await resolveHallQr(token);
      setHall(hallInfo);
      setHallToken(token);
      removeHallTokenFromAddress();
      setShowScanner(false);
      setQrInput("");
      await refreshHallLocation(hallInfo);
    } catch (scanError) {
      setQrError(scanError instanceof Error ? scanError.message : "Could not read the hall QR.");
    }
  }, [refreshHallLocation]);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("hall");
    if (mode === "ready" && token && !initialQrAttempted.current) {
      initialQrAttempted.current = true;
      void processHallQr(token);
    }
  }, [mode, processHallQr]);

  const submitMark = async (session: LectureSession, isCarryoverConfirmed: boolean) => {
    if (!student || !hall || !hallToken) {
      setQrError("Scan the active lecture hall QR before marking attendance.");
      return;
    }
    setSubmittingSessionId(session.id);
    setAttendanceNotice("");
    setQrError("");
    try {
      const currentLocation = await getCurrentLocation();
      const currentDistance = haversineDistanceMeters(
        currentLocation.latitude,
        currentLocation.longitude,
        hall.latitude,
        hall.longitude,
      );
      setLocation(currentLocation);
      setDistance(currentDistance);
      if (currentDistance > hall.allowed_radius_meters) {
        throw new Error(
          `You are ${distanceLabel(currentDistance)} from ${hall.code}; move within ${hall.allowed_radius_meters} m and try again.`,
        );
      }

      const result = await submitAttendance({
        p_session_id: session.id,
        p_device_id: deviceId,
        p_student_lat: currentLocation.latitude,
        p_student_lng: currentLocation.longitude,
        p_gps_accuracy_m: currentLocation.accuracy,
        p_qr_token: hallToken,
        p_is_carryover_confirmed: isCarryoverConfirmed,
      });
      const record = result[0];
      if (!record) {
        throw new Error("The attendance service returned no result.");
      }
      setAttendanceNotice(
        record.attendance_status === "REJECTED"
          ? record.attendance_reason ?? mapStatus(record.attendance_status)
          : mapStatus(record.attendance_status),
      );
      setPendingCarryover(null);
    } catch (markError) {
      setQrError(markError instanceof Error ? markError.message : "Could not submit attendance.");
    } finally {
      setSubmittingSessionId("");
    }
  };

  const department = departments.find((item) => item.id === student?.department_id);
  const activeRequest = requests.find((request) => request.status === "PENDING");
  const canMark = Boolean(
    hall && distance !== null && distance <= hall.allowed_radius_meters && student,
  );

  return (
    <div className="space-y-5">
      {mode === "loading" ? (
        <section className="panel-card text-sm text-slate-600" role="status">Checking your roster and device…</section>
      ) : mode === "enroll" ? (
        <section className="panel-card">
          <p className="eyebrow">Student verification</p>
          <h2 className="section-title">Bind this phone</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Enter the three details exactly as they appear in the active university roster. After verification,
            they stay locked to this device.
          </p>
          <form className="mt-6 grid gap-4 sm:grid-cols-2" onSubmit={(event) => void bindThisDevice(event)}>
            <label className="field-label sm:col-span-2">
              Matric number
              <input
                autoComplete="off"
                required
                value={matricNumber}
                onChange={(event) => setMatricNumber(event.target.value.toUpperCase())}
                placeholder="e.g. CSC/2024/001"
              />
            </label>
            <label className="field-label">
              Department
              <select required value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
                <option value="">Select department</option>
                {departments.map((item) => (
                  <option key={item.id} value={item.id}>{item.code} — {item.name}</option>
                ))}
              </select>
            </label>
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
            {error && <p className="notice-error sm:col-span-2" role="alert">{error}</p>}
            <button className="button-primary sm:col-span-2" disabled={busy || departments.length === 0}>
              {busy ? "Verifying roster…" : "Verify and bind device"}
            </button>
          </form>
        </section>
      ) : (
        <>
          <section className="panel-card">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="eyebrow">Your verified profile</p>
                <h2 className="section-title">{student?.full_name ?? "Student"}</h2>
                <p className="mt-2 text-sm text-slate-600">
                  {student?.matric_number} · {department?.code ?? "Department"} · {student?.level} Level
                </p>
                <p className="mt-2 break-all text-xs text-slate-500">Bound device: {device?.device_id ?? "Pending review"}</p>
              </div>
              <span className={`status-pill ${mode === "ready" ? "status-good" : "status-warn"}`}>
                {mode === "ready" ? "Device verified" : activeRequest ? "Change pending" : "Approval required"}
              </span>
            </div>
            {notice && <p className="notice-success mt-4" role="status">{notice}</p>}
            {error && <p className="notice-error mt-4" role="alert">{error}</p>}

            {mode === "phone-change" && (
              <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                {activeRequest ? (
                  <>
                    <p className="font-bold text-amber-950">Pending Lecturer/Admin Approval</p>
                    <p className="mt-1 text-sm text-amber-900">
                      Your request was submitted {new Date(activeRequest.created_at).toLocaleString()}.
                      Attendance marking will be enabled after approval.
                    </p>
                    <button className="button-secondary mt-3" disabled={busy} onClick={() => void refreshBindingStatus()}>
                      {busy ? "Checking…" : "Refresh approval status"}
                    </button>
                  </>
                ) : requestingChange ? (
                  <form className="grid gap-3" onSubmit={(event) => void submitPhoneChange(event)}>
                    <label className="field-label">
                      Reason for changing phones
                      <textarea
                        rows={3}
                        minLength={5}
                        required
                        value={changeReason}
                        onChange={(event) => setChangeReason(event.target.value)}
                        placeholder="Briefly explain why you need to move the binding."
                      />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button className="button-primary" disabled={busy}>
                        {busy ? "Submitting…" : "Submit change request"}
                      </button>
                      <button className="button-secondary" type="button" onClick={() => setRequestingChange(false)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <p className="font-bold text-amber-950">This phone is not the active device</p>
                    <p className="mt-1 text-sm text-amber-900">
                      Requests are reviewed before the device binding is replaced.
                    </p>
                    <button className="button-primary mt-3" onClick={() => setRequestingChange(true)}>
                      Changed Phone?
                    </button>
                  </>
                )}
              </div>
            )}

            {mode === "ready" && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <p className="text-sm text-slate-600">Matric number, department, and level are locked after roster verification.</p>
                <button className="button-secondary" onClick={() => setMode("phone-change")}>Changed Phone?</button>
              </div>
            )}
          </section>

          {mode === "ready" && (
            <section className="panel-card">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="eyebrow">Mark attendance</p>
                  <h2 className="section-title">Scan your lecture hall</h2>
                  <p className="mt-2 text-sm text-slate-600">
                    Scan the hall QR or enter its QR URL/token. Location is checked before sessions are listed.
                  </p>
                </div>
                {hall && (
                  <button className="button-secondary" onClick={() => {
                    setHall(null);
                    setHallToken("");
                    setSessions([]);
                    setShowScanner(true);
                    setQrError("");
                  }}>
                    Change hall
                  </button>
                )}
              </div>

              {!hall && (
                <div className="mt-5 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(250px,0.8fr)]">
                  <div className="rounded-2xl bg-canvas p-4">
                    {showScanner ? (
                      <QrScanner onScan={(value) => void processHallQr(value)} />
                    ) : (
                      <div className="flex h-full min-h-44 flex-col items-center justify-center text-center">
                        <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-mint text-2xl">▦</div>
                        <p className="font-semibold text-ink">Use your camera to scan</p>
                        <button className="button-primary mt-3" onClick={() => setShowScanner(true)}>
                          Open QR scanner
                        </button>
                      </div>
                    )}
                  </div>
                  <form
                    className="flex flex-col justify-center gap-3"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void processHallQr(qrInput);
                    }}
                  >
                    <label className="field-label">
                      Manual QR fallback
                      <input
                        value={qrInput}
                        onChange={(event) => setQrInput(event.target.value)}
                        placeholder="Paste hall QR URL or token"
                        autoComplete="off"
                      />
                    </label>
                    <button className="button-secondary" disabled={qrBusy || !qrInput.trim()}>
                      {qrBusy ? "Checking hall…" : "Use QR value"}
                    </button>
                  </form>
                </div>
              )}

              {hall && (
                <div className="mt-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-mint p-4">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-[0.14em] text-forest">Verified hall</p>
                      <p className="mt-1 font-bold text-ink">{hall.code} · {hall.name}</p>
                    </div>
                    <p className="text-sm text-slate-700">
                      {distance === null ? "Location not checked" : `${distanceLabel(distance)} away`}
                      {location && ` · GPS ±${Math.round(location.accuracy)} m`}
                    </p>
                  </div>
                  {qrError && <p className="notice-error mt-4" role="alert">{qrError}</p>}
                  <button
                    className="button-secondary mt-3"
                    disabled={qrBusy}
                    onClick={() => void refreshHallLocation(hall)}
                  >
                    {qrBusy ? "Checking location…" : "Refresh location and sessions"}
                  </button>
                  {attendanceNotice && <p className="notice-success mt-4" role="status">{attendanceNotice}</p>}
                  <div className="mt-5">
                    <h3 className="font-bold text-ink">Active lectures</h3>
                    {sessions.length === 0 ? (
                      <p className="mt-2 rounded-2xl bg-canvas p-4 text-sm text-slate-600">
                        No active lecture sessions were found for this hall.
                      </p>
                    ) : (
                      <div className="mt-3 grid gap-3">
                        {sessions.map((session) => {
                          const departmentMatches = session.is_general_course
                            || session.department_id === student?.department_id;
                          const levelMatches = session.level === student?.level;
                          return (
                            <article key={session.id} className="rounded-2xl border border-slate-100 p-4">
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div>
                                  <p className="font-bold text-ink">{session.course_code}</p>
                                  <p className="mt-1 text-sm text-slate-600">
                                    {session.is_general_course ? "General / All Departments" : department?.code}
                                    {" · "}{session.level} Level
                                  </p>
                                  <p className="mt-1 text-xs text-slate-500">
                                    Ends {new Date(session.end_time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                  </p>
                                </div>
                                {!departmentMatches ? (
                                  <span className="status-pill status-bad">Department mismatch</span>
                                ) : levelMatches ? (
                                  <button
                                    className="button-primary"
                                    disabled={!canMark || Boolean(submittingSessionId)}
                                    onClick={() => void submitMark(session, false)}
                                  >
                                    {submittingSessionId === session.id ? "Submitting…" : "Mark attendance"}
                                  </button>
                                ) : (
                                  <button
                                    className="button-secondary"
                                    disabled={!canMark || Boolean(submittingSessionId)}
                                    onClick={() => setPendingCarryover(session)}
                                  >
                                    Confirm carry-over
                                  </button>
                                )}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {pendingCarryover && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-ink/55 p-4" role="presentation">
          <section
            aria-labelledby="carryover-title"
            aria-modal="true"
            className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl"
            role="dialog"
          >
            <p className="eyebrow">Carry-over confirmation</p>
            <h2 className="mt-2 text-xl font-extrabold text-ink" id="carryover-title">
              Confirm this course
            </h2>
            <p className="mt-3 text-sm leading-6 text-slate-700">
              You are registered as <strong>{student?.level} Level</strong>, but{" "}
              <strong>{pendingCarryover.course_code}</strong> is a{" "}
              <strong>{pendingCarryover.level} Level</strong> course. Is this a carry-over course?
            </p>
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                className="button-secondary"
                onClick={() => setPendingCarryover(null)}
                disabled={Boolean(submittingSessionId)}
              >
                No
              </button>
              <button
                className="button-primary"
                onClick={() => void submitMark(pendingCarryover, true)}
                disabled={Boolean(submittingSessionId)}
              >
                {submittingSessionId ? "Submitting…" : "Yes, it’s a Carry-Over"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
