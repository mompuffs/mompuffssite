import { siteAccess } from "@/muninn/lib/auth";
import { sql } from "@/muninn/lib/db";

/*
  CSV exports (editors and admins). Opted-out people are always excluded.
    ?kind=conversions  every live money event with its attribution (for matching to sales)
    ?kind=audience     hashed emails + journey/value, ready to upload as a custom audience
                       (SHA-256 of the lowercased email, the format ad platforms expect)
*/
function csv(rows: (string | number | null)[][]): string {
  return rows
    .map((r) => r.map((c) => (c == null ? "" : /[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(","))
    .join("\n");
}

export async function GET(req: Request) {
  const access = await siteAccess(undefined, "editor");
  if (!access) return Response.json({ error: "not found" }, { status: 404 });
  const site = access.site;
  const kind = new URL(req.url).searchParams.get("kind") === "audience" ? "audience" : "conversions";

  const optedOut = `
    NOT EXISTS (SELECT 1 FROM muninn.apollo_suppressions s WHERE (s.site_id = $1 OR s.site_id IS NULL) AND (
      (s.identifier_type = 'email' AND s.identifier_hash = x.email_hash) OR
      (s.identifier_type = 'visitor' AND s.identifier_hash = x.visitor_id)))`;

  let body: string;
  if (kind === "conversions") {
    const rows = (await sql.query(
      `SELECT x.* FROM muninn.apollo_conversions x WHERE x.site_id = $1 AND x.mode = 'live' AND ${optedOut} ORDER BY x.occurred_at`,
      [site.id],
    )) as Record<string, unknown>[];
    body = csv([
      ["occurred_at", "type", "amount", "currency", "order_id", "products", "channel", "source", "medium", "campaign",
        "first_touch_channel", "first_touch_source", "click_ids", "email_sha256", "origin"],
      ...rows.map((c) => [
        new Date(c.occurred_at as string).toISOString(),
        c.type as string,
        (Number(c.amount_cents) / 100).toFixed(2),
        c.currency as string,
        c.order_id as string,
        ((c.products as string[]) ?? []).join(" "),
        c.channel as string,
        c.source as string,
        c.medium as string,
        c.campaign as string,
        (c.first_touch as { channel?: string } | null)?.channel ?? null,
        (c.first_touch as { source?: string } | null)?.source ?? null,
        Object.entries((c.click_ids as Record<string, string>) ?? {}).map(([k, v]) => `${k}=${v}`).join(" "),
        c.email_hash as string,
        c.origin as string,
      ]),
    ]);
  } else {
    const rows = (await sql.query(
      `WITH x AS (
         SELECT email_hash, NULL::text AS visitor_id, min(first_seen) AS first_seen, max(last_seen) AS last_seen,
           (array_agg(first_touch ORDER BY first_seen))[1] AS first_touch,
           (array_agg(last_touch ORDER BY last_touch->>'at' DESC NULLS LAST))[1] AS last_touch,
           count(*) AS devices
         FROM muninn.apollo_visitors WHERE site_id = $1 AND email_hash IS NOT NULL GROUP BY email_hash
       )
       SELECT x.*, (SELECT coalesce(sum(amount_cents), 0) FROM muninn.apollo_conversions c
                    WHERE c.site_id = $1 AND c.mode = 'live' AND c.email_hash = x.email_hash) AS revenue
       FROM x WHERE ${optedOut} ORDER BY revenue DESC`,
      [site.id],
    )) as Record<string, unknown>[];
    type T = { channel?: string; source?: string } | null;
    body = csv([
      ["email_sha256", "first_channel", "first_source", "last_channel", "last_source", "devices", "revenue", "first_seen", "last_seen"],
      ...rows.map((a) => [
        a.email_hash as string,
        (a.first_touch as T)?.channel ?? null,
        (a.first_touch as T)?.source ?? null,
        (a.last_touch as T)?.channel ?? null,
        (a.last_touch as T)?.source ?? null,
        Number(a.devices),
        (Number(a.revenue) / 100).toFixed(2),
        new Date(a.first_seen as string).toISOString(),
        new Date(a.last_seen as string).toISOString(),
      ]),
    ]);
  }

  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="muninn-${kind}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
