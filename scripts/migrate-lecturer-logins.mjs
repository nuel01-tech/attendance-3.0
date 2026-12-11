import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
const applyChanges = process.argv.includes("--apply");

if (!supabaseUrl || !secretKey) {
  console.error("Set SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) in the process environment.");
  process.exit(1);
}

function lecturerAuthEmail(identifier) {
  const normalizedIdentifier = identifier.trim().toUpperCase();
  const hash = createHash("sha256").update(normalizedIdentifier).digest("hex");
  return `lecturer-${hash.slice(0, 48)}@login.invalid`;
}

const supabase = createClient(supabaseUrl, secretKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let migrated = 0;
let unchanged = 0;
let adminAccountsSkipped = 0;
const pageSize = 500;

for (let offset = 0; ; offset += pageSize) {
  const { data: applications, error: applicationsError } = await supabase
    .from("lecturer_applications")
    .select("user_id,lecturer_identifier")
    .order("user_id", { ascending: true })
    .range(offset, offset + pageSize - 1);

  if (applicationsError) {
    console.error(`Could not read lecturer applications: ${applicationsError.message}`);
    process.exit(1);
  }
  if (!applications?.length) break;

  for (const application of applications) {
    const { data, error } = await supabase.auth.admin.getUserById(application.user_id);
    if (error || !data.user) {
      console.error(`Could not load Auth user for lecturer ID ${application.lecturer_identifier}: ${error?.message ?? "User not found."}`);
      process.exit(1);
    }

    if (data.user.app_metadata?.role === "super_admin") {
      adminAccountsSkipped += 1;
      continue;
    }

    const email = lecturerAuthEmail(application.lecturer_identifier);
    if (data.user.email === email && data.user.email_confirmed_at) {
      unchanged += 1;
      continue;
    }

    if (applyChanges) {
      const { error: updateError } = await supabase.auth.admin.updateUserById(application.user_id, {
        email,
        email_confirm: true,
      });
      if (updateError) {
        console.error(`Could not migrate lecturer ID ${application.lecturer_identifier}: ${updateError.message}`);
        process.exit(1);
      }
    }
    migrated += 1;
  }

  if (applications.length < pageSize) break;
}

console.log(`${applyChanges ? "Migration complete" : "Dry run complete"}: ${migrated} lecturer account(s) ${applyChanges ? "updated" : "would be updated"}, ${unchanged} already migrated, ${adminAccountsSkipped} Super Admin account(s) left unchanged.`);
if (!applyChanges && migrated > 0) {
  console.log("Review the count, then rerun with --apply to preserve existing passwords and switch lecturer sign-in to lecturer ID.");
}
