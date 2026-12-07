import "server-only";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { getSite, type Site } from "./db";

// Who can see Muninn: MomPuffs admins (User.isAdmin) see the reports and change the settings.
// The site has no editor role, so both levels mean "admin".
export type Level = "viewer" | "editor";
type Access = { site: Site; user: { id: string; email: string }; role: "admin" | "viewer" };

async function adminUser(): Promise<{ id: string; email: string } | null> {
  const user = (await getCurrentUser()) as { id?: string; email?: string | null; isAdmin?: boolean } | null;
  if (!user?.id || !user.isAdmin) return null;
  return { id: user.id, email: user.email ?? "" };
}

/** For pages and server actions: sends people without access away. The id is ignored (one site). */
export async function requireSite(_id?: string, _level: Level = "viewer"): Promise<Access> {
  const user = await adminUser();
  if (!user) redirect("/login");
  return { site: await getSite(), user, role: "admin" };
}

/** For API handlers: null when the request isn't from a signed-in admin. */
export async function siteAccess(_id?: string, _level: Level = "viewer"): Promise<Access | null> {
  const user = await adminUser();
  if (!user) return null;
  return { site: await getSite(), user, role: "admin" };
}
