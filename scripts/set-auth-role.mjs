import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
const userId = process.env.SUPABASE_USER_ID;
const role = process.env.SUPABASE_ROLE;

if (!supabaseUrl || !secretKey || !userId || !["lecturer", "super_admin"].includes(role ?? "")) {
  console.error(
    "Set SUPABASE_URL, SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY), SUPABASE_USER_ID, and SUPABASE_ROLE=lecturer|super_admin.",
  );
  process.exit(1);
}

const supabase = createClient(supabaseUrl, secretKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const { data: userResult, error: lookupError } = await supabase.auth.admin.getUserById(userId);
if (lookupError) {
  console.error(`Could not find the requested Auth user: ${lookupError.message}`);
  process.exit(1);
}

const appMetadata = { ...(userResult.user.app_metadata ?? {}), role };
if (role === "lecturer" && process.env.SUPABASE_LECTURER_IDENTIFIER) {
  appMetadata.lecturer_identifier = process.env.SUPABASE_LECTURER_IDENTIFIER;
}

const { error: updateError } = await supabase.auth.admin.updateUserById(userId, {
  app_metadata: appMetadata,
});
if (updateError) {
  console.error(`Could not update the Auth role: ${updateError.message}`);
  process.exit(1);
}

console.log(`Assigned ${role} to Auth user ${userId}. Sign out and sign in again to refresh the JWT.`);
