import { env } from "./env";
import { connectDb } from "./db";
import { authenticateRequest } from "../kimi/auth";

// Who may use the admin panel: anyone holding the shared ADMIN_KEY, or a
// signed-in user whose verified email is on the ADMIN_EMAILS allow-list
// (comma-separated, set in Render — never committed), or whose role is admin.
// The old built-in key was public (it was in this repository), so it is
// refused even if someone set ADMIN_KEY to it. Short keys are refused too.
const PUBLIC_OLD_KEY = "shamba-admin-2026";
let warned = false;
export function adminKeyUsable(): boolean {
  const k = env.adminKey || "";
  const ok = k.length >= 12 && k !== PUBLIC_OLD_KEY;
  if (!ok && !warned) {
    warned = true;
    console.warn("⚠️  ADMIN_KEY is not set (or is too short / the old public key): admin key sign-in is turned off. Set a long, secret ADMIN_KEY in Render.");
  }
  return ok;
}

export async function isAdminRequest(headers: Headers, queryKey?: string | null): Promise<boolean> {
  const key = headers.get("x-admin-key") || queryKey;
  if (key && adminKeyUsable() && key === env.adminKey) return true;
  if (!headers.get("cookie")) return false;
  try {
    await connectDb();
    const user: any = await authenticateRequest(headers);
    if (user?.role === "admin") return true;
    const email = typeof user?.email === "string" ? user.email.toLowerCase() : "";
    return !!email && env.adminEmails.includes(email);
  } catch {
    return false;
  }
}
