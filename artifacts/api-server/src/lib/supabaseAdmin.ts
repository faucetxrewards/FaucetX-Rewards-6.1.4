import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let _admin: SupabaseClient | null = null;

export function getAdminClient(): SupabaseClient {
  if (!_admin) {
    const url = process.env["SUPABASE_URL"] ?? process.env["VITE_SUPABASE_URL"];
    const key = process.env["SUPABASE_SERVICE_ROLE_KEY"];
    if (!url || !key) {
      throw new Error(
        "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY env vars",
      );
    }
    _admin = createClient(url, key, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return _admin;
}

/** Verify a user JWT and return the user, or throw. */
export async function verifyToken(
  authHeader: string | undefined,
): Promise<{ id: string }> {
  if (!authHeader?.startsWith("Bearer ")) {
    throw Object.assign(new Error("Missing or invalid Authorization header"), {
      status: 401,
    });
  }
  const token = authHeader.slice(7);
  const admin = getAdminClient();
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) {
    throw Object.assign(new Error("Invalid or expired token"), { status: 401 });
  }
  return { id: data.user.id };
}

/** Ensure the user is in admin_users, or throw 403. */
export async function requireAdmin(userId: string): Promise<void> {
  const admin = getAdminClient();
  const { data, error } = await admin
    .from("admin_users")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data) {
    throw Object.assign(new Error("Admin access required"), { status: 403 });
  }
}
