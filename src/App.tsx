import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { useInstallPrompt } from "./hooks/useInstallPrompt";
import { FeedbackDialog } from "./components/FeedbackDialog";
import type { Department } from "./types/attendance";
import { getLecturerAuthEmail } from "./lib/lecturerAuth";
import { studentSupabase, supabase, supabaseConfigured } from "./lib/supabase";
import { listDepartmentsForRegistration } from "./services/attendance";

type Portal = "student" | "lecturer" | "admin";

const StudentPortal = lazy(() =>
  import("./features/student/StudentPortal").then((module) => ({ default: module.StudentPortal })),
);
const LecturerPortal = lazy(() =>
  import("./features/lecturer/LecturerPortal").then((module) => ({ default: module.LecturerPortal })),
);
const SuperAdminPortal = lazy(() =>
  import("./features/admin/SuperAdminPortal").then((module) => ({ default: module.SuperAdminPortal })),
);

function portalFromPath(pathname: string): Portal | null {
  if (pathname === "/scan") return "student";
  if (pathname === "/lecturer" || pathname.startsWith("/lecturer/")) return "lecturer";
  if (pathname === "/admin") return "admin";
  return null;
}

function defaultPortalForRole(role: unknown): Portal {
  return role === "super_admin" ? "admin" : role === "lecturer" ? "lecturer" : "student";
}

function navigateToPath(path: string): void {
  window.history.pushState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

function PublicLanding() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col justify-center px-4 py-12 sm:px-7">
      <div className="mb-16 flex items-center gap-3">
        <img src="/icon.svg" alt="" className="h-11 w-11 rounded-xl" />
        <div>
          <p className="text-sm font-extrabold tracking-tight text-ink">Camp OOU</p>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">University attendance</p>
        </div>
      </div>
      <section className="grid items-end gap-10 md:grid-cols-[1.1fr_0.9fr]">
        <div className="pb-3">
          <p className="eyebrow">A simpler campus experience</p>
          <h1 className="mt-4 max-w-2xl text-4xl font-extrabold leading-[1.08] tracking-tight text-ink sm:text-6xl">
            Attendance, made clear.
          </h1>
          <p className="mt-5 max-w-xl text-base leading-7 text-slate-600">
            A secure place for students and lecturers to manage lecture attendance at OOU.
          </p>
        </div>
        <div className="grid gap-3">
          <button
            className="group flex min-h-28 items-center justify-between rounded-2xl bg-forest px-6 py-5 text-left text-white transition hover:bg-emerald-900 focus:outline-none focus:ring-2 focus:ring-forest focus:ring-offset-2"
            onClick={() => navigateToPath("/scan")}
            type="button"
          >
            <span>
              <span className="block text-lg font-bold">Student sign in</span>
              <span className="mt-1 block text-sm text-white/75">Continue with your matric number</span>
            </span>
            <span aria-hidden="true" className="text-2xl transition-transform group-hover:translate-x-1">→</span>
          </button>
          <button
            className="group flex min-h-28 items-center justify-between rounded-2xl border border-slate-200 bg-white px-6 py-5 text-left text-ink transition hover:border-forest focus:outline-none focus:ring-2 focus:ring-forest focus:ring-offset-2"
            onClick={() => navigateToPath("/lecturer")}
            type="button"
          >
            <span>
              <span className="block text-lg font-bold">Lecturer sign in</span>
              <span className="mt-1 block text-sm text-slate-500">Sign in or request lecturer access</span>
            </span>
            <span aria-hidden="true" className="text-2xl text-forest transition-transform group-hover:translate-x-1">→</span>
          </button>
          <button
            className="group flex min-h-28 items-center justify-between rounded-2xl border border-slate-200 bg-white px-6 py-5 text-left text-ink transition hover:border-forest focus:outline-none focus:ring-2 focus:ring-forest focus:ring-offset-2"
            onClick={() => navigateToPath("/admin")}
            type="button"
          >
            <span>
              <span className="block text-lg font-bold">Super Admin sign in</span>
              <span className="mt-1 block text-sm text-slate-500">Restricted administrator access</span>
            </span>
            <span aria-hidden="true" className="text-2xl text-forest transition-transform group-hover:translate-x-1">→</span>
          </button>
        </div>
      </section>
      <footer className="mt-20 border-t border-slate-200 pt-5 text-xs text-slate-500">
        Camp OOU · Secure university attendance
      </footer>
    </main>
  );
}

function InstallGate({ state }: { state: ReturnType<typeof useInstallPrompt> }) {
  const [message, setMessage] = useState("");
  const handleInstall = async () => {
    try {
      const accepted = await state.install();
      setMessage(accepted ? "Installation accepted. Open Camp OOU from your home screen." : "Finish adding Camp OOU, then launch it from your home screen.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Installation could not be started."); }
  };
  if (state.installed) return null;
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl items-center px-4 py-10">
      <section className="panel-card w-full">
        <img src="/icon.svg" alt="" className="mb-6 h-16 w-16 rounded-2xl" />
        <p className="eyebrow">Camp OOU · Student attendance</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-ink">Install Camp OOU first.</h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">Camp OOU is designed to run from your phone's home screen. Install it before registering your matric number. If you already installed Camp OOU, launch it from your home screen and use the in-app QR scanner.</p>
        <div className="mt-6 rounded-2xl bg-canvas p-4 text-sm leading-6 text-slate-700">
          {state.isIOS ? <>
            <p className="font-bold text-ink">On iPhone or iPad</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Open this page in Safari, not a private tab or an in-app browser.</li>
              <li>Tap Share, then choose <strong>Add to Home Screen</strong>.</li>
              <li>Tap <strong>Add</strong>, close the browser tab, and launch Camp OOU from your home screen.</li>
            </ol>
          </> : <>
            <p className="font-bold text-ink">On Android or desktop</p>
            <p className="mt-2">Tap the install button when it appears. If it does not, open your browser menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>
          </>}
        </div>
        {!state.isIOS && state.canInstall && <button className="button-primary mt-5 w-full" onClick={() => void handleInstall()}>Install Camp OOU</button>}
        <FeedbackDialog message={message} tone="success" onClose={() => setMessage("")} />
        <p className="mt-6 border-t border-slate-100 pt-4 text-xs leading-5 text-slate-500">Use a normal browser window. Private/incognito browsing is unsupported because registration needs persistent device storage. Websites cannot reliably detect or block private mode.</p>
      </section>
    </main>
  );
}

function AuthPanel({ mode, onBack }: { mode: "lecturer" | "admin"; onBack: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [lecturerIdentifier, setLecturerIdentifier] = useState("");
  const [departments, setDepartments] = useState<Pick<Department, "id" | "code" | "name">[]>([]);
  const [departmentId, setDepartmentId] = useState("");
  const [registering, setRegistering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (mode !== "lecturer" || !registering) return;
    let active = true;
    void listDepartmentsForRegistration()
      .then((rows) => {
        if (active) setDepartments(rows);
      })
      .catch((departmentError: unknown) => {
        if (active) setError(departmentError instanceof Error ? departmentError.message : "Could not load departments.");
      });
    return () => { active = false; };
  }, [mode, registering]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (mode === "lecturer" && registering) {
        if (password.length < 8) throw new Error("Use a password with at least 8 characters.");
        if (!fullName.trim() || !lecturerIdentifier.trim() || !departmentId) {
          throw new Error("Enter your full name, staff identifier, and department.");
        }
        const authEmail = await getLecturerAuthEmail(lecturerIdentifier);
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: authEmail,
          password,
          options: {
            data: {
              account_type: "lecturer",
              full_name: fullName.trim(),
              lecturer_identifier: lecturerIdentifier.trim().toUpperCase(),
              department_id: departmentId,
            },
          },
        });
        if (signUpError) throw signUpError;
        if (data.session) {
          const { error: signOutError } = await supabase.auth.signOut();
          if (signOutError) throw signOutError;
          setNotice("Your lecturer application has been submitted. You can sign in after the Super Admin approves it.");
        } else {
          setRegistering(false);
          setError("Supabase did not return a session. Disable email confirmation in Supabase Authentication settings, then try signing in with your lecturer ID. If you just submitted this ID, try signing in before registering again.");
        }
      } else {
        const authEmail = mode === "lecturer"
          ? await getLecturerAuthEmail(lecturerIdentifier)
          : email.trim().toLowerCase();
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: authEmail,
          password,
        });
        if (authError) throw authError;
      }
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The request could not be completed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel-card mx-auto w-full max-w-xl">
      <button type="button" className="mb-6 text-sm font-semibold text-forest hover:underline" onClick={onBack}>← Back to Camp OOU</button>
      <p className="eyebrow">{mode === "admin" ? "Protected administrator access" : "Lecturer workspace"}</p>
      <h2 className="section-title">{mode === "admin" ? "Super Admin sign in" : registering ? "Request lecturer access" : "Lecturer sign in"}</h2>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        {mode === "admin"
          ? "This protected route is reserved for the Super Admin."
          : registering
            ? "Create an account with your lecturer ID and password. Lecturer tools unlock after Super Admin approval."
            : "Sign in with your lecturer ID and password, or request access if you are new."}
      </p>
      <form className="mt-6 grid gap-4" onSubmit={(event) => void submit(event)}>
        {mode === "lecturer" && (
          <>
            {registering && <label className="field-label">Full name
              <input autoComplete="name" required maxLength={120} value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder="Your full name" />
            </label>}
            <label className="field-label">Lecturer / staff ID
              <input autoComplete="username" required maxLength={40} value={lecturerIdentifier} onChange={(event) => setLecturerIdentifier(event.target.value.toUpperCase())} placeholder="Your lecturer ID" />
            </label>
            {registering && <label className="field-label">Department
              <select required value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
                <option value="">Select your department</option>
                {departments.map((department) => (
                  <option value={department.id} key={department.id}>{department.code} · {department.name}</option>
                ))}
              </select>
            </label>}
          </>
        )}
        {mode === "admin" && <label className="field-label">Email address
          <input type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required value={email} onChange={(event) => setEmail(event.target.value.toLowerCase())} placeholder="Administrator email" />
        </label>}
        <label className="field-label">Password
          <input type="password" autoComplete={registering ? "new-password" : "current-password"} required minLength={registering ? 8 : 1} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={registering ? "At least 8 characters" : "Password"} />
        </label>
        <FeedbackDialog
          message={error || notice}
          tone={error ? "error" : "success"}
          onClose={() => {
            setError("");
            setNotice("");
          }}
        />
        <button className="button-primary w-full" disabled={busy}>
          {busy ? "Please wait…" : registering ? "Submit lecturer application" : "Sign in"}
        </button>
      </form>
      {mode === "lecturer" && (
        <div className="mt-5 border-t border-slate-100 pt-4 text-center text-sm">
          <button
            type="button"
            className="font-semibold text-forest hover:underline"
            onClick={() => { setRegistering(!registering); setError(""); setNotice(""); }}
          >
            {registering ? "Already have an account? Sign in" : "New lecturer? Create an account"}
          </button>
        </div>
      )}
    </section>
  );
}

function LecturerPendingScreen({ session }: { session: Session }) {
  const [status, setStatus] = useState<"loading" | "PENDING" | "APPROVED" | "REJECTED" | "MISSING" | "ERROR">("loading");
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const autoRefreshed = useRef(false);

  const refreshAccess = useCallback(async () => {
    if (!supabase) return;
    setRefreshing(true);
    setError("");
    try {
      const { error: refreshError } = await supabase.auth.refreshSession();
      if (refreshError) throw refreshError;
    } catch (refreshErr) {
      setError(refreshErr instanceof Error ? refreshErr.message : "Could not refresh your access token.");
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (!supabase) return;
    void supabase
      .from("lecturer_applications")
      .select("status")
      .eq("user_id", session.user.id)
      .maybeSingle()
      .then(({ data, error: queryError }) => {
        if (!active) return;
        if (queryError) {
          setError(queryError.message);
          setStatus("ERROR");
        } else if (!data) {
          setStatus("MISSING");
        } else {
          setStatus(data.status);
          if (data.status === "APPROVED" && !autoRefreshed.current) {
            autoRefreshed.current = true;
            void refreshAccess();
          }
        }
      });
    return () => { active = false; };
  }, [refreshAccess, session.user.id]);

  const signOut = async () => {
    if (!supabase) return;
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) setError(signOutError.message);
    else navigateToPath("/");
  };

  return (
    <section className="panel-card mx-auto w-full max-w-xl">
      <FeedbackDialog message={error} tone="error" onClose={() => setError("")} />
      <p className="eyebrow">Lecturer account review</p>
      <h1 className="section-title">
        {status === "APPROVED" ? "Your account is approved" : status === "REJECTED" ? "Application not approved" : "Lecturer access is not active yet"}
      </h1>
      {status === "loading" ? (
        <p className="mt-3 text-sm text-slate-600" role="status">Checking your application status…</p>
      ) : status === "PENDING" ? (
        <p className="mt-3 text-sm leading-6 text-slate-600">Your application is waiting for Super Admin review. Lecturer tools will unlock after approval.</p>
      ) : status === "APPROVED" ? (
        <p className="mt-3 text-sm leading-6 text-slate-600">Your approval is recorded. Refresh your access token or sign out and back in if tools do not unlock immediately.</p>
      ) : status === "REJECTED" ? (
        <p className="mt-3 text-sm leading-6 text-slate-600">Your request was not approved. Please contact the Camp OOU administrator if you believe this is a mistake.</p>
      ) : status === "MISSING" ? (
        <p className="mt-3 text-sm leading-6 text-slate-600">This account has no lecturer application. Sign out and submit a lecturer access request.</p>
      ) : (
        <p className="mt-4 text-sm leading-6 text-slate-600">We could not verify your application. Try again later or sign out.</p>
      )}
      <div className="mt-6 flex flex-wrap gap-2">
        {status === "APPROVED" && (
          <button className="button-primary flex-1" disabled={refreshing} type="button" onClick={() => void refreshAccess()}>
            {refreshing ? "Refreshing access…" : "Unlock lecturer tools"}
          </button>
        )}
        <button className="button-secondary flex-1" type="button" onClick={() => void signOut()}>Sign out</button>
      </div>
    </section>
  );
}

function AuthenticatedShell({ session }: { session: Session }) {
  const [portal, setPortal] = useState<Portal>(() =>
    portalFromPath(window.location.pathname)
      ?? defaultPortalForRole(session.user.app_metadata.role),
  );
  const [signOutError, setSignOutError] = useState("");
  const user = session.user;
  const role = user.app_metadata.role as string | undefined;
  const canUseLecturerPortal = role === "lecturer" || role === "super_admin";
  const canUseStudentPortal = role !== "lecturer" && role !== "super_admin";
  const canUseAdminPortal = role === "super_admin";
  const lecturerIdentifier =
    (user.app_metadata.lecturer_identifier as string | undefined) ?? user.email ?? "";

  useEffect(() => {
    const syncPortalFromPath = () => {
      setPortal(portalFromPath(window.location.pathname) ?? defaultPortalForRole(role));
    };
    window.addEventListener("popstate", syncPortalFromPath);
    syncPortalFromPath();
    return () => window.removeEventListener("popstate", syncPortalFromPath);
  }, [role]);

  const signOut = async () => {
    if (!supabase) {
      return;
    }
    const { error } = await supabase.auth.signOut();
    if (error) {
      setSignOutError(error.message);
      return;
    }
    navigateToPath("/");
  };

  return (
    <>
      <header className="mb-6 flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">University services</p>
          <h1 className="text-xl font-extrabold tracking-tight text-ink">Camp OOU</h1>
          {!user.is_anonymous && <p className="mt-1 break-words text-sm text-slate-600 [overflow-wrap:anywhere]">{user.email}</p>}
        </div>
        {!user.is_anonymous && <button className="button-secondary" onClick={() => void signOut()}>Sign out</button>}
      </header>
      <FeedbackDialog message={signOutError} tone="error" onClose={() => setSignOutError("")} />

      {portal === "admin" ? canUseAdminPortal ? (
        <Suspense fallback={<div className="panel-card text-sm text-slate-600" role="status">Loading Super Admin tools…</div>}>
          <SuperAdminPortal user={user} />
        </Suspense>
      ) : (
        <section className="panel-card">
          <p className="text-sm leading-6 text-slate-700">Super Admin access is required for this route. Sign in with an authorized account.</p>
        </section>
      ) : portal === "lecturer" ? canUseLecturerPortal ? (
        <Suspense fallback={<div className="panel-card text-sm text-slate-600" role="status">Loading lecturer workspace…</div>}>
          <LecturerPortal
            user={user}
            lecturerIdentifier={lecturerIdentifier}
            showDeviceRequests={window.location.pathname === "/lecturer/device-requests"}
          />
        </Suspense>
      ) : (
        <section className="panel-card">
          <p className="text-sm leading-6 text-slate-700">Lecturer access is required for this route. Sign in with an authorized account.</p>
        </section>
      ) : canUseStudentPortal ? (
        <Suspense fallback={<div className="panel-card text-sm text-slate-600" role="status">Loading student portal…</div>}>
          <StudentPortal user={user} />
        </Suspense>
      ) : (
        <section className="panel-card">
          <p className="text-sm leading-6 text-slate-700">Student access is required for this route. Sign in with an authorized account.</p>
        </section>
      )}
    </>
  );
}

export default function App() {
  const installState = useInstallPrompt();
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const [authAttempt, setAuthAttempt] = useState(0);
  const [pathname, setPathname] = useState(window.location.pathname);

  useEffect(() => {
    const syncPathname = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", syncPathname);
    return () => window.removeEventListener("popstate", syncPathname);
  }, []);

  const isAdminRoute = pathname === "/admin";
  const isLecturerRoute = pathname === "/lecturer" || pathname === "/lecturer/device-requests";
  const isStudentRoute = pathname === "/scan";
  const isStaffRoute = isLecturerRoute || isAdminRoute;

  const retryAuth = useCallback(() => {
    setAuthError("");
    setAuthAttempt((count) => count + 1);
  }, []);

  useEffect(() => {
    // Student and staff identities must never share one persisted Supabase session.
    const authClient = isStudentRoute ? studentSupabase : supabase;
    if (!authClient || (isStudentRoute && !installState.installed)) {
      setAuthLoading(false);
      setSession(null);
      return;
    }

    let active = true;
    let reauthAttempted = false;
    let recoveringSession = false;
    setAuthLoading(true);
    setAuthError("");

    const ensureAnonymousStudentSession = async () => {
      if (recoveringSession) return;
      recoveringSession = true;
      try {
        // Clear any corrupted/expired local token first so signInAnonymously never gets wedged.
        await authClient.auth.signOut({ scope: "local" }).catch(() => undefined);
        const { data: anonData, error: anonError } = await authClient.auth.signInAnonymously();
        if (anonError) throw anonError;
        if (active) {
          setSession(anonData.session);
        }
      } finally {
        recoveringSession = false;
      }
    };

    const { data: listener } = authClient.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      if (recoveringSession) return;
      if (!nextSession && isStudentRoute && event === "SIGNED_OUT" && !reauthAttempted) {
        // Automatically recover if Supabase pushes the student out due to an expired/invalid refresh token.
        reauthAttempted = true;
        setAuthLoading(true);
        void ensureAnonymousStudentSession()
          .catch((error: unknown) => {
            if (active) {
              setSession(null);
              setAuthError(error instanceof Error ? error.message : "Could not restore your student session.");
            }
          })
          .finally(() => {
            if (active) setAuthLoading(false);
          });
        return;
      }
      setSession(nextSession);
      setAuthError("");
      setAuthLoading(false);
    });

    void (async () => {
      try {
        const { data, error } = await authClient.auth.getSession();
        if (error) {
          if (isStudentRoute) {
            await ensureAnonymousStudentSession();
            return;
          }
          throw error;
        }
        if (!active) return;

        if (data.session) {
          setSession(data.session);
        } else if (isStudentRoute) {
          await ensureAnonymousStudentSession();
        } else {
          setSession(null);
        }
      } catch (error) {
        if (active) {
          setSession(null);
          setAuthError(error instanceof Error ? error.message : "Could not start a secure app session.");
        }
      } finally {
        if (active) setAuthLoading(false);
      }
    })();

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [authAttempt, installState.installed, isStaffRoute, isStudentRoute]);

  return (
    <>
      {!supabaseConfigured ? (
        <main className="mx-auto min-h-screen max-w-3xl px-4 py-10"><section className="panel-card">
          <p className="eyebrow">Configuration required</p><h1 className="section-title">Connect Camp OOU to Supabase</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">Add the Supabase project URL and publishable key to Netlify. Never put a service-role key in the browser.</p>
        </section></main>
      ) : !installState.installed && isStudentRoute ? <InstallGate state={installState} /> : (
        <main className="mx-auto min-h-screen w-full min-w-0 max-w-6xl overflow-x-clip px-4 pb-12 pt-5 sm:px-7 sm:pt-8">
          <div className="mb-5 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-500"><span className="h-2 w-2 rounded-full bg-forest" />Camp OOU · University attendance</div>
          {authLoading ? <div className="panel-card text-sm text-slate-600" role="status">Preparing Camp OOU…</div> :
            authError ? <section className="panel-card"><FeedbackDialog message={authError} tone="error" onClose={() => setAuthError("")} /><p className="eyebrow">Secure connection</p><h1 className="section-title">Camp OOU could not start</h1><p className="mt-3 text-sm leading-6 text-slate-600">Check your internet connection and verify Anonymous Sign-Ins are enabled under Supabase Authentication settings.</p><div className="mt-4 flex flex-wrap gap-2"><button className="button-primary" type="button" onClick={retryAuth}>Retry sign in</button><button className="button-secondary" type="button" onClick={() => navigateToPath("/")}>Back to home</button></div></section> :
            session?.user.is_anonymous && isStaffRoute ? <AuthPanel mode={isAdminRoute ? "admin" : "lecturer"} onBack={() => navigateToPath("/")} /> :
            session?.user.is_anonymous && pathname === "/" ? <PublicLanding /> :
            session && !session.user.is_anonymous && !["lecturer", "super_admin"].includes(String(session.user.app_metadata.role ?? "")) ? <LecturerPendingScreen session={session} /> :
            session ? <AuthenticatedShell session={session} /> :
            pathname === "/" ? <PublicLanding /> :
            isStudentRoute ? <section className="panel-card"><p className="eyebrow">Student access</p><h1 className="section-title">Student sign-in needs attention</h1><p className="mt-2 text-sm text-slate-600">Your student session was closed. Tap retry to start a new session on this device.</p><div className="mt-4 flex flex-wrap gap-2"><button className="button-primary" type="button" onClick={retryAuth}>Retry sign in</button><button className="button-secondary" type="button" onClick={() => navigateToPath("/")}>Back to home</button></div></section> :
            <AuthPanel mode={isAdminRoute ? "admin" : "lecturer"} onBack={() => navigateToPath("/")} />}
          <footer className="mt-8 text-center text-xs text-slate-500">Attendance checks require location permission and an active internet connection.</footer>
        </main>
      )}
    </>
  );
}
