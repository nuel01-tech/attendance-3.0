import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { useInstallPrompt } from "./hooks/useInstallPrompt";
import { supabase, supabaseConfigured } from "./lib/supabase";
import { LecturerPortal } from "./features/lecturer/LecturerPortal";
import { StudentPortal } from "./features/student/StudentPortal";

type Portal = "student" | "lecturer" | "admin";
const SuperAdminPortal = lazy(() =>
  import("./features/admin/SuperAdminPortal").then((module) => ({ default: module.SuperAdminPortal })),
);

function portalFromPath(pathname: string): Portal | null {
  if (pathname === "/scan") return "student";
  if (pathname === "/lecturer") return "lecturer";
  if (pathname === "/admin") return "admin";
  return null;
}

function defaultPortalForRole(role: unknown): Portal {
  return role === "super_admin" ? "admin" : role === "lecturer" ? "lecturer" : "student";
}

function pathForPortal(portal: Portal): string {
  return portal === "admin" ? "/admin" : portal === "lecturer" ? "/lecturer" : "/scan";
}

function InstallCard() {
  const { canInstall, install, installed, isIOS } = useInstallPrompt();
  const [message, setMessage] = useState("");

  const handleInstall = async () => {
    try {
      const accepted = await install();
      setMessage(accepted ? "Installed. You can open Attendance from your home screen." : "");
    } catch (installError) {
      setMessage(installError instanceof Error ? installError.message : "Installation could not be started.");
    }
  };

  return (
    <section className="flex flex-col gap-4 rounded-3xl border border-white bg-white/90 p-5 shadow-card sm:flex-row sm:items-center sm:justify-between sm:p-6">
      <div className="flex items-start gap-4">
        <img src="/icon.svg" alt="" className="h-14 w-14 rounded-2xl" />
        <div>
          <p className="text-sm font-bold uppercase tracking-[0.16em] text-forest">Install the app</p>
          <h2 className="mt-1 text-lg font-bold text-ink">Attendance, ready on your phone</h2>
          <p className="mt-1 max-w-xl text-sm leading-6 text-slate-600">
            Add the PWA to your home screen for a faster, app-like launch. An internet connection is
            required to verify and submit attendance.
          </p>
          {message && <p className="mt-2 text-sm font-semibold text-forest" role="status">{message}</p>}
        </div>
      </div>
      {installed ? (
        <span className="rounded-full bg-mint px-4 py-2 text-sm font-semibold text-forest">
          Installed
        </span>
      ) : canInstall ? (
        <button className="button-primary shrink-0" onClick={() => void handleInstall()}>
          Install PWA
        </button>
      ) : (
        <div className="max-w-xs rounded-2xl bg-canvas px-4 py-3 text-sm text-slate-600">
          {isIOS
            ? <>In Safari, tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.</>
            : <>Open the browser menu and choose <strong>Install app</strong> or <strong>Add to Home Screen</strong>.</>}
        </div>
      )}
    </section>
  );
}

function AuthPanel() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSignUp, setIsSignUp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase) {
      return;
    }
    setBusy(true);
    setMessage("");
    setError("");
    try {
      if (isSignUp) {
        const { data, error: authError } = await supabase.auth.signUp({ email, password });
        if (authError) {
          throw authError;
        }
        setMessage(data.session
          ? "Account created. Continue with your student or lecturer portal."
          : "Account created. Check your email to confirm, then sign in.");
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
        if (authError) {
          throw authError;
        }
      }
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel-card mx-auto w-full max-w-xl">
      <p className="eyebrow">Secure access</p>
      <h2 className="section-title">{isSignUp ? "Create your account" : "Sign in to continue"}</h2>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        Student accounts must match the university roster. Lecturer access is assigned by an administrator.
      </p>
      <form className="mt-6 grid gap-4" onSubmit={(event) => void submit(event)}>
        <label className="field-label">
          University email
          <input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="name@university.edu"
          />
        </label>
        <label className="field-label">
          Password
          <input
            type="password"
            autoComplete={isSignUp ? "new-password" : "current-password"}
            minLength={8}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="At least 8 characters"
          />
        </label>
        {error && <p className="notice-error" role="alert">{error}</p>}
        {message && <p className="notice-success" role="status">{message}</p>}
        <button className="button-primary w-full" disabled={busy}>
          {busy ? "Please wait…" : isSignUp ? "Create account" : "Sign in"}
        </button>
      </form>
      <button
        className="mt-4 text-sm font-semibold text-forest hover:underline"
        onClick={() => {
          setIsSignUp((current) => !current);
          setMessage("");
          setError("");
        }}
        type="button"
      >
        {isSignUp ? "Already have an account? Sign in" : "New here? Create an account"}
      </button>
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

  const navigateToPortal = (nextPortal: Portal) => {
    setPortal(nextPortal);
    const query = nextPortal === "student" ? window.location.search : "";
    window.history.pushState({}, "", `${pathForPortal(nextPortal)}${query}`);
  };

  const signOut = async () => {
    if (!supabase) {
      return;
    }
    const { error } = await supabase.auth.signOut();
    if (error) {
      setSignOutError(error.message);
    }
  };

  return (
    <>
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="eyebrow">University services</p>
          <h1 className="text-xl font-extrabold tracking-tight text-ink">Lecture Attendance</h1>
          <p className="mt-1 text-sm text-slate-600">{user.email}</p>
        </div>
        <button className="button-secondary" onClick={() => void signOut()}>Sign out</button>
      </header>
      {signOutError && <p className="notice-error mb-4" role="alert">{signOutError}</p>}

      {(canUseAdminPortal || (canUseLecturerPortal && canUseStudentPortal)) && (
        <nav className="mb-5 flex w-fit gap-1 rounded-2xl border border-white bg-white p-1 shadow-sm" aria-label="Choose portal">
          {(canUseAdminPortal ? ["admin", "lecturer"] as const : ["student", "lecturer"] as const).map((item) => (
            <button
              key={item}
              className={`rounded-xl px-4 py-2 text-sm font-semibold capitalize transition ${
                portal === item ? "bg-forest text-white" : "text-slate-600 hover:bg-canvas"
              }`}
              onClick={() => navigateToPortal(item)}
            >
              {item === "admin" ? "Super Admin portal" : `${item} portal`}
            </button>
          ))}
        </nav>
      )}

      {portal === "admin" ? canUseAdminPortal ? (
        <Suspense fallback={<div className="panel-card text-sm text-slate-600" role="status">Loading Super Admin tools…</div>}>
          <SuperAdminPortal user={user} />
        </Suspense>
      ) : (
        <section className="panel-card">
          <p className="notice-error">Super Admin access is required for this route.</p>
        </section>
      ) : portal === "lecturer" ? canUseLecturerPortal ? (
        <LecturerPortal user={user} lecturerIdentifier={lecturerIdentifier} />
      ) : (
        <section className="panel-card">
          <p className="notice-error">Lecturer access is required for this route.</p>
        </section>
      ) : canUseStudentPortal ? (
        <StudentPortal user={user} />
      ) : (
        <section className="panel-card">
          <p className="notice-error">Student access is required for this route.</p>
        </section>
      )}
    </>
  );
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return;
    }

    let active = true;
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) {
        return;
      }
      if (error) {
        console.error("Could not restore the Supabase session.", error);
      }
      setSession(data.session);
      setAuthLoading(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setAuthLoading(false);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl px-4 pb-12 pt-5 sm:px-7 sm:pt-8">
      <div className="mb-5 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
        <span className="h-2 w-2 rounded-full bg-forest" />
        Campus attendance PWA
      </div>
      <div className="mb-6">
        <InstallCard />
      </div>

      {!supabaseConfigured ? (
        <section className="panel-card">
          <p className="eyebrow">Configuration required</p>
          <h2 className="section-title">Connect this PWA to Supabase</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Copy <code>.env.example</code> to <code>.env.local</code>, set the project URL and anon key,
            then restart the Vite server. Never put a service-role key in the browser.
          </p>
        </section>
      ) : authLoading ? (
        <div className="panel-card text-sm text-slate-600" role="status">Restoring your secure session…</div>
      ) : session ? (
        <AuthenticatedShell session={session} />
      ) : (
        <AuthPanel />
      )}
      <footer className="mt-8 text-center text-xs text-slate-500">
        Attendance checks require location permission and an active connection.
      </footer>
    </main>
  );
}
