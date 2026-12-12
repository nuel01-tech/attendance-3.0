# Production deployment

This repository is [attendance-3.0](https://github.com/nuel01-tech/attendance-3.0). The frontend is a Vite PWA, Supabase owns authentication and Postgres, and Netlify hosts the static frontend. Hall attendance logic and authorization are enforced in Postgres/RLS; `admin-health` is a protected Edge Function used for a deployment smoke test.

## 1. Prerequisites and environment

- Node.js 20 or newer and npm.
- A Supabase project and its project reference.
- A Netlify account connected to GitHub.
- A `.me` domain registered with Namecheap or another registrar/DNS provider.
- Docker Desktop is only required for optional local Supabase migration/function testing.

### Local frontend

Copy the example file and set the Supabase project URL and **publishable** API key (or the legacy anon key):

```powershell
Copy-Item .env.example .env.local
notepad .env.local
npm ci
npm run typecheck
npm run build
npm run dev
```

`.env.local` is gitignored. `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are public build-time settings; RLS must remain enabled. Never put a Supabase secret/service-role key in a `VITE_` variable or in Netlify's frontend environment.

### Edge Function environment

Supabase injects `SUPABASE_URL` and its API-key variables into the Edge Runtime. `admin-health` uses the injected publishable key and requires no custom secrets. The checked-in `supabase/functions/.env.example` is a template for future custom values; local custom secrets belong in `supabase/functions/.env`, which is ignored by Git. Production custom secrets, if later needed, belong in Supabase Function Secrets, not GitHub or Netlify.

## 2. Deploy Supabase migrations and Edge Function

Create a Supabase project first. Before the first deploy, review the example department rows in the first migration and replace/extend them with the university's official catalogue. On a new, empty project, the migrations in `supabase/migrations/` create the schema, constraints, indexes, helper RPCs, RLS policies, and admin QR-rotation RPCs. If the project already contains attendance tables or schema changes made in the Dashboard, stop and reconcile the migration history before pushing; do not run `db reset` against production.

From the repository root in PowerShell:

```powershell
npx --yes supabase@latest --version
npx --yes supabase@latest login
npx --yes supabase@latest projects list
npx --yes supabase@latest link --project-ref YOUR_PROJECT_REF
npx --yes supabase@latest db push --dry-run
npx --yes supabase@latest db push
npx --yes supabase@latest functions deploy admin-health
npx --yes supabase@latest functions deploy manage-lecturer-application
```

Replace `YOUR_PROJECT_REF` with the project reference shown in the Supabase Dashboard URL. `link` may prompt for the database password. Review the dry-run migration list before applying it. `admin-health` has JWT verification enabled in `supabase/config.toml`; do not deploy it with JWT verification disabled.

The `20261211000200_department_scoped_lecturer_support.sql` migration adds lecturer department assignments, public read-only access to active department names for registration, and department-scoped device-change review. Deploy the updated `manage-lecturer-application` function as shown above so approvals and existing lecturer department assignments update Auth metadata.

New lecturer applicants select a department, which a Super Admin confirms when approving the application. In Super Admin → Lecturer applications, use **Lecturer departments** to assign departments to already-approved applicants; they must sign out and back in to receive the updated department claim. Lecturer phone-change requests are available at `/lecturer/device-requests`, searchable by student name or matric number, and both request visibility and approval are restricted to the lecturer's assigned department. Super Admins retain access across departments.

The `20261212000100_short_hall_codes.sql` migration enables short public hall codes and automatic code assignment for new halls (initials from the hall name plus a sequence, for example `ACR-0001`). Apply this migration before deploying the matching frontend. Existing halls keep their current codes. Students can scan the existing random-token QR or enter the hall code; code lookup does not bypass active-session, device, GPS-accuracy, or geofence checks. Lecturers still need a hall QR/token to start a session. QR tokens remain random and secret.

The `20261212000200_safe_session_and_hall_deletion.sql` migration adds lecturer-authorized deletion for sessions with no attendance history and a safe Super Admin hall-removal RPC. Sessions with attendance history are retained, and halls referenced by sessions are deactivated instead of deleted. Apply this migration before deploying the matching frontend.

The `20261212000300_multi_department_lecture_sessions.sql` migration lets lecturers select multiple departments for a shared course session. Students from any selected department are eligible at the session's selected level; general courses remain open across departments. Saved attendance exports include each student's department code and full department name. Apply this migration before deploying the matching frontend.

Optional local migration/function check (requires Docker Desktop):

```powershell
npx --yes supabase@latest start
npx --yes supabase@latest db reset
npx --yes supabase@latest functions serve admin-health
npx --yes supabase@latest stop
```

`db reset` is destructive to the **local** Supabase database and reapplies local migrations from scratch. Do not use it as a production deployment command.

### Provision the first Super Admin

1. Create/sign up the administrator account in Supabase Auth.
2. Copy that Auth user's UUID from the Dashboard.
3. In a PowerShell session, run the following. The secret key is entered as a masked secure-string prompt, kept only in the current process environment, and removed afterward.

```powershell
$secure = Read-Host "Supabase secret API key (not the publishable key)" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:SUPABASE_URL = "https://YOUR_PROJECT_REF.supabase.co"
  $env:SUPABASE_SECRET_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  $env:SUPABASE_USER_ID = "AUTH_USER_UUID"
  $env:SUPABASE_ROLE = "super_admin"
  npm run set:auth-role
} finally {
  Remove-Item Env:\SUPABASE_URL, Env:\SUPABASE_SECRET_KEY, Env:\SUPABASE_USER_ID, Env:\SUPABASE_ROLE -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
}
```

The script updates `app_metadata`, not user-editable metadata. For a lecturer, use `SUPABASE_ROLE=lecturer`; optionally set `SUPABASE_LECTURER_IDENTIFIER` before running the script. Have the user sign out and back in so the JWT receives the new role. Never run this script in the browser or expose its secret key through Vite/Netlify.

### Lecturer ID and password sign-in

Lecturers sign in with their lecturer ID and password. The app derives an internal, non-deliverable Supabase Auth email alias from the normalized lecturer ID; lecturers do not enter an email address. Super Admins continue to sign in with their email. Lecturer applications remain pending until a Super Admin approves them.

Before deploying this sign-in change, open Supabase **Authentication → Sign In / Providers → Email** and disable **Confirm email**. This affects email/password sign-ups project-wide; it is appropriate here because the public lecturer registration uses an internal `.invalid` alias and lecturer privileges are granted only after Super Admin approval. Do not disable RLS or expose the service-role key.

Existing lecturer accounts can keep their passwords. Run a dry run, review the count, then apply the one-time Auth email-alias migration. The script changes each lecturer Auth email and marks that alias confirmed; it does not change passwords or Super Admin accounts. Use a Supabase secret/service-role key only in the current PowerShell process:

```powershell
$secure = Read-Host "Supabase secret API key (not the publishable key)" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:SUPABASE_URL = "https://YOUR_PROJECT_REF.supabase.co"
  $env:SUPABASE_SECRET_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  npm run migrate:lecturer-logins
  npm run migrate:lecturer-logins -- --apply
} finally {
  Remove-Item Env:\SUPABASE_URL, Env:\SUPABASE_SECRET_KEY -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
}
```

Run the dry run first and check the number of accounts. The migration is safe to rerun: already-converted accounts are skipped. After applying it, deploy the frontend and have lecturers sign in with their existing password and lecturer ID. No SQL change is needed for this login conversion; the lecturer-application table must already have been deployed.

### Verify RLS is enabled and policies exist

Run these read-only checks in the Supabase SQL Editor:

```sql
select
  n.nspname as schema_name,
  c.relname as table_name,
  c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r'
  and c.relname in (
    'departments', 'academic_levels', 'students', 'lecture_halls',
    'student_devices', 'device_change_requests', 'lecture_sessions',
    'attendance_records', 'saved_attendance_sheets'
  )
order by c.relname;

select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
order by tablename, policyname;
```

The first query must return all nine tables with `rls_enabled = true`; the second should show the table policies from the migrations. Also verify with real signed-in accounts: a student must not read other students or administer halls, while a user whose server-managed `app_metadata.role` is `super_admin` can open `/admin`. The SQL Editor runs with elevated privileges, so use the app/JWT for the final authorization check.

To smoke-test the deployed Edge Function, provide a publishable key and a **Super Admin user's short-lived access token**:

```powershell
$projectRef = "YOUR_PROJECT_REF"
$publishableKey = "YOUR_SUPABASE_PUBLISHABLE_KEY"
$accessToken = "SUPER_ADMIN_USER_ACCESS_TOKEN"
curl.exe --request GET "https://$projectRef.supabase.co/functions/v1/admin-health" `
  --header "apikey: $publishableKey" `
  --header "Authorization: Bearer $accessToken"
```

Expect JSON with `"ok": true`, `"database": "connected"`, and `"role": "super_admin"`. Never use the secret/service-role key as the `apikey` or bearer token for this check.

## 3. Deploy the PWA and connect the `.me` domain

### Create the Netlify site

1. Sign in to Netlify and choose **Add new project / Import an existing project**.
2. Connect GitHub and select `nuel01-tech/attendance-3.0`, branch `main`.
3. Netlify reads [`netlify.toml`](./netlify.toml): build command `npm ci && npm run build`, publish directory `dist`.
4. In the Netlify site's environment-variable settings, add these for the Production deploy:
   - `VITE_SUPABASE_URL` = `https://YOUR_PROJECT_REF.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = the Supabase publishable key (legacy anon key is also supported)
5. Trigger a fresh production deploy after saving the variables. Do not add any secret/service-role key to Netlify.

The `netlify.toml` includes an HTTP 200 SPA fallback from every path to `/index.html`. The app recognizes `/scan`, `/lecturer`, and `/admin`, so direct navigation and refreshes on these paths load the app; the app then enforces the signed-in role. Camera/geolocation permissions are limited to the same origin.

### Add your Namecheap domain and DNS

1. In Netlify, open the site's **Domain management** and add both your apex domain (for example, `yourname.me`) and `www.yourname.me`. Use Netlify's **Pending DNS verification** values for the site, then choose the preferred primary domain.
2. In Namecheap, open **Domain List → Manage → Advanced DNS → Host Records**. Add the records below, replacing the target with the exact Netlify site hostname shown for your site:

   | Type | Host | Value | TTL |
   | --- | --- | --- | --- |
   | A | `@` | `75.2.60.5` | Automatic |
   | CNAME | `www` | `YOUR-SITE-NAME.netlify.app` | Automatic |

   If Netlify offers an apex `ALIAS`/`ANAME`/flattened-CNAME target and the active DNS provider supports it, use Netlify's displayed apex target instead of the fallback A record. Do not create a CNAME at `@`. Remove conflicting `@`/`www` records, but keep unrelated MX/TXT records used for email or domain verification.
3. If Namecheap is not the active nameserver/DNS provider, make these changes at the provider named by the domain's current nameservers. Save the records and allow DNS propagation.
4. Wait for Netlify's domain verification, then open **HTTPS** in Netlify and provision/enable the automatic Let's Encrypt certificate. Enable **Force HTTPS** only after the certificate is active. Netlify manages certificate renewal.
5. In Supabase **Authentication → URL Configuration**, set the Site URL to your chosen canonical `https://yourname.me` or `https://www.yourname.me`. Add both canonical and alternate host patterns to Redirect URLs:

   ```text
   https://yourname.me/**
   https://www.yourname.me/**
   ```

   Add the Netlify hostname only if you need Auth testing there. This keeps confirmation links and redirects valid on the deployed PWA.

The PWA manifest is root-scoped and the service worker falls back to the app shell. Test the final HTTPS domain; camera and geolocation APIs are unavailable on ordinary HTTP origins.

## 4. Post-deploy verification checklist

- [ ] Visit the production URL on Android Chrome and iOS Safari; install or add the PWA to the home screen.
- [ ] Refresh each direct URL: `/scan`, `/lecturer`, and `/admin`. Confirm the Netlify fallback returns the app and that the correct role is required.
- [ ] Sign in as Super Admin. Create/edit a hall, capture current GPS, change its active status, issue an individual QR, and print the all-active-halls sheet. Scan a newly issued QR and confirm an old QR is rejected after rotation.
- [ ] Import a small CSV, `.xlsx`, and legacy `.xls` roster with mapped columns. Confirm invalid departments/levels and duplicate matric numbers are shown before import. Add a student manually, edit department/level/active status, search/filter, then unbind a device.
- [ ] Sign in with a student account and bind using the roster's matric number, department, and level. Confirm those values cannot be changed on that device, a different device is blocked, and an admin reset permits a new binding.
- [ ] As a lecturer, scan a hall QR and start a session. Save/refresh the attendance snapshot, inspect marked and carry-over rows, then download and open the `.xlsx`.
- [ ] As a student, scan the hall QR, grant camera/location permission, and test inside/outside the radius. Verify a matching department/level marks normally, a different level requires the carry-over confirmation, a department mismatch is disabled, and future/expired sessions are rejected.
- [ ] Submit a phone-change request as a student. Verify it appears in the lecturer/admin audit panel; approve it and confirm the old binding is replaced, then test a rejection separately.
- [ ] Confirm a student/lecturer token cannot access `/admin` or the admin-only RPCs; confirm the Super Admin token passes the `admin-health` smoke test.

## Reference documentation

- [Supabase CLI installation and local development](https://supabase.com/docs/guides/local-development/cli/getting-started)
- [Supabase database migrations](https://supabase.com/docs/guides/deployment/database-migrations)
- [Supabase Edge Function deployment](https://supabase.com/docs/guides/functions/deploy)
- [Supabase Edge Function secrets and injected environment](https://supabase.com/docs/guides/functions/secrets)
- [Supabase Auth redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
- [Netlify build configuration](https://docs.netlify.com/build/configure-builds/overview/)
- [Netlify external DNS](https://docs.netlify.com/manage/domains/configure-domains/configure-external-dns/)
- [Netlify HTTPS certificates](https://docs.netlify.com/manage/domains/secure-domains-with-https/https-ssl/)
- [Namecheap A records](https://www.namecheap.com/support/knowledgebase/article.aspx/319/2237/how-can-i-set-up-an-a-address-record-for-my-domain/)
- [Namecheap CNAME records](https://www.namecheap.com/support/knowledgebase/article.aspx/9646/2237/how-to-create-a-cname-record-for-your-domain/)
