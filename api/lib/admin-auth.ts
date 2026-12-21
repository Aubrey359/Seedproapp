import { env } from "./env";
import { connectDb } from "./db";
import { authenticateRequest } from "../kimi/auth";
import { adminAccess } from "@db/schema";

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

// How many extra admins an owner can add from the admin panel.
export const MAX_EXTRA_ADMINS = 2;

// Emails added in the admin panel's Admins section (cached for 30 s).
let extraCache: { at: number; emails: string[] } | null = null;
export async function extraAdminEmails(): Promise<string[]> {
  if (extraCache && Date.now() - extraCache.at < 30_000) return extraCache.emails;
  await connectDb();
  const rows: any[] = await adminAccess.find({}, { email: 1 }).lean();
  extraCache = { at: Date.now(), emails: rows.map((r) => String(r.email).toLowerCase()) };
  return extraCache.emails;
}
export function invalidateExtraAdmins() { extraCache = null; }

// "owner": the ADMIN_KEY holder, a role-admin account, or an email on
// ADMIN_EMAILS in Render — can also add and remove admins.
// "admin": an email added in the admin panel — everything except managing admins.
export type AdminRole = { role: "owner" | "admin" | null; email: string };
export async function adminRole(headers: Headers, queryKey?: string | null): Promise<AdminRole> {
  const key = headers.get("x-admin-key") || queryKey;
  if (key && adminKeyUsable() && key === env.adminKey) return { role: "owner", email: "" };
  if (!headers.get("cookie")) return { role: null, email: "" };
  try {
    await connectDb();
    const user: any = await authenticateRequest(headers);
    const email = typeof user?.email === "string" ? user.email.toLowerCase() : "";
    if (user?.role === "admin") return { role: "owner", email };
    if (!email) return { role: null, email };
    if (env.adminEmails.includes(email)) return { role: "owner", email };
    if ((await extraAdminEmails()).includes(email)) return { role: "admin", email };
    return { role: null, email };
  } catch {
    return { role: null, email: "" };
  }
}

export async function isAdminRequest(headers: Headers, queryKey?: string | null): Promise<boolean> {
  return !!(await adminRole(headers, queryKey)).role;
}

// For the site's "Admin Panel" link in My Account.
export async function isAdminEmail(email: string): Promise<boolean> {
  const e = (email || "").toLowerCase();
  if (!e) return false;
  if (env.adminEmails.includes(e)) return true;
  try { return (await extraAdminEmails()).includes(e); } catch { return false; }
}
