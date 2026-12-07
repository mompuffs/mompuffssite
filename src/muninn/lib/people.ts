import "server-only";
import type { Touch } from "./attribution";
import { sql } from "./db";

// "People" collapse devices into persons: devices sharing a hashed email are one person;
// a device that never identified is its own (anonymous) person. No raw emails exist here.

export type Person = {
  key: string; // "e-<email hash>" or "v-<visitor id>", URL safe
  identified: boolean;
  handle: string; // short, non-reversible label
  devices: number;
  visits: number;
  first_seen: string | null;
  last_seen: string | null;
  first_touch: Touch | null;
  last_touch: Touch | null;
  orders: number;
  revenue: number; // cents, live mode
};

export type PeopleFilter = "all" | "identified" | "buyers";

const PERSON_SQL = `
  WITH v AS (
    SELECT CASE WHEN email_hash IS NOT NULL THEN 'e-' || email_hash ELSE 'v-' || visitor_id END AS key,
      email_hash, visitor_id, first_seen, last_seen, first_touch, last_touch
    FROM muninn.apollo_visitors WHERE site_id = $1
  ),
  s AS (
    SELECT visitor_id, count(DISTINCT session_id) AS visits FROM muninn.apollo_events
    WHERE site_id = $1 AND name = 'pageview' GROUP BY visitor_id
  ),
  p AS (
    SELECT v.key, bool_or(v.email_hash IS NOT NULL) AS identified, count(*) AS devices,
      coalesce(sum(s.visits), 0) AS visits, min(v.first_seen) AS first_seen, max(v.last_seen) AS last_seen,
      (array_agg(v.first_touch ORDER BY v.first_seen))[1] AS first_touch,
      (array_agg(v.last_touch ORDER BY v.last_touch->>'at' DESC NULLS LAST))[1] AS last_touch
    FROM v LEFT JOIN s ON s.visitor_id = v.visitor_id
    GROUP BY v.key
  ),
  c AS (
    SELECT CASE WHEN coalesce(c.email_hash, vv.email_hash) IS NOT NULL THEN 'e-' || coalesce(c.email_hash, vv.email_hash)
                ELSE 'v-' || c.visitor_id END AS key,
      count(*) FILTER (WHERE c.type = 'purchase') AS orders, sum(c.amount_cents) AS revenue,
      max(c.occurred_at) AS last_order
    FROM muninn.apollo_conversions c
    LEFT JOIN muninn.apollo_visitors vv ON vv.site_id = c.site_id AND vv.visitor_id = c.visitor_id
    WHERE c.site_id = $1 AND c.mode = 'live' AND (c.email_hash IS NOT NULL OR c.visitor_id IS NOT NULL)
    GROUP BY 1
  )
  SELECT coalesce(p.key, c.key) AS key,
    coalesce(p.identified, c.key LIKE 'e-%') AS identified,
    coalesce(p.devices, 0) AS devices, coalesce(p.visits, 0) AS visits,
    p.first_seen, greatest(p.last_seen, c.last_order) AS last_seen,
    p.first_touch, p.last_touch,
    coalesce(c.orders, 0) AS orders, coalesce(c.revenue, 0) AS revenue
  FROM p FULL OUTER JOIN c ON c.key = p.key`;

type Row = Omit<Person, "handle" | "devices" | "visits" | "orders" | "revenue"> & {
  devices: string;
  visits: string;
  orders: string;
  revenue: string;
};

function toPerson(r: Row): Person {
  return {
    ...r,
    handle: r.identified ? r.key.slice(2, 12) : `anon ${r.key.slice(2, 8)}`,
    devices: Number(r.devices),
    visits: Number(r.visits),
    orders: Number(r.orders),
    revenue: Number(r.revenue),
  };
}

export async function listPeople(
  siteId: string,
  filter: PeopleFilter,
  limit = 200,
): Promise<{ people: Person[]; totals: { people: number; identified: number; buyers: number; revenue: number } }> {
  const where =
    filter === "identified" ? "WHERE identified" : filter === "buyers" ? "WHERE orders > 0" : "";
  const [rows, [totals]] = await Promise.all([
    sql.query(
      `SELECT * FROM (${PERSON_SQL}) people ${where}
       ORDER BY revenue DESC, identified DESC, last_seen DESC NULLS LAST LIMIT $2`,
      [siteId, limit],
    ) as unknown as Promise<Row[]>,
    sql.query(
      `SELECT count(*) AS people, count(*) FILTER (WHERE identified) AS identified,
         count(*) FILTER (WHERE orders > 0) AS buyers, coalesce(sum(revenue), 0) AS revenue
       FROM (${PERSON_SQL}) people`,
      [siteId],
    ) as unknown as Promise<Record<string, string>[]>,
  ]);
  return {
    people: rows.map(toPerson),
    totals: {
      people: Number(totals.people),
      identified: Number(totals.identified),
      buyers: Number(totals.buyers),
      revenue: Number(totals.revenue),
    },
  };
}

export type PersonDetail = Person & {
  deviceList: { visitor_id: string; first_seen: string; last_seen: string; browser: string | null; os: string | null; device: string | null }[];
  sessions: {
    session_id: string;
    started: string;
    entry: string;
    channel: string | null;
    source: string | null;
    campaign: string | null;
    pages: number;
    events: string[];
    duration_s: number;
    country: string | null;
  }[];
  conversions: { id: number; type: string; amount_cents: number; currency: string; order_id: string | null; channel: string; occurred_at: string; origin: string; products: string[] | null }[];
};

export async function getPerson(siteId: string, key: string): Promise<PersonDetail | null> {
  if (!/^(e-[a-f0-9]{64}|v-[A-Za-z0-9._-]{8,64})$/.test(key)) return null;
  const [row] = (await sql.query(`SELECT * FROM (${PERSON_SQL}) people WHERE key = $2`, [siteId, key])) as Row[];
  if (!row) return null;
  const emailHash = key.startsWith("e-") ? key.slice(2) : null;
  const visitorId = key.startsWith("v-") ? key.slice(2) : null;
  const devices = (await sql`
    SELECT v.visitor_id, v.first_seen, v.last_seen,
      (SELECT browser FROM muninn.apollo_events e WHERE e.site_id = v.site_id AND e.visitor_id = v.visitor_id ORDER BY ts DESC LIMIT 1) AS browser,
      (SELECT os FROM muninn.apollo_events e WHERE e.site_id = v.site_id AND e.visitor_id = v.visitor_id ORDER BY ts DESC LIMIT 1) AS os,
      (SELECT device FROM muninn.apollo_events e WHERE e.site_id = v.site_id AND e.visitor_id = v.visitor_id ORDER BY ts DESC LIMIT 1) AS device
    FROM muninn.apollo_visitors v
    WHERE v.site_id = ${siteId} AND (v.email_hash = ${emailHash ?? ""} OR v.visitor_id = ${visitorId ?? ""})
    ORDER BY v.first_seen`) as PersonDetail["deviceList"];
  const ids = devices.map((d) => d.visitor_id);
  const [sessions, conversions] = await Promise.all([
    sql`
      SELECT session_id, min(ts) AS started,
        (array_agg(path ORDER BY ts) FILTER (WHERE name = 'pageview'))[1] AS entry,
        (array_agg(channel ORDER BY ts) FILTER (WHERE channel IS NOT NULL))[1] AS channel,
        (array_agg(coalesce(utm_source, referrer_host) ORDER BY ts) FILTER (WHERE coalesce(utm_source, referrer_host) IS NOT NULL))[1] AS source,
        (array_agg(utm_campaign ORDER BY ts) FILTER (WHERE utm_campaign IS NOT NULL))[1] AS campaign,
        count(*) FILTER (WHERE name = 'pageview') AS pages,
        array_remove(array_agg(DISTINCT CASE WHEN name NOT IN ('pageview', 'engagement') THEN name END), NULL) AS events,
        coalesce(sum(duration_ms), 0) / 1000 AS duration_s,
        max(country) AS country
      FROM muninn.apollo_events WHERE site_id = ${siteId} AND visitor_id = ANY(${ids})
      GROUP BY session_id ORDER BY started DESC LIMIT 100`,
    sql`
      SELECT id, type, amount_cents, currency, order_id, channel, occurred_at, origin, products FROM muninn.apollo_conversions
      WHERE site_id = ${siteId} AND mode = 'live'
        AND (visitor_id = ANY(${ids}) OR (email_hash IS NOT NULL AND email_hash = ${emailHash ?? ""}))
      ORDER BY occurred_at DESC LIMIT 200`,
  ]);
  return {
    ...toPerson(row),
    deviceList: devices,
    sessions: (sessions as PersonDetail["sessions"]).map((s) => ({ ...s, pages: Number(s.pages), duration_s: Number(s.duration_s) })),
    conversions: (conversions as PersonDetail["conversions"]).map((c) => ({ ...c, amount_cents: Number(c.amount_cents) })),
  };
}
