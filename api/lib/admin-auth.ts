import { env } from "./env";
import { connectDb } from "./db";
import { authenticateRequest } from "../kimi/auth";

// Who may use the admin panel: anyone holding the shared ADMIN_KEY, or a
// signed-in user whose verified email is on the ADMIN_EMAILS allow-list
// (comma-separated, set in Render — never committed), or whose role is admin.
export async function isAdminRequest(headers: Headers, queryKey?: string | null): Promise<boolean> {
  const key = headers.get("x-admin-key") || queryKey;
  if (key && key === env.adminKey) return true;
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
