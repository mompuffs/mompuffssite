import { siteAccess } from "@/muninn/lib/auth";
import { getRealtime } from "@/muninn/lib/stats";

export async function GET() {
  const access = await siteAccess(undefined);
  if (!access) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(await getRealtime(access.site));
}
