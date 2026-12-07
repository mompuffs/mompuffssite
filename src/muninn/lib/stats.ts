import "server-only";
import { sql, type Site } from "./db";

// ---------- Date ranges (inclusive local dates in the site's timezone) ----------

export const PERIODS = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "90d", label: "Last 90 days" },
  { id: "12m", label: "Last 12 months" },
] as const;

export type Range = {
  period: string;
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD
  granularity: "hour" | "day" | "month";
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function localToday(tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
}

export function addDays(date: string, n: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
}

export function resolveRange(
  tz: string,
  period = "30d",
  from?: string,
  to?: string,
): Range {
  const today = localToday(tz);
  let f: string, t: string;
  if (period === "custom" && from && to && DATE_RE.test(from) && DATE_RE.test(to) && from <= to) {
    f = from;
    t = to;
  } else {
    t = today;
    switch (period) {
      case "today": f = today; break;
      case "yesterday": f = t = addDays(today, -1); break;
      case "7d": f = addDays(today, -6); break;
      case "90d": f = addDays(today, -89); break;
      case "12m": f = addDays(today, -364); break;
      default: period = "30d"; f = addDays(today, -29);
    }
  }
  const days = daysBetween(f, t);
  return { period, from: f, to: t, granularity: days <= 2 ? "hour" : days > 120 ? "month" : "day" };
}

export function previousRange(r: Range): Range {
  const days = daysBetween(r.from, r.to);
  return { ...r, from: addDays(r.from, -days), to: addDays(r.from, -1) };
}

// ---------- Filters (scoped to sessions that match) ----------

export const FILTER_KEYS = {
  channel: "Channel",
  page: "Page",
  entry: "Entry page",
  source: "Source",
  utm_medium: "UTM medium",
  utm_campaign: "UTM campaign",
  country: "Country",
  region: "Region",
  city: "City",
  browser: "Browser",
  os: "OS",
  device: "Device",
  event: "Event",
} as const;
export type FilterKey = keyof typeof FILTER_KEYS;
export type Filters = Partial<Record<FilterKey, string>> & { goal?: Step };

// A goal or funnel step: a custom event name, or a page path where * matches anything.
export type Step = { type: "event" | "page"; match: string; label?: string };

export const SOURCE_EXPR = "COALESCE(utm_source, referrer_host)";
// Channel is stamped on the hit that starts a visit; older rows without one count as direct.
export const CHANNEL_EXPR = "COALESCE(channel, 'direct')";

// Builds `WHERE ...` for events of a site within a range, plus matching params.
class Query {
  params: unknown[] = [];
  where: string;
  /** Imported (GA4) aggregates can't be filtered, so they're only used with no filters. */
  useImported: boolean;
  private refs: { s: string; tz: string; from: string; to: string };

  constructor(site: Site, range: Range, filters: Filters) {
    const s = this.p(site.id);
    const tz = this.p(site.timezone);
    const from = this.p(range.from);
    const to = this.p(range.to);
    this.refs = { s, tz, from, to };
    this.useImported = !filters.goal && !Object.entries(filters).some(([k, v]) => k !== "goal" && v);
    const base = `site_id = ${s} AND ts >= (${from}::date::timestamp AT TIME ZONE ${tz}) AND ts < ((${to}::date + 1)::timestamp AT TIME ZONE ${tz})`;
    const parts = [base];
    const { goal, ...rest } = filters;
    if (goal) parts.push(`session_id IN (SELECT session_id FROM muninn.apollo_events WHERE ${base} AND ${this.stepCond(goal)})`);
    for (const [key, value] of Object.entries(rest) as [FilterKey, string][]) {
      if (!value) continue;
      if (key === "source" && value === "Direct") {
        parts.push(`session_id NOT IN (SELECT session_id FROM muninn.apollo_events WHERE ${base} AND ${SOURCE_EXPR} IS NOT NULL)`);
        continue;
      }
      const v = this.p(value);
      let cond: string;
      switch (key) {
        case "page": cond = `name = 'pageview' AND path = ${v}`; break;
        case "entry":
          cond = `name = 'pageview' AND path = ${v} AND ts = (SELECT min(e2.ts) FROM muninn.apollo_events e2 WHERE e2.site_id = ${s} AND e2.session_id = apollo_events.session_id AND e2.name = 'pageview')`;
          break;
        case "source": cond = `${SOURCE_EXPR} = ${v}`; break;
        case "channel": // judged on the visit's first pageview, where the channel is stamped
          cond = `name = 'pageview' AND ${CHANNEL_EXPR} = ${v} AND ts = (SELECT min(e2.ts) FROM muninn.apollo_events e2 WHERE e2.site_id = ${s} AND e2.session_id = apollo_events.session_id AND e2.name = 'pageview')`;
          break;
        case "event": cond = `name = ${v}`; break;
        default: cond = `${key} = ${v}`;
      }
      parts.push(`session_id IN (SELECT session_id FROM muninn.apollo_events WHERE ${base} AND ${cond})`);
    }
    this.where = parts.join(" AND ");
  }

  /** WHERE clause for imported_daily rows of one dimension in the range (never matches when filtered). */
  importedWhere(dimension: string): string {
    const { s, from, to } = this.refs;
    const on = this.useImported ? "" : "false AND ";
    return `${on}site_id = ${s} AND dimension = ${this.p(dimension)} AND date >= ${from}::date AND date <= ${to}::date`;
  }

  /**
   * WHERE clause for live conversions in the range. With filters, only conversions by
   * visitors who appear in the filtered traffic count.
   */
  conversionsWhere(): string {
    const { s, tz, from, to } = this.refs;
    const base = `site_id = ${s} AND mode = 'live' AND occurred_at >= (${from}::date::timestamp AT TIME ZONE ${tz}) AND occurred_at < ((${to}::date + 1)::timestamp AT TIME ZONE ${tz})`;
    return this.useImported ? base : `${base} AND visitor_id IN (SELECT visitor_id FROM muninn.apollo_events WHERE ${this.where})`;
  }

  /** SQL condition (on a row of `events`) matching a goal or funnel step. */
  stepCond(step: Step): string {
    if (step.type === "event") return `name = ${this.p(step.match)}`;
    const pattern = step.match.replace(/[\\%_]/g, (c) => "\\" + c).replace(/\*/g, "%");
    return `name = 'pageview' AND path LIKE ${this.p(pattern)}`;
  }

  p(v: unknown): string {
    this.params.push(v);
    return `$${this.params.length}`;
  }

  run<T>(text: string): Promise<T[]> {
    return sql.query(text, this.params) as Promise<T[]>;
  }
}

// ---------- Queries ----------

export type Summary = {
  visitors: number;
  visits: number;
  pageviews: number;
  views_per_visit: number;
  bounce_rate: number; // 0..1
  avg_duration_s: number;
};

export async function getSummary(site: Site, range: Range, filters: Filters): Promise<Summary> {
  const q = new Query(site, range, filters);
  const [row] = await q.run<Record<string, string | null>>(`
    WITH s AS (
      SELECT session_id, min(visitor_id) AS visitor_id,
        count(*) FILTER (WHERE name = 'pageview') AS pv,
        count(*) FILTER (WHERE name NOT IN ('pageview', 'engagement')) AS ev,
        coalesce(sum(duration_ms), 0) AS dur
      FROM muninn.apollo_events WHERE ${q.where}
      GROUP BY session_id
    )
    , a AS (
      SELECT count(DISTINCT visitor_id) AS visitors,
        count(*) FILTER (WHERE pv > 0) AS visits,
        coalesce(sum(pv), 0) AS pageviews,
        count(*) FILTER (WHERE pv > 0 AND pv <= 1 AND ev = 0) AS bounces,
        coalesce(sum(dur) FILTER (WHERE pv > 0), 0) / 1000.0 AS dur
      FROM s
    ), i AS (
      SELECT coalesce(sum(visitors), 0) AS visitors, coalesce(sum(visits), 0) AS visits,
        coalesce(sum(pageviews), 0) AS pageviews, coalesce(sum(bounces), 0) AS bounces,
        coalesce(sum(duration_s), 0) AS dur
      FROM muninn.apollo_imported_daily WHERE ${q.importedWhere("total")}
    )
    SELECT a.visitors + i.visitors AS visitors, a.visits + i.visits AS visits,
      a.pageviews + i.pageviews AS pageviews, a.bounces + i.bounces AS bounces, a.dur + i.dur AS dur
    FROM a, i`);
  const visits = Number(row.visits);
  const pageviews = Number(row.pageviews);
  return {
    visitors: Number(row.visitors),
    visits,
    pageviews,
    views_per_visit: visits ? pageviews / visits : 0,
    bounce_rate: visits ? Number(row.bounces) / visits : 0,
    avg_duration_s: visits ? Number(row.dur) / visits : 0,
  };
}

export type Point = { bucket: string; visitors: number; pageviews: number; revenue: number /* cents */ };

export async function getTimeseries(site: Site, range: Range, filters: Filters): Promise<Point[]> {
  const q = new Query(site, range, filters);
  const unit = range.granularity;
  const tz = q.p(site.timezone);
  const from = q.p(range.from);
  const to = q.p(range.to);
  const step = unit === "hour" ? "1 hour" : unit === "day" ? "1 day" : "1 month";
  const conv = q.conversionsWhere();
  const rows = await q.run<{ bucket: string; visitors: string; pageviews: string; revenue: string }>(`
    WITH buckets AS (
      SELECT generate_series(
        date_trunc('${unit}', ${from}::date::timestamp),
        date_trunc('${unit}', ${to}::date::timestamp + interval '23 hours'),
        interval '${step}'
      ) AS bucket
    ),
    apollo AS (
      SELECT date_trunc('${unit}', ts AT TIME ZONE ${tz}) AS bucket,
        count(DISTINCT visitor_id) AS visitors,
        count(*) FILTER (WHERE name = 'pageview') AS pageviews
      FROM muninn.apollo_events WHERE ${q.where}
      GROUP BY 1
    ),
    imported AS (
      SELECT date_trunc('${unit}', date::timestamp) AS bucket, sum(visitors) AS visitors, sum(pageviews) AS pageviews
      FROM muninn.apollo_imported_daily WHERE ${unit === "hour" ? "false AND " : ""}${q.importedWhere("total")}
      GROUP BY 1
    ),
    counts AS (
      SELECT bucket, sum(visitors) AS visitors, sum(pageviews) AS pageviews
      FROM (SELECT * FROM apollo UNION ALL SELECT * FROM imported) u
      GROUP BY 1
    ),
    money AS (
      SELECT date_trunc('${unit}', occurred_at AT TIME ZONE ${tz}) AS bucket, sum(amount_cents) AS revenue
      FROM muninn.apollo_conversions WHERE ${conv}
      GROUP BY 1
    )
    SELECT to_char(b.bucket, 'YYYY-MM-DD"T"HH24:MI') AS bucket,
      coalesce(c.visitors, 0) AS visitors, coalesce(c.pageviews, 0) AS pageviews, coalesce(m.revenue, 0) AS revenue
    FROM buckets b LEFT JOIN counts c ON c.bucket = b.bucket LEFT JOIN money m ON m.bucket = b.bucket
    ORDER BY b.bucket`);
  return rows.map((r) => ({
    bucket: r.bucket,
    visitors: Number(r.visitors),
    pageviews: Number(r.pageviews),
    revenue: Number(r.revenue),
  }));
}

export type BreakdownRow = { value: string; visitors: number; count: number };

// Dimension -> SQL. "session" dims are taken from each session's first pageview.
const DIMENSIONS = {
  channel: { expr: CHANNEL_EXPR, scope: "entry" },
  page: { expr: "path", scope: "pageview" },
  entry: { expr: "path", scope: "entry" },
  exit: { expr: "path", scope: "exit" },
  source: { expr: `COALESCE(${SOURCE_EXPR}, 'Direct')`, scope: "entry" },
  referrer: { expr: "referrer", scope: "entry" },
  utm_medium: { expr: "utm_medium", scope: "entry" },
  utm_campaign: { expr: "utm_campaign", scope: "entry" },
  country: { expr: "country", scope: "entry" },
  region: { expr: "region", scope: "entry" },
  city: { expr: "city", scope: "entry" },
  browser: { expr: "browser", scope: "entry" },
  os: { expr: "os", scope: "entry" },
  device: { expr: "device", scope: "entry" },
  event: { expr: "name", scope: "custom" },
} as const;
export type Dimension = keyof typeof DIMENSIONS;

const IMPORTED_DIMENSIONS = new Set<Dimension>([
  "channel", "page", "entry", "source", "utm_medium", "utm_campaign", "country", "region", "city", "device", "browser", "os",
]);

export async function getBreakdown(
  site: Site,
  range: Range,
  filters: Filters,
  dim: Dimension,
  limit = 10,
): Promise<BreakdownRow[]> {
  const q = new Query(site, range, filters);
  const { expr, scope } = DIMENSIONS[dim];
  let apollo: string;
  if (scope === "pageview" || scope === "custom") {
    const nameCond =
      scope === "pageview" ? "name = 'pageview'" : "name NOT IN ('pageview', 'engagement')";
    apollo = `apollo AS (
      SELECT ${expr} AS value, count(DISTINCT visitor_id) AS visitors, count(*) AS count
      FROM muninn.apollo_events WHERE ${q.where} AND ${nameCond} AND ${expr} IS NOT NULL
      GROUP BY 1)`;
  } else {
    const order = scope === "exit" ? "DESC" : "ASC";
    apollo = `firsts AS (
        SELECT DISTINCT ON (session_id) session_id, visitor_id, ${expr} AS value
        FROM muninn.apollo_events WHERE ${q.where} AND name = 'pageview'
        ORDER BY session_id, ts ${order}
      ), apollo AS (
        SELECT value, count(DISTINCT visitor_id) AS visitors, count(*) AS count
        FROM firsts WHERE value IS NOT NULL GROUP BY 1)`;
  }
  // Imported GA4 rows for the same dimension (exit pages, referrer URLs and events aren't imported).
  const importable = IMPORTED_DIMENSIONS.has(dim);
  const imported = `imported AS (
      SELECT value, sum(visitors) AS visitors, sum(${dim === "page" ? "pageviews" : "visits"}) AS count
      FROM muninn.apollo_imported_daily WHERE ${importable ? "" : "false AND "}${q.importedWhere(dim)}
      GROUP BY 1)`;
  const lim = q.p(limit);
  const rows = await q.run<{ value: string; visitors: string; count: string }>(`
    WITH ${apollo}, ${imported}
    SELECT value, sum(visitors) AS visitors, sum(count) AS count
    FROM (SELECT * FROM apollo UNION ALL SELECT * FROM imported) u
    GROUP BY 1 ORDER BY visitors DESC, count DESC LIMIT ${lim}`);
  return rows.map((r) => ({ value: r.value, visitors: Number(r.visitors), count: Number(r.count) }));
}

export async function getRealtime(site: Site): Promise<{ visitors: number; pages: BreakdownRow[] }> {
  const [row] = (await sql`
    SELECT count(DISTINCT visitor_id) AS n FROM muninn.apollo_events
    WHERE site_id = ${site.id} AND ts > now() - interval '5 minutes'`) as { n: string }[];
  const pages = (await sql`
    SELECT path AS value, count(DISTINCT visitor_id) AS visitors, count(*) AS count FROM muninn.apollo_events
    WHERE site_id = ${site.id} AND ts > now() - interval '5 minutes' AND name = 'pageview'
    GROUP BY 1 ORDER BY 2 DESC LIMIT 10`) as { value: string; visitors: string; count: string }[];
  return {
    visitors: Number(row.n),
    pages: pages.map((r) => ({ value: r.value, visitors: Number(r.visitors), count: Number(r.count) })),
  };
}

// ---------- Goals & funnels ----------

export type GoalStat = { visitors: number; conversions: number; rate: number; revenue: number /* cents, from goal completers */ };

/** Conversions for each goal, with rate = converting visitors / all visitors in range. */
export async function getGoalStats(
  site: Site,
  range: Range,
  filters: Filters,
  goals: Step[],
): Promise<GoalStat[]> {
  if (goals.length === 0) return [];
  const q = new Query(site, range, filters);
  const cols = goals
    .map((g, i) => {
      const cond = q.stepCond(g);
      return `count(DISTINCT visitor_id) FILTER (WHERE ${cond}) AS v${i}, count(*) FILTER (WHERE ${cond}) AS c${i}`;
    })
    .join(", ");
  const conv = q.conversionsWhere();
  const money = goals
    .map((g, i) => `(SELECT coalesce(sum(amount_cents), 0) FROM muninn.apollo_conversions WHERE ${conv}
        AND visitor_id IN (SELECT visitor_id FROM muninn.apollo_events WHERE ${q.where} AND ${q.stepCond(g)})) AS r${i}`)
    .join(", ");
  const [row] = await q.run<Record<string, string>>(`
    SELECT count(DISTINCT visitor_id) FILTER (WHERE name = 'pageview') AS total, ${cols}, ${money}
    FROM muninn.apollo_events WHERE ${q.where}`);
  const total = Number(row.total);
  return goals.map((_, i) => {
    const visitors = Number(row[`v${i}`]);
    return { visitors, conversions: Number(row[`c${i}`]), rate: total ? visitors / total : 0, revenue: Number(row[`r${i}`]) };
  });
}

export type FunnelStep = { visits: number };

/**
 * Visits (sessions) that completed each step in order. A step only counts if it
 * happens after the previous step in the same visit.
 */
export async function getFunnel(
  site: Site,
  range: Range,
  filters: Filters,
  steps: Step[],
): Promise<FunnelStep[]> {
  const q = new Query(site, range, filters);
  const ctes = [
    `e AS (SELECT session_id, ts, name, path FROM muninn.apollo_events WHERE ${q.where} AND name <> 'engagement')`,
    `s0 AS (SELECT session_id, min(ts) AS t FROM e WHERE ${q.stepCond(steps[0])} GROUP BY session_id)`,
  ];
  for (let i = 1; i < steps.length; i++) {
    const cond = q.stepCond(steps[i]).replace(/\b(name|path)\b/g, "e.$1");
    ctes.push(
      `s${i} AS (SELECT s.session_id, min(e.ts) AS t FROM s${i - 1} s JOIN e ON e.session_id = s.session_id AND e.ts > s.t AND ${cond} GROUP BY s.session_id)`,
    );
  }
  const counts = steps.map((_, i) => `(SELECT count(*) FROM s${i}) AS n${i}`).join(", ");
  const [row] = await q.run<Record<string, string>>(`WITH ${ctes.join(", ")} SELECT ${counts}`);
  return steps.map((_, i) => ({ visits: Number(row[`n${i}`]) }));
}

// ---------- Revenue ----------

export type RevenueSummary = {
  revenue: number; // net cents (purchases + other valued conversions - refunds)
  orders: number; // purchases
  purchaseTotal: number; // cents, purchases only (for average order value)
  refunds: number; // cents refunded/charged back (positive number)
  buyers: number; // distinct people with a purchase
  webBuyers: number; // of those, people who were tracked on the site (for conversion rate)
  currencies: string[];
};

export async function getRevenue(site: Site, range: Range, filters: Filters): Promise<RevenueSummary> {
  const q = new Query(site, range, filters);
  const [row] = await q.run<Record<string, string | string[] | null>>(`
    SELECT coalesce(sum(amount_cents), 0) AS revenue,
      count(*) FILTER (WHERE type = 'purchase') AS orders,
      coalesce(sum(amount_cents) FILTER (WHERE type = 'purchase'), 0) AS purchase_total,
      coalesce(-sum(amount_cents) FILTER (WHERE amount_cents < 0), 0) AS refunds,
      count(DISTINCT coalesce(email_hash, visitor_id, 'order:' || coalesce(order_id, id::text))) FILTER (WHERE type = 'purchase') AS buyers,
      count(DISTINCT coalesce(email_hash, visitor_id)) FILTER (WHERE type = 'purchase' AND (
        visitor_id IS NOT NULL OR email_hash IN (SELECT email_hash FROM muninn.apollo_visitors WHERE site_id = apollo_conversions.site_id AND email_hash IS NOT NULL)
      )) AS web_buyers,
      array_remove(array_agg(DISTINCT currency), NULL) AS currencies
    FROM muninn.apollo_conversions WHERE ${q.conversionsWhere()}`);
  return {
    revenue: Number(row.revenue),
    orders: Number(row.orders),
    purchaseTotal: Number(row.purchase_total),
    refunds: Number(row.refunds),
    buyers: Number(row.buyers),
    webBuyers: Number(row.web_buyers),
    currencies: (row.currencies as string[]) ?? [],
  };
}

export type RevenueDimension = "channel" | "source" | "campaign" | "product";
export type AttributionModel = "last" | "first";
export type RevenueRow = { value: string; revenue: number; orders: number };

/** Revenue credited to each channel/source/campaign (by first or last touch), or per product. */
export async function getRevenueBreakdown(
  site: Site,
  range: Range,
  filters: Filters,
  dim: RevenueDimension,
  model: AttributionModel,
  limit = 10,
): Promise<RevenueRow[]> {
  const q = new Query(site, range, filters);
  const expr =
    dim === "product"
      ? "unnest(coalesce(products, ARRAY['(no product)']))"
      : model === "first"
        ? { channel: "coalesce(first_touch->>'channel', 'unattributed')", source: "first_touch->>'source'", campaign: "nullif(first_touch->>'campaign', '')" }[dim]
        : { channel: "channel", source: "source", campaign: "campaign" }[dim];
  const lim = q.p(limit);
  const rows = await q.run<{ value: string; revenue: string; orders: string }>(`
    SELECT value, sum(amount_cents) AS revenue, count(*) FILTER (WHERE type = 'purchase') AS orders
    FROM (SELECT ${expr} AS value, amount_cents, type FROM muninn.apollo_conversions WHERE ${q.conversionsWhere()}) c
    WHERE value IS NOT NULL
    GROUP BY 1 ORDER BY revenue DESC LIMIT ${lim}`);
  return rows.map((r) => ({ value: r.value, revenue: Number(r.revenue), orders: Number(r.orders) }));
}

/** Whether a site has ever recorded a live conversion (to show revenue sections). */
export async function hasRevenue(siteId: string): Promise<boolean> {
  const rows = await sql`SELECT 1 FROM muninn.apollo_conversions WHERE site_id = ${siteId} AND mode = 'live' LIMIT 1`;
  return rows.length > 0;
}

// ---------- Engagement & event details ----------

export type PageEngagement = { path: string; views: number; avg_time_s: number; avg_scroll: number | null };

/**
 * Per page: how long people actually looked (visible time) and how far they scrolled.
 * A page view can send several engagement pings (tab hidden and shown again), so they're
 * combined per visit and page first.
 */
export async function getPageEngagement(site: Site, range: Range, filters: Filters, limit = 10): Promise<PageEngagement[]> {
  const q = new Query(site, range, filters);
  const lim = q.p(limit);
  const rows = await q.run<{ path: string; views: string; avg_time: string; avg_scroll: string | null }>(`
    WITH per_view AS (
      SELECT session_id, path, sum(duration_ms) AS ms, max(scroll_pct) AS scroll
      FROM muninn.apollo_events WHERE ${q.where} AND name = 'engagement'
      GROUP BY session_id, path
    )
    SELECT path, count(*) AS views, avg(ms) / 1000.0 AS avg_time, avg(scroll) AS avg_scroll
    FROM per_view GROUP BY path ORDER BY views DESC LIMIT ${lim}`);
  return rows.map((r) => ({
    path: r.path,
    views: Number(r.views),
    avg_time_s: Number(r.avg_time),
    avg_scroll: r.avg_scroll == null ? null : Number(r.avg_scroll),
  }));
}

export type EventDetail = { property: string; value: string; count: number; visitors: number };

/** The most common property values of one custom event (e.g. which files were downloaded). */
export async function getEventDetails(site: Site, range: Range, filters: Filters, eventName: string, limit = 15): Promise<EventDetail[]> {
  const q = new Query(site, range, filters);
  const name = q.p(eventName);
  const lim = q.p(limit);
  const rows = await q.run<{ property: string; value: string; count: string; visitors: string }>(`
    SELECT kv.key AS property, left(kv.value, 300) AS value, count(*) AS count, count(DISTINCT visitor_id) AS visitors
    FROM muninn.apollo_events, jsonb_each_text(coalesce(props, '{}'::jsonb)) kv
    WHERE ${q.where} AND name = ${name} AND kv.key NOT IN ('revenue', 'amount', 'email')
    GROUP BY 1, 2 ORDER BY count DESC LIMIT ${lim}`);
  return rows.map((r) => ({ property: r.property, value: r.value, count: Number(r.count), visitors: Number(r.visitors) }));
}

// ---------- Conversions page ----------

/** A goal with its optional value per completion (cents, site currency). */
export type ValuedGoal = Step & { value_cents: number | string | null };

const goalValue = (g: ValuedGoal) => Number(g.value_cents ?? 0);
const NOT_REFUND = `type NOT IN ('refund', 'chargeback')`;

export type ConversionTypeRow = { type: string; count: number; people: number; value: number /* cents, signed */ };

/** Every kind of recorded conversion in the range: purchases, leads, refunds, custom types. */
export async function getConversionTypes(site: Site, range: Range): Promise<ConversionTypeRow[]> {
  const q = new Query(site, range, {});
  const rows = await q.run<{ type: string; count: string; people: string; value: string }>(`
    SELECT type, count(*) AS count,
      count(DISTINCT coalesce(email_hash, visitor_id, 'order:' || coalesce(order_id, id::text))) AS people,
      coalesce(sum(amount_cents), 0) AS value
    FROM muninn.apollo_conversions WHERE ${q.conversionsWhere()}
    GROUP BY type ORDER BY sum(amount_cents) DESC NULLS LAST, count(*) DESC`);
  return rows.map((r) => ({ type: r.type, count: Number(r.count), people: Number(r.people), value: Number(r.value) }));
}

/**
 * Visitors in the range, and how many of them converted: completed any goal or made any
 * conversion other than a refund. (Server-only sales with no tracked visitor can't count here.)
 */
export async function getConvertingVisitors(site: Site, range: Range, goals: Step[]): Promise<{ visitors: number; converters: number }> {
  const q = new Query(site, range, {});
  const goalHits = goals.length
    ? `SELECT visitor_id FROM muninn.apollo_events WHERE ${q.where} AND (${goals.map((g) => q.stepCond(g)).join(" OR ")}) UNION `
    : "";
  const [row] = await q.run<{ visitors: string; converters: string }>(`
    SELECT (SELECT count(DISTINCT visitor_id) FROM muninn.apollo_events WHERE ${q.where} AND name = 'pageview') AS visitors,
      (SELECT count(*) FROM (${goalHits}SELECT visitor_id FROM muninn.apollo_conversions
        WHERE ${q.conversionsWhere()} AND ${NOT_REFUND} AND visitor_id IS NOT NULL) x) AS converters`);
  return { visitors: Number(row.visitors), converters: Number(row.converters) };
}

export type ConversionPoint = {
  bucket: string;
  conversions: number; // goal completions + sales and other non-refund conversions
  goals: number;
  sales: number; // purchases
  revenue: number; // cents, net of refunds
  value: number; // cents: revenue + goal value
};

export async function getConversionSeries(site: Site, range: Range, goals: ValuedGoal[]): Promise<ConversionPoint[]> {
  const q = new Query(site, range, {});
  const unit = range.granularity;
  const tz = q.p(site.timezone);
  const from = q.p(range.from);
  const to = q.p(range.to);
  const step = unit === "hour" ? "1 hour" : unit === "day" ? "1 day" : "1 month";
  const conds = goals.map((g) => q.stepCond(g));
  const n = conds.length ? conds.map((c) => `(${c})::int`).join(" + ") : "0";
  const v = conds.length ? conds.map((c, i) => `(${c})::int * ${q.p(goalValue(goals[i]))}::bigint`).join(" + ") : "0";
  const rows = await q.run<{ bucket: string; goals: string; goal_value: string; sales: string; other: string; revenue: string }>(`
    WITH buckets AS (
      SELECT generate_series(
        date_trunc('${unit}', ${from}::date::timestamp),
        date_trunc('${unit}', ${to}::date::timestamp + interval '23 hours'),
        interval '${step}'
      ) AS bucket
    ),
    g AS (
      SELECT date_trunc('${unit}', ts AT TIME ZONE ${tz}) AS bucket, sum(${n}) AS goals, sum(${v}) AS goal_value
      FROM muninn.apollo_events WHERE ${q.where} ${conds.length ? `AND (${conds.join(" OR ")})` : "AND false"}
      GROUP BY 1
    ),
    c AS (
      SELECT date_trunc('${unit}', occurred_at AT TIME ZONE ${tz}) AS bucket,
        count(*) FILTER (WHERE type = 'purchase') AS sales,
        count(*) FILTER (WHERE type <> 'purchase' AND ${NOT_REFUND}) AS other,
        sum(amount_cents) AS revenue
      FROM muninn.apollo_conversions WHERE ${q.conversionsWhere()}
      GROUP BY 1
    )
    SELECT to_char(b.bucket, 'YYYY-MM-DD"T"HH24:MI') AS bucket,
      coalesce(g.goals, 0) AS goals, coalesce(g.goal_value, 0) AS goal_value,
      coalesce(c.sales, 0) AS sales, coalesce(c.other, 0) AS other, coalesce(c.revenue, 0) AS revenue
    FROM buckets b LEFT JOIN g ON g.bucket = b.bucket LEFT JOIN c ON c.bucket = b.bucket
    ORDER BY b.bucket`);
  return rows.map((r) => {
    const goalsN = Number(r.goals), sales = Number(r.sales), revenue = Number(r.revenue);
    return {
      bucket: r.bucket,
      conversions: goalsN + sales + Number(r.other),
      goals: goalsN,
      sales,
      revenue,
      value: revenue + Number(r.goal_value),
    };
  });
}

export type ConversionDimension = "channel" | "source" | "campaign";
export type ChannelConversionRow = { value: string; goals: number; goalValue: number; sales: number; revenue: number };

/**
 * Goal completions and sales credited to each channel, source or campaign. Goals are credited
 * to the visit they happened in (its landing hit); sales by first or last touch.
 */
export async function getConversionsByDimension(
  site: Site,
  range: Range,
  goals: ValuedGoal[],
  dim: ConversionDimension,
  model: AttributionModel,
): Promise<ChannelConversionRow[]> {
  const q = new Query(site, range, {});
  const conds = goals.map((g) => q.stepCond(g));
  const landing = {
    channel: CHANNEL_EXPR,
    source: `coalesce(${SOURCE_EXPR}, 'Direct')`,
    campaign: "coalesce(nullif(utm_campaign, ''), '(no campaign)')",
  }[dim];
  const sale =
    model === "first"
      ? {
          channel: "coalesce(first_touch->>'channel', 'unattributed')",
          source: "coalesce(nullif(first_touch->>'source', ''), 'Direct')",
          campaign: "coalesce(nullif(first_touch->>'campaign', ''), '(no campaign)')",
        }[dim]
      : { channel: "channel", source: "coalesce(nullif(source, ''), 'Direct')", campaign: "coalesce(nullif(campaign, ''), '(no campaign)')" }[dim];
  const n = conds.map((c) => `(${c})::int`).join(" + ");
  const v = conds.map((c, i) => `(${c})::int * ${q.p(goalValue(goals[i]))}::bigint`).join(" + ");
  const goalPart = conds.length
    ? `SELECT l.val AS value, sum(h.n) AS goals, sum(h.v) AS goal_value, 0 AS sales, 0 AS revenue
       FROM (SELECT session_id, ${n} AS n, ${v} AS v FROM muninn.apollo_events WHERE ${q.where} AND (${conds.join(" OR ")})) h
       JOIN (SELECT DISTINCT ON (session_id) session_id, ${landing} AS val FROM muninn.apollo_events
             WHERE ${q.where} AND name = 'pageview' ORDER BY session_id, ts) l ON l.session_id = h.session_id
       GROUP BY 1 UNION ALL `
    : "";
  const rows = await q.run<{ value: string; goals: string; goal_value: string; sales: string; revenue: string }>(`
    SELECT value, sum(goals) AS goals, sum(goal_value) AS goal_value, sum(sales) AS sales, sum(revenue) AS revenue
    FROM (${goalPart}
      SELECT ${sale} AS value, 0 AS goals, 0 AS goal_value, count(*) FILTER (WHERE type = 'purchase') AS sales,
        coalesce(sum(amount_cents), 0) AS revenue
      FROM muninn.apollo_conversions WHERE ${q.conversionsWhere()} GROUP BY 1) u
    WHERE value IS NOT NULL
    GROUP BY 1 ORDER BY sum(revenue) + sum(goal_value) DESC, sum(goals) + sum(sales) DESC LIMIT 25`);
  return rows.map((r) => ({
    value: r.value,
    goals: Number(r.goals),
    goalValue: Number(r.goal_value),
    sales: Number(r.sales),
    revenue: Number(r.revenue),
  }));
}

export type RecentConversion = {
  id: number;
  occurred_at: string;
  type: string;
  order_id: string | null;
  amount_cents: number;
  currency: string;
  channel: string;
  source: string | null;
  campaign: string | null;
  products: string[] | null;
  origin: string;
  person: string | null; // People page key
};

export async function getRecentConversions(site: Site, range: Range, limit = 50): Promise<RecentConversion[]> {
  const q = new Query(site, range, {});
  const lim = q.p(limit);
  const rows = await q.run<Omit<RecentConversion, "amount_cents"> & { amount_cents: string }>(`
    SELECT id, occurred_at, type, order_id, amount_cents, currency, channel, source, campaign, products, origin,
      CASE WHEN email_hash IS NOT NULL THEN 'e-' || email_hash WHEN visitor_id IS NOT NULL THEN 'v-' || visitor_id END AS person
    FROM muninn.apollo_conversions WHERE ${q.conversionsWhere()}
    ORDER BY occurred_at DESC, id DESC LIMIT ${lim}`);
  return rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents) }));
}

// ---------- Visitor flow ----------

export type FlowNode = { id: string; step: number; label: string; count: number; dropoff: number; other?: boolean };
export type FlowLink = { source: string; target: string; count: number };
export type VisitorFlow = { steps: number; start: "page" | "channel"; visits: number; nodes: FlowNode[]; links: FlowLink[] };

export const OTHER_PAGES = "(other pages)";

/**
 * How visits move through the site: the landing page, then the 2nd, 3rd... page viewed
 * (a reload of the same page doesn't count as a step), optionally starting from the visit's
 * channel. Each column keeps its top pages; the rest are grouped as "(other pages)".
 * dropoff = visits that ended on that node.
 */
export async function getVisitorFlow(
  site: Site,
  range: Range,
  opts: { start: "page" | "channel"; steps?: number; top?: number },
): Promise<VisitorFlow> {
  const pageSteps = opts.steps ?? 4;
  const top = opts.top ?? 6;
  const q = new Query(site, range, {});
  const maxStep = q.p(pageSteps);
  const rows = await q.run<{ kind: string; step: number; a: string; b: string | null; n: string }>(`
    WITH pv AS (
      SELECT session_id, path, ts, lag(path) OVER (PARTITION BY session_id ORDER BY ts) AS prev
      FROM muninn.apollo_events WHERE ${q.where} AND name = 'pageview'
    ),
    seq AS (
      SELECT session_id, path, row_number() OVER (PARTITION BY session_id ORDER BY ts)::int AS step
      FROM pv WHERE prev IS DISTINCT FROM path
    ),
    s AS (SELECT * FROM seq WHERE step <= ${maxStep}),
    landing AS (
      SELECT DISTINCT ON (session_id) session_id, ${CHANNEL_EXPR} AS channel
      FROM muninn.apollo_events WHERE ${q.where} AND name = 'pageview' ORDER BY session_id, ts
    )
    SELECT 'node' AS kind, step, path AS a, NULL AS b, count(*) AS n FROM s GROUP BY step, path
    UNION ALL
    SELECT 'link', x.step, x.path, y.path, count(*) FROM s x JOIN s y ON y.session_id = x.session_id AND y.step = x.step + 1
    GROUP BY x.step, x.path, y.path
    ${opts.start === "channel"
      ? `UNION ALL SELECT 'node', 0, channel, NULL, count(*) FROM landing GROUP BY channel
         UNION ALL SELECT 'link', 0, l.channel, s.path, count(*) FROM landing l JOIN s ON s.session_id = l.session_id AND s.step = 1
         GROUP BY l.channel, s.path`
      : ""}`);

  const first = opts.start === "channel" ? 0 : 1;
  // Keep each column's top entries; everything else in that column becomes "(other pages)".
  const kept = new Map<number, Set<string>>();
  for (let step = first; step <= pageSteps; step++) {
    const col = rows.filter((r) => r.kind === "node" && Number(r.step) === step).sort((x, y) => Number(y.n) - Number(x.n));
    kept.set(step, new Set(col.slice(0, step === 0 ? 12 : top).map((r) => r.a)));
  }
  const key = (step: number, value: string) => (kept.get(step)?.has(value) ? value : OTHER_PAGES);
  const nodeId = (step: number, label: string) => `${step}|${label}`;

  const nodes = new Map<string, FlowNode>();
  for (const r of rows) {
    if (r.kind !== "node") continue;
    const step = Number(r.step);
    const label = key(step, r.a);
    const id = nodeId(step, label);
    const node = nodes.get(id) ?? { id, step, label, count: 0, dropoff: 0, other: label === OTHER_PAGES };
    node.count += Number(r.n);
    nodes.set(id, node);
  }
  const links = new Map<string, FlowLink>();
  for (const r of rows) {
    if (r.kind !== "link" || r.b == null) continue;
    const step = Number(r.step);
    const source = nodeId(step, key(step, r.a));
    const target = nodeId(step + 1, key(step + 1, r.b));
    const id = `${source}>${target}`;
    const link = links.get(id) ?? { source, target, count: 0 };
    link.count += Number(r.n);
    links.set(id, link);
  }
  for (const n of nodes.values()) {
    const out = [...links.values()].filter((l) => l.source === n.id).reduce((s, l) => s + l.count, 0);
    n.dropoff = Math.max(0, n.count - out);
  }
  const visits = [...nodes.values()].filter((n) => n.step === first).reduce((s, n) => s + n.count, 0);
  const order = (a: FlowNode, b: FlowNode) => a.step - b.step || Number(a.other) - Number(b.other) || b.count - a.count;
  return { steps: pageSteps, start: opts.start, visits, nodes: [...nodes.values()].sort(order), links: [...links.values()] };
}
