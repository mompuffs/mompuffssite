import { timingSafeEqual } from "node:crypto";
import { getSiteRow } from "@/muninn/lib/db";
import { maybeSendReports } from "@/muninn/lib/reports";

// GET /api/muninn/cron?key=…: sends any email reports due today. Visits to the site
// already trigger this; call it from an outside scheduler (once a day is enough) so reports
// also go out when the site is quiet. The key is shown in Muninn's Settings.
export async function GET(req: Request) {
  const key = new URL(req.url).searchParams.get("key") ?? "";
  const expected = (await getSiteRow()).cron_key;
  const a = Buffer.from(key);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const results = await maybeSendReports(true);
  return Response.json({ sent: results.filter((r) => r.ok).length, results }, { headers: { "Cache-Control": "no-store" } });
}
