import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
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
      if (typeof keys.default === "string") {
        return keys.default;
      }
    } catch {
      return null;
    }
  }
  return Deno.env.get("SUPABASE_ANON_KEY") ?? null;
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "GET") {
    return respond({ error: "Method not allowed." }, 405);
  }

  const authorization = request.headers.get("Authorization");
  const bearerToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!authorization || !bearerToken) {
    return respond({ error: "A signed-in user token is required." }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKey = readPublishableKey();
  if (!supabaseUrl || !publishableKey) {
    return respond({ error: "Supabase Edge Runtime configuration is incomplete." }, 500);
  }

  const supabase = createClient(supabaseUrl, publishableKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    global: { headers: { Authorization: authorization } },
  });
  const { data: userData, error: userError } = await supabase.auth.getUser(bearerToken);
  if (userError || !userData.user) {
    return respond({ error: "The access token is invalid or expired." }, 401);
  }
  if (userData.user.app_metadata.role !== "super_admin") {
    return respond({ error: "Super Admin access is required." }, 403);
  }

  const { data: isSuperAdmin, error: databaseError } = await supabase.rpc("is_super_admin");
  if (databaseError) {
    return respond({ error: "Could not verify the database role.", detail: databaseError.message }, 503);
  }
  if (!isSuperAdmin) {
    return respond({ error: "The database did not authorize this role." }, 403);
  }

  return respond({
    ok: true,
    edge_function: "admin-health",
    database: "connected",
    role: "super_admin",
    checked_at: new Date().toISOString(),
  });
});
