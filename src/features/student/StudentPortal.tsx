import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { User } from "@supabase/supabase-js";
import type { Department, LectureSession, Student, StudentDevice } from "../../types/attendance";
import { FeedbackDialog } from "../../components/FeedbackDialog";
import { prefetchQrScanner, QrScanner } from "../../components/QrScanner";
import {
  claimStudentDevice,
  createDeviceChangeRequest,
  getStudentByAuthUserId,
  getStudentDevice,
  listActiveDepartments,
  listOpenSessionsForHall,
  listStudentDeviceChangeRequests,
  requestStudentDeviceRecovery,
  resolveHallQr,
  restoreStudentSessionByDevice,
  submitAttendance,
  type HallQrInfo,
} from "../../services/studentAttendance";
import { getUserAgent, recoverStableDeviceId } from "../../lib/device";
import {
  distanceLabel,
  FRESH_LOCATION_MAX_AGE_MS,
  getCurrentLocation,
  haversineDistanceMeters,
  isLocationPermissionGranted,
  MAX_GPS_ACCURACY_METERS,
  startLocationWarmup,
  subscribeLocation,
  type DeviceLocation,
} from "../../lib/location";
import { extractHallToken, removeHallTokenFromAddress } from "../../lib/qr";

type BindingMode = "loading" | "enroll" | "ready" | "phone-change" | "error";

const PENDING_RECOVERY_MATRIC_KEY = "camp-oou.pending-recovery-matric";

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

function isMissingRpcError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const message = error.message.toLowerCase();
  return message.includes("could not find the function") || message.includes("pgrst202");
}

function readPendingRecoveryMatric(): string {
  try {
    return localStorage.getItem(PENDING_RECOVERY_MATRIC_KEY) ?? "";
  } catch {
    return "";
  }
}

function writePendingRecoveryMatric(matric: string): void {
  try {
    if (matric) {
      localStorage.setItem(PENDING_RECOVERY_MATRIC_KEY, matric);
    } else {
      localStorage.removeItem(PENDING_RECOVERY_MATRIC_KEY);
    }
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

export function StudentPortal({ user }: StudentPortalProps) {
  const [deviceId, setDeviceId] = useState("");
  const [mode, setMode] = useState<BindingMode>("loading");
  const [departments, setDepartments] = useState<Department[]>([]);
  const [student, setStudent] = useState<Student | null>(null);
  const [device, setDevice] = useState<StudentDevice | null>(null);
  const [requests, setRequests] = useState<Awaited<ReturnType<typeof listStudentDeviceChangeRequests>>>([]);
  const [matricNumber, setMatricNumber] = useState("");
  const [recoveryMatric, setRecoveryMatric] = useState("");
  const [recoverySubmitted, setRecoverySubmitted] = useState(false);
  const [changeReason, setChangeReason] = useState("");
  const [requestingChange, setRequestingChange] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [hall, setHall] = useState<HallQrInfo | null>(null);
  const [hallToken, setHallToken] = useState("");
  const [location, setLocation] = useState<DeviceLocation | null>(null);
  const [distance, setDistance] = useState<number | null>(null);
  const [liveAccuracyHint, setLiveAccuracyHint] = useState<number | null>(null);
  const [sessions, setSessions] = useState<LectureSession[]>([]);
  const [qrInput, setQrInput] = useState("");
  const [showScanner, setShowScanner] = useState(false);
  const [qrBusy, setQrBusy] = useState(false);
  const [pendingCarryover, setPendingCarryover] = useState<LectureSession | null>(null);
  const [submittingSessionId, setSubmittingSessionId] = useState("");
  const [qrError, setQrError] = useState("");
  const [attendanceNotice, setAttendanceNotice] = useState("");
  const initialQrAttempted = useRef(false);

  const loadBoundStudent = useCallback(async (resolvedDeviceId: string): Promise<boolean> => {
    const profile = await getStudentByAuthUserId(user.id);
    if (!profile) {
      return false;
    }

    setStudent(profile);
    setMatricNumber(profile.matric_number);
    setRecoveryMatric("");
    setRecoverySubmitted(false);
    writePendingRecoveryMatric("");

    const [boundDevice, changeRows] = await Promise.all([
      getStudentDevice(profile.matric_number),
      listStudentDeviceChangeRequests(profile.matric_number),
    ]);
    setDevice(boundDevice);
    setRequests(changeRows);
    setMode(
      boundDevice?.is_active && boundDevice.device_id === resolvedDeviceId ? "ready" : "phone-change",
    );
    return true;
  }, [user.id]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [resolvedDeviceId, departmentRows] = await Promise.all([
          recoverStableDeviceId(),
          listActiveDepartments(),
        ]);
        if (!active) return;
        setDeviceId(resolvedDeviceId);
        setDepartments(departmentRows);

        // A new anonymous Supabase session gets a new user ID after sign-out or session expiry.
        // Restore the roster link automatically when this device still holds its bound device ID.
        if (user.is_anonymous) {
          try {
            await restoreStudentSessionByDevice(resolvedDeviceId);
          } catch (restoreError) {
            if (!isMissingRpcError(restoreError)) {
              throw restoreError;
            }
          }
        }
        if (!active) return;

        const loaded = await loadBoundStudent(resolvedDeviceId);
        if (!active || loaded) return;

        const savedRecoveryMatric = readPendingRecoveryMatric();
        if (savedRecoveryMatric) {
          setRecoveryMatric(savedRecoveryMatric);
          setMatricNumber(savedRecoveryMatric);
          setRecoverySubmitted(true);
          setMode("phone-change");
        } else {
          setMode("enroll");
        }
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : "Could not load student details.");
          setMode("error");
        }
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [loadBoundStudent, user.id, user.is_anonymous]);

  // Pre-warm GPS and QR scanner chunk when the student is ready to scan.
  useEffect(() => {
    if (mode !== "ready" || hall) {
      return;
    }
    prefetchQrScanner();
    let stopWarmup = () => {};
    let cancelled = false;

    if (showScanner) {
      stopWarmup = startLocationWarmup(15_000);
    } else {
      void isLocationPermissionGranted().then((granted) => {
        if (!cancelled && granted) {
          stopWarmup = startLocationWarmup(12_000);
        }
      });
    }

    return () => {
      cancelled = true;
      stopWarmup();
    };
  }, [hall, mode, showScanner]);

  // Keep hall distance and GPS accuracy live while the student is viewing an active hall.
  useEffect(() => {
    if (mode !== "ready" || !hall) {
      return;
    }

    const unsubscribe = subscribeLocation((reading) => {
      if (!Number.isFinite(reading.accuracy)) return;
      if (reading.accuracy > MAX_GPS_ACCURACY_METERS) {
        setLiveAccuracyHint(reading.accuracy);
        return;
      }

      setLiveAccuracyHint(null);
      const meters = haversineDistanceMeters(
        reading.latitude,
        reading.longitude,
        hall.latitude,
        hall.longitude,
      );
      setLocation(reading);
      setDistance(meters);

      if (meters + reading.accuracy <= hall.allowed_radius_meters) {
        setQrError((current) => (
          current.startsWith("Your location cannot be confirmed inside")
          || current.startsWith("GPS accuracy is")
            ? ""
            : current
        ));
      }
    });

    // Cap live background GPS stream at 90s to protect battery if left open.
    const timeoutId = window.setTimeout(unsubscribe, 90_000);
    return () => {
      window.clearTimeout(timeoutId);
      unsubscribe();
    };
  }, [hall, mode]);

  const bindThisDevice = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!deviceId) return;
    const normalizedMatric = matricNumber.trim().toUpperCase();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await claimStudentDevice({
        p_matric_number: normalizedMatric,
        p_device_id: deviceId,
        p_user_agent: getUserAgent(),
      });
      const profile = await getStudentByAuthUserId(user.id);
      setStudent(profile);
      if (result === "BOUND") {
        writePendingRecoveryMatric("");
        setRecoveryMatric("");
        setRecoverySubmitted(false);
        if (profile) {
          setDevice(await getStudentDevice(profile.matric_number));
          setRequests(await listStudentDeviceChangeRequests(profile.matric_number));
        }
        setMode("ready");
        setNotice("Roster verified. This device is now bound to your student record.");
      } else {
        setRecoveryMatric(profile ? "" : normalizedMatric);
        setRecoverySubmitted(false);
        setMode("phone-change");
        setNotice(
          profile
            ? "Your roster details were verified, but a different device is already bound."
            : "This matric number is already linked to another device or previous app session. Submit a recovery request below.",
        );
        if (profile) {
          setDevice(await getStudentDevice(profile.matric_number));
          setRequests(await listStudentDeviceChangeRequests(profile.matric_number));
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
    if (!deviceId) return;
    if (!student && !recoveryMatric) {
      setError("Verify your matric number before requesting a device change.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (student) {
        await createDeviceChangeRequest({
          matric_number: student.matric_number,
          requested_device_id: deviceId,
          reason: changeReason.trim(),
        });
        setRequests(await listStudentDeviceChangeRequests(student.matric_number));
        setRequestingChange(false);
        setChangeReason("");
        setNotice("Pending Lecturer/Admin Approval. You can use this device after it is approved.");
      } else {
        const status = await requestStudentDeviceRecovery({
          p_matric_number: recoveryMatric,
          p_requested_device_id: deviceId,
          p_reason: changeReason.trim(),
        });
        writePendingRecoveryMatric(recoveryMatric);
        setRecoverySubmitted(true);
        setRequestingChange(false);
        setChangeReason("");
        setNotice(
          status === "ALREADY_PENDING"
            ? "A recovery request for this device is already pending review. Tap Refresh approval status after a lecturer or admin approves it."
            : "Pending Lecturer/Admin Approval. Tap Refresh approval status after approval to sign right back in.",
        );
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not submit the request.");
    } finally {
      setBusy(false);
    }
  };

  const refreshBindingStatus = async () => {
    if (!deviceId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      // Re-link session first in case an admin/lecturer approved device recovery or unbound the device.
      if (user.is_anonymous) {
        try {
          const restored = await restoreStudentSessionByDevice(deviceId);
          if (restored) {
            const unlocked = await loadBoundStudent(deviceId);
            if (unlocked) {
              setNotice("This device is approved and ready to mark attendance.");
              return;
            }
          }
        } catch (restoreError) {
          if (!isMissingRpcError(restoreError)) {
            throw restoreError;
          }
        }
      }

      if (student) {
        const [currentDevice, changeRows] = await Promise.all([
          getStudentDevice(student.matric_number),
          listStudentDeviceChangeRequests(student.matric_number),
        ]);
        setDevice(currentDevice);
        setRequests(changeRows);
        if (currentDevice?.is_active && currentDevice.device_id === deviceId) {
          setMode("ready");
          setNotice("This device is approved and ready to mark attendance.");
        } else {
          setNotice("Your request is still awaiting lecturer or admin review.");
        }
      } else {
        setNotice("Not approved yet. Ask your lecturer or administrator to approve your device request, then check again.");
      }
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "Could not refresh device status.");
    } finally {
      setBusy(false);
    }
  };

  const resetToEnroll = () => {
    writePendingRecoveryMatric("");
    setRecoveryMatric("");
    setRecoverySubmitted(false);
    setRequestingChange(false);
    setChangeReason("");
    setError("");
    setNotice("");
    setMode("enroll");
  };

  const applyHallLocationAndSessions = useCallback(
    async (hallInfo: HallQrInfo, locationPromise: Promise<DeviceLocation>) => {
      const [coordinates, openSessions] = await Promise.all([
        locationPromise,
        listOpenSessionsForHall(hallInfo.id),
      ]);
      const meters = haversineDistanceMeters(
        coordinates.latitude,
        coordinates.longitude,
        hallInfo.latitude,
        hallInfo.longitude,
      );
      setLocation(coordinates);
      setDistance(meters);
      setLiveAccuracyHint(null);
      setSessions(openSessions);
      if (meters + coordinates.accuracy > hallInfo.allowed_radius_meters) {
        setQrError(
          `Your location cannot be confirmed inside ${hallInfo.code}. You are ${distanceLabel(meters)} away with ±${Math.round(coordinates.accuracy)} m GPS uncertainty; move closer to the hall and retry.`,
        );
      }
    },
    [],
  );

  const refreshHallLocation = useCallback(async (hallInfo: HallQrInfo, forceFresh = false) => {
    setQrBusy(true);
    setQrError("");
    try {
      await applyHallLocationAndSessions(
        hallInfo,
        getCurrentLocation({ maxFreshAgeMs: forceFresh ? 0 : FRESH_LOCATION_MAX_AGE_MS }),
      );
    } catch (locationError) {
      setQrError(locationError instanceof Error ? locationError.message : "Could not read your location.");
    } finally {
      setQrBusy(false);
    }
  }, [applyHallLocationAndSessions]);

  const processHallQr = useCallback(async (value: string) => {
    setQrBusy(true);
    setQrError("");
    setAttendanceNotice("");
    try {
      const token = extractHallToken(value);
      // Resolve hall QR and acquire high-accuracy GPS simultaneously for 4x faster check-in.
      const locationPromise = getCurrentLocation({ maxFreshAgeMs: FRESH_LOCATION_MAX_AGE_MS });
      const hallInfo = await resolveHallQr(token);
      setHall(hallInfo);
      setHallToken(token);
      removeHallTokenFromAddress();
      setShowScanner(false);
      setQrInput("");
      await applyHallLocationAndSessions(hallInfo, locationPromise);
    } catch (scanError) {
      setQrError(scanError instanceof Error ? scanError.message : "Could not read the hall QR.");
    } finally {
      setQrBusy(false);
    }
  }, [applyHallLocationAndSessions]);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("hall");
    if (mode === "ready" && token && !initialQrAttempted.current) {
      initialQrAttempted.current = true;
      void processHallQr(token);
    }
  }, [mode, processHallQr]);

  const submitMark = async (session: LectureSession, isCarryoverConfirmed: boolean) => {
    if (!student || !hall || !hallToken || !deviceId) {
      setQrError("Scan the hall QR or enter its code before marking attendance.");
      return;
    }
    setSubmittingSessionId(session.id);
    setAttendanceNotice("");
    setQrError("");
    try {
      // Reuse the live watcher fix immediately when it is fresh (< 8s), <= 40m, and already inside the hall.
      let currentLocation: DeviceLocation | null = null;
      if (
        location
        && Date.now() - location.timestamp <= FRESH_LOCATION_MAX_AGE_MS
        && location.accuracy <= MAX_GPS_ACCURACY_METERS
      ) {
        const cachedDistance = haversineDistanceMeters(
          location.latitude,
          location.longitude,
          hall.latitude,
          hall.longitude,
        );
        if (cachedDistance + location.accuracy <= hall.allowed_radius_meters) {
          currentLocation = location;
        }
      }

      if (!currentLocation) {
        currentLocation = await getCurrentLocation({ maxFreshAgeMs: 0 });
      }

      const currentDistance = haversineDistanceMeters(
        currentLocation.latitude,
        currentLocation.longitude,
        hall.latitude,
        hall.longitude,
      );
      setLocation(currentLocation);
      setDistance(currentDistance);
      if (currentDistance + currentLocation.accuracy > hall.allowed_radius_meters) {
        throw new Error(
          `Your location cannot be confirmed inside ${hall.code}. You are ${distanceLabel(currentDistance)} away with ±${Math.round(currentLocation.accuracy)} m GPS uncertainty; move closer to the hall and retry.`,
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

  const departmentsById = useMemo(
    () => new Map(departments.map((item) => [item.id, item])),
    [departments],
  );
  const department = student ? departmentsById.get(student.department_id) : undefined;
  const activeRequest = requests.find((request) => request.status === "PENDING");
  const canMark = Boolean(
    hall &&
      distance !== null &&
      location &&
      distance + location.accuracy <= hall.allowed_radius_meters &&
      location.accuracy <= MAX_GPS_ACCURACY_METERS &&
      student,
  );

  return (
    <div className="space-y-5">
      <FeedbackDialog
        message={error || qrError || attendanceNotice || notice}
        tone={error || qrError ? "error" : "success"}
        onClose={() => {
          setError("");
          setQrError("");
          setAttendanceNotice("");
          setNotice("");
        }}
      />
      {mode === "loading" ? (
        <section className="panel-card text-sm text-slate-600" role="status">Checking your roster and device…</section>
      ) : mode === "error" ? (
        <section className="panel-card">
          <p className="eyebrow">Student access</p>
          <h2 className="section-title">Could not restore this device</h2>
          <p className="mt-4 text-sm leading-6 text-slate-600">Your device binding has not been changed. Check the connection and required Supabase setup, then retry.</p>
          <p className="mt-3 text-sm leading-6 text-slate-600">Your existing device binding has not been changed. Check the connection and required Supabase setup, then retry.</p>
          <button className="button-secondary mt-5" type="button" onClick={() => window.location.reload()}>Try again</button>
        </section>
      ) : mode === "enroll" ? (
        <section className="panel-card">
          <p className="eyebrow">Student verification</p>
          <h2 className="section-title">Sign in or bind this phone</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Enter your matric number from the official student roster. If you were signed out on a bound phone or changed phones, Camp OOU will restore or guide your recovery here.
          </p>
          <form className="mt-6 grid gap-4" onSubmit={(event) => void bindThisDevice(event)}>
            <label className="field-label">Matric number
              <input autoComplete="off" required maxLength={40} value={matricNumber} onChange={(event) => setMatricNumber(event.target.value.toUpperCase())} placeholder="e.g. CSC/2024/001" />
            </label>
            <button className="button-primary w-full" disabled={busy || departments.length === 0}>{busy ? "Verifying and registering…" : "Continue with matric number"}</button>
          </form>
        </section>
      ) : (
        <>
          <section className="panel-card">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="eyebrow">{student ? "Your verified profile" : "Device recovery"}</p>
                <h2 className="section-title">{student?.full_name ?? recoveryMatric}</h2>
                {student ? (
                  <>
                    <p className="mt-2 text-sm text-slate-600">
                      {student.matric_number} · {department?.code ?? "Department"} · {student.level} Level
                    </p>
                    <p className="mt-2 break-all text-xs text-slate-500">Bound device: {device?.device_id ?? "Pending review"}</p>
                  </>
                ) : (
                  <p className="mt-2 text-sm text-slate-600">
                    This matric number is already linked to an earlier device or app session.
                  </p>
                )}
              </div>
              <span className={`status-pill ${mode === "ready" ? "status-good" : "status-warn"}`}>
                {mode === "ready" ? "Device verified" : (activeRequest || recoverySubmitted) ? "Change pending" : "Recovery required"}
              </span>
            </div>
            {mode === "phone-change" && (
              <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                {(activeRequest || recoverySubmitted) ? (
                  <>
                    <p className="font-bold text-amber-950">Pending Lecturer/Admin Approval</p>
                    <p className="mt-1 text-sm text-amber-900">
                      {activeRequest
                        ? `Your request was submitted ${new Date(activeRequest.created_at).toLocaleString()}. `
                        : "Your device recovery request has been submitted. "}
                      Attendance marking will unlock right away after a lecturer or administrator approves it.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button className="button-primary" disabled={busy} onClick={() => void refreshBindingStatus()}>
                        {busy ? "Checking…" : "Refresh approval status"}
                      </button>
                      {!student && (
                        <button className="button-secondary" type="button" onClick={() => setRecoverySubmitted(false)}>
                          Resubmit reason
                        </button>
                      )}
                      <button className="button-secondary" type="button" onClick={resetToEnroll}>
                        Use another matric number
                      </button>
                    </div>
                  </>
                ) : (requestingChange || !student) ? (
                  <form className="grid gap-3" onSubmit={(event) => void submitPhoneChange(event)}>
                    <div className="flex flex-wrap gap-2">
                      <button
                        className="button-secondary text-xs"
                        type="button"
                        onClick={() => setChangeReason("App signed me out / browser storage reset")}
                      >
                        App signed me out
                      </button>
                      <button
                        className="button-secondary text-xs"
                        type="button"
                        onClick={() => setChangeReason("Switched to a new phone")}
                      >
                        New phone
                      </button>
                    </div>
                    <label className="field-label">
                      Reason for changing or recovering device
                      <textarea
                        rows={3}
                        minLength={5}
                        required
                        value={changeReason}
                        onChange={(event) => setChangeReason(event.target.value)}
                        placeholder="Briefly explain why you need to move or restore your device binding."
                      />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button className="button-primary" disabled={busy}>
                        {busy ? "Submitting…" : "Submit recovery request"}
                      </button>
                      {student ? (
                        <button className="button-secondary" type="button" onClick={() => setRequestingChange(false)}>
                          Cancel
                        </button>
                      ) : (
                        <button className="button-secondary" type="button" onClick={resetToEnroll}>
                          Use another matric number
                        </button>
                      )}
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
                    Scan the hall QR or enter its short hall code, such as ACR-0001. Your location is checked before attendance is available.
                  </p>
                </div>
                {hall && (
                  <button className="button-secondary" onClick={() => {
                    setHall(null);
                    setHallToken("");
                    setSessions([]);
                    setLocation(null);
                    setDistance(null);
                    setLiveAccuracyHint(null);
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
                        <button
                          className="button-primary mt-3"
                          onMouseEnter={prefetchQrScanner}
                          onFocus={prefetchQrScanner}
                          onClick={() => {
                            prefetchQrScanner();
                            setShowScanner(true);
                          }}
                        >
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
                      Hall code or QR value
                      <input
                        value={qrInput}
                        onFocus={() => {
                          startLocationWarmup(12_000);
                        }}
                        onChange={(event) => setQrInput(event.target.value)}
                        placeholder="Enter code (e.g. ACR-0001) or paste QR URL"
                        autoComplete="off"
                      />
                    </label>
                    <button className="button-secondary" disabled={qrBusy || !qrInput.trim()}>
                      {qrBusy ? "Checking hall…" : "Find hall"}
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
                      {distance === null ? "Checking GPS…" : `${distanceLabel(distance)} away`}
                      {location && ` · GPS ±${Math.round(location.accuracy)} m`}
                      {!location && liveAccuracyHint !== null && ` (refining ±${Math.round(liveAccuracyHint)} m)`}
                    </p>
                  </div>
                  <button
                    className="button-secondary mt-3"
                    disabled={qrBusy}
                    onClick={() => void refreshHallLocation(hall, true)}
                  >
                    {qrBusy ? "Checking location…" : "Refresh location and sessions"}
                  </button>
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
