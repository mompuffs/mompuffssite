import { siteAccess } from "@/muninn/lib/auth";
import { sql } from "@/muninn/lib/db";

// Feed for the Live page: the newest hits and money events, plus the channel mix of the
// last 30 minutes.
export async function GET() {
  const access = await siteAccess(undefined);
  if (!access) return Response.json({ error: "not found" }, { status: 404 });
  const site = access.site.id;
  const [events, money, mix, active] = await Promise.all([
    sql`
      SELECT id, ts, name, path, channel, country, city, device, browser, left(visitor_id, 6) AS visitor
      FROM muninn.apollo_events WHERE site_id = ${site} AND name <> 'engagement'
      ORDER BY id DESC LIMIT 60`,
    sql`
      SELECT id, occurred_at, type, amount_cents, currency, channel, origin, mode, order_id
      FROM muninn.apollo_conversions WHERE site_id = ${site}
      ORDER BY id DESC LIMIT 20`,
    sql`
      SELECT coalesce(channel, 'direct') AS channel, count(DISTINCT session_id) AS visits
      FROM muninn.apollo_events WHERE site_id = ${site} AND ts > now() - interval '30 minutes' AND channel IS NOT NULL
      GROUP BY 1 ORDER BY 2 DESC`,
    sql`SELECT count(DISTINCT visitor_id) AS n FROM muninn.apollo_events WHERE site_id = ${site} AND ts > now() - interval '5 minutes'`,
  ]);
  return Response.json(
    { events, money, mix, active: Number((active[0] as { n: string }).n) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
