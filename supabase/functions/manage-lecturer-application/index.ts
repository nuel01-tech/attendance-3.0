import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version, x-region",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function respond(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function readPublishableKey(): string | null {
  const keysJson = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  if (keysJson) {
    try {
      const keys: Record<string, unknown> = JSON.parse(keysJson);
      if (typeof keys.default === "string") return keys.default;
    } catch {
      // Fall back to SUPABASE_ANON_KEY below.
    }
  }
  return Deno.env.get("SUPABASE_ANON_KEY") ?? null;
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return respond({ error: "Method not allowed." }, 405);

  const authorization = request.headers.get("Authorization");
  const bearerToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!authorization || !bearerToken) return respond({ error: "A signed-in Super Admin is required." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKey = readPublishableKey();
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
  if (!supabaseUrl || !publishableKey || !serviceKey) {
    return respond({ error: "Edge Function secrets are incomplete. Configure the Supabase URL, publishable key and service role/secret key." }, 500);
  }

  const callerClient = createClient(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data: callerData, error: callerError } = await callerClient.auth.getUser(bearerToken);
  if (callerError || !callerData.user) return respond({ error: "The access token is invalid or expired." }, 401);
  if (callerData.user.app_metadata?.role !== "super_admin") {
    return respond({ error: "Super Admin access is required." }, 403);
  }

  let parsedBody: unknown;
  try {
    parsedBody = await request.json();
  } catch {
    return respond({ error: "A valid JSON request is required." }, 400);
  }
  if (!parsedBody || typeof parsedBody !== "object") {
    return respond({ error: "A valid JSON request is required." }, 400);
  }
  const body = parsedBody as { applicationId?: unknown; decision?: unknown; departmentId?: unknown };
  const applicationId = typeof body.applicationId === "string" ? body.applicationId : "";
  const decision = body.decision;
  const departmentId = typeof body.departmentId === "string" ? body.departmentId : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(applicationId)
      || (decision !== "approve" && decision !== "reject" && decision !== "assign_department")
      || (decision !== "reject" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(departmentId))) {
    return respond({ error: "A valid application ID, department, and lecturer decision are required." }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
  });
  const { data: application, error: lookupError } = await admin
    .from("lecturer_applications")
    .select("id,user_id,full_name,lecturer_identifier,department_id,status")
    .eq("id", applicationId)
    .maybeSingle();

  if (lookupError) return respond({ error: "Could not load the lecturer application.", detail: lookupError.message }, 503);
  if (!application) return respond({ error: "Lecturer application not found." }, 404);
  if (decision === "assign_department") {
    if (application.status !== "APPROVED") {
      return respond({ error: "Only an approved lecturer can have their department reassigned." }, 409);
    }
    const { data: department, error: departmentError } = await admin
      .from("departments")
      .select("id")
      .eq("id", departmentId)
      .eq("is_active", true)
      .maybeSingle();
    if (departmentError) return respond({ error: "Could not verify the selected department.", detail: departmentError.message }, 503);
    if (!department) return respond({ error: "Choose an active department." }, 400);
    const { data: target, error: targetError } = await admin.auth.admin.getUserById(application.user_id);
    if (targetError || !target.user) return respond({ error: "Could not load the lecturer's Auth account." }, 503);

    const previousMetadata = target.user.app_metadata ?? {};
    const nextMetadata = { ...previousMetadata, department_id: departmentId };
    const { error: roleError } = await admin.auth.admin.updateUserById(application.user_id, {
      app_metadata: nextMetadata,
    });
    if (roleError) {
      return respond({ error: "Could not assign the lecturer department.", detail: roleError.message }, 503);
    }

    const { error: assignmentError } = await admin
      .from("lecturer_applications")
      .update({ department_id: departmentId })
      .eq("id", applicationId)
      .eq("status", "APPROVED");
    if (assignmentError) {
      await admin.auth.admin.updateUserById(application.user_id, { app_metadata: previousMetadata });
      return respond({ error: "Could not save the lecturer department.", detail: assignmentError.message }, 503);
    }
    return respond({ ok: true, applicationId, departmentId });
  }

  if (application.status !== "PENDING") return respond({ error: "This lecturer application has already been reviewed." }, 409);
  const approvedDepartmentId = decision === "approve" ? departmentId : null;
  if (decision === "approve") {
    const { data: assignedDepartment, error: assignedDepartmentError } = await admin
      .from("departments")
      .select("id")
      .eq("id", departmentId)
      .eq("is_active", true)
      .maybeSingle();
    if (assignedDepartmentError) return respond({ error: "Could not verify the lecturer's department.", detail: assignedDepartmentError.message }, 503);
    if (!assignedDepartment) return respond({ error: "The lecturer's department is inactive. Assign an active department before approving." }, 400);
  }

  const nextStatus = decision === "approve" ? "APPROVED" : "REJECTED";
  const { data: reviewed, error: reviewError } = await admin
    .from("lecturer_applications")
    .update({
      status: nextStatus,
      department_id: decision === "approve" ? departmentId : application.department_id,
      reviewed_by: callerData.user.id,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", applicationId)
    .eq("status", "PENDING")
    .select("id,status")
    .maybeSingle();

  if (reviewError) return respond({ error: "Could not record the review.", detail: reviewError.message }, 503);
  if (!reviewed) return respond({ error: "This application was reviewed by another administrator." }, 409);

  if (decision === "approve") {
    const { data: target, error: targetError } = await admin.auth.admin.getUserById(application.user_id);
    if (targetError || !target.user) {
      await admin.from("lecturer_applications")
        .update({ status: "PENDING", reviewed_by: null, reviewed_at: null })
        .eq("id", applicationId).eq("status", "APPROVED");
      return respond({ error: "Could not load the applicant's Auth account. The request was returned to pending." }, 503);
    }

    const nextMetadata = {
      ...(target.user.app_metadata ?? {}),
      role: "lecturer",
      lecturer_identifier: application.lecturer_identifier,
      lecturer_name: application.full_name,
      department_id: approvedDepartmentId,
    };
    const { error: roleError } = await admin.auth.admin.updateUserById(application.user_id, {
      app_metadata: nextMetadata,
    });
    if (roleError) {
      const { error: rollbackError } = await admin.from("lecturer_applications")
        .update({ status: "PENDING", reviewed_by: null, reviewed_at: null })
        .eq("id", applicationId).eq("status", "APPROVED");
      return respond({
        error: "The lecturer role could not be assigned.",
        detail: roleError.message,
        rollback: rollbackError ? "Manual review is required because the application status could not be reset." : "Application returned to pending.",
      }, 503);
    }
  }

  return respond({ ok: true, applicationId, status: nextStatus });
});
