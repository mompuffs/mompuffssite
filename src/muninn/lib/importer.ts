import "server-only";
import { sql, type Site } from "./db";
import { channelFromGa } from "./attribution";
import { runReport, setServiceAccount } from "./ga4";
import { addDays, localToday } from "./stats";

// Each step imports one dimension for the whole date range, so every request stays short.
const METRICS = ["totalUsers", "sessions", "screenPageViews", "engagedSessions", "userEngagementDuration"];

const skipPlaceholder = (v: string) => (!v || /^\(.*\)$/.test(v) ? null : v);

export const IMPORT_STEPS: { dimension: string; label: string; ga?: string; normalize?: (v: string) => string | null }[] = [
  { dimension: "total", label: "Daily totals" },
  { dimension: "channel", label: "Channels", ga: "sessionDefaultChannelGroup", normalize: channelFromGa },
  { dimension: "page", label: "Pages", ga: "pagePath", normalize: skipPlaceholder },
  { dimension: "entry", label: "Entry pages", ga: "landingPage", normalize: skipPlaceholder },
  {
    dimension: "source",
    label: "Sources",
    ga: "sessionSource",
    normalize: (v) => (v === "(direct)" ? "Direct" : skipPlaceholder(v)?.replace(/^www\./, "") ?? null),
  },
  { dimension: "utm_medium", label: "Mediums", ga: "sessionMedium", normalize: skipPlaceholder },
  { dimension: "utm_campaign", label: "Campaigns", ga: "sessionCampaignName", normalize: skipPlaceholder },
  { dimension: "country", label: "Countries", ga: "countryId", normalize: skipPlaceholder },
  { dimension: "region", label: "Regions", ga: "region", normalize: skipPlaceholder },
  { dimension: "city", label: "Cities", ga: "city", normalize: skipPlaceholder },
  {
    dimension: "device",
    label: "Devices",
    ga: "deviceCategory",
    normalize: (v) => (skipPlaceholder(v) ? v[0].toUpperCase() + v.slice(1) : null),
  },
  { dimension: "browser", label: "Browsers", ga: "browser", normalize: skipPlaceholder },
  {
    dimension: "os",
    label: "Operating systems",
    ga: "operatingSystem",
    normalize: (v) => ({ Macintosh: "macOS", "Chrome OS": "ChromeOS" })[v] ?? skipPlaceholder(v),
  },
];

export type ImportRun = {
  id: number;
  site_id: string;
  property_id: string;
  start_date: string;
  end_date: string;
  status: "running" | "done" | "failed";
  progress: string | null;
  error: string | null;
  created_at: string;
  finished_at: string | null;
};

export async function latestImport(siteId: string): Promise<ImportRun | null> {
  const rows = (await sql`
    SELECT id, site_id, property_id, to_char(start_date, 'YYYY-MM-DD') AS start_date,
      to_char(end_date, 'YYYY-MM-DD') AS end_date, status, progress, error, created_at, finished_at
    FROM muninn.apollo_imports WHERE site_id = ${siteId} ORDER BY id DESC LIMIT 1`) as ImportRun[];
  return rows[0] ?? null;
}

export async function importedRange(siteId: string): Promise<{ from: string; to: string } | null> {
  const [row] = (await sql`
    SELECT to_char(min(date), 'YYYY-MM-DD') AS "from", to_char(max(date), 'YYYY-MM-DD') AS "to"
    FROM muninn.apollo_imported_daily WHERE site_id = ${siteId} AND dimension = 'total'`) as { from: string | null; to: string | null }[];
  return row.from && row.to ? { from: row.from, to: row.to } : null;
}

/**
 * Last day to import: the day before Muninn's own tracking starts, so the two never
 * overlap. If Muninn has no data yet, yesterday.
 */
export async function importEndDate(site: Site): Promise<string> {
  const [row] = (await sql`
    SELECT to_char(min(ts AT TIME ZONE ${site.timezone}), 'YYYY-MM-DD') AS first
    FROM muninn.apollo_events WHERE site_id = ${site.id}`) as { first: string | null }[];
  return addDays(row.first ?? localToday(site.timezone), -1);
}

/** Starts a fresh import, replacing any previously imported data for the site. */
export async function startImport(site: Site, propertyId: string, startDate: string): Promise<number> {
  setServiceAccount(site.ga_service_account);
  const endDate = await importEndDate(site);
  if (startDate > endDate) throw new Error(`Nothing to import: Muninn's own data starts ${addDays(endDate, 1)}.`);
  // Check Google access with a tiny report before touching any previously imported data.
  await runReport(propertyId, endDate, endDate, ["date"], ["sessions"]);
  await sql`DELETE FROM muninn.apollo_imported_daily WHERE site_id = ${site.id}`;
  await sql`UPDATE muninn.apollo_imports SET status = 'failed', error = 'Replaced by a newer import' WHERE site_id = ${site.id} AND status = 'running'`;
  const [row] = (await sql`
    INSERT INTO muninn.apollo_imports (site_id, property_id, start_date, end_date, progress)
    VALUES (${site.id}, ${propertyId}, ${startDate}, ${endDate}, '0') RETURNING id`) as { id: number }[];
  return row.id;
}

/** Runs the next pending step of an import. Returns whether the import is finished. */
export async function runImportStep(run: ImportRun, serviceAccount: string | null): Promise<{ done: boolean; label: string }> {
  setServiceAccount(serviceAccount);
  const index = Number(run.progress ?? 0);
  const step = IMPORT_STEPS[index];
  if (!step) {
    await sql`UPDATE muninn.apollo_imports SET status = 'done', finished_at = now() WHERE id = ${run.id}`;
    return { done: true, label: "Done" };
  }

  try {
    const dims = step.ga ? ["date", step.ga] : ["date"];
    const rows = await runReport(run.property_id, run.start_date, run.end_date, dims, METRICS);

    // Aggregate by (date, value): normalization can merge values (e.g. www.google.com + google.com).
    const agg = new Map<string, { date: string; value: string; m: number[] }>();
    for (const r of rows) {
      const raw = step.ga ? r.dims[1] : "";
      const value = step.normalize ? step.normalize(raw) : raw;
      if (value === null) continue;
      const d = r.dims[0];
      const date = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
      const key = `${date}|${value}`;
      const cur = agg.get(key);
      if (cur) cur.m = cur.m.map((x, i) => x + r.metrics[i]);
      else agg.set(key, { date, value: value.slice(0, 1000), m: [...r.metrics] });
    }

    const records = [...agg.values()].map(({ date, value, m: [users, sessions, views, engaged, duration] }) => ({
      date,
      value,
      visitors: Math.round(users),
      visits: Math.round(sessions),
      pageviews: Math.round(views),
      bounces: Math.max(0, Math.round(sessions - engaged)),
      duration_s: Math.round(duration),
    }));
    for (let i = 0; i < records.length; i += 5000) {
      await sql`
        INSERT INTO muninn.apollo_imported_daily (site_id, date, dimension, value, visitors, visits, pageviews, bounces, duration_s)
        SELECT ${run.site_id}, x.date, ${step.dimension}, x.value, x.visitors, x.visits, x.pageviews, x.bounces, x.duration_s
        FROM jsonb_to_recordset(${JSON.stringify(records.slice(i, i + 5000))}::jsonb)
          AS x(date date, value text, visitors int, visits int, pageviews int, bounces int, duration_s bigint)
        ON CONFLICT (site_id, dimension, date, value) DO UPDATE SET
          visitors = EXCLUDED.visitors, visits = EXCLUDED.visits, pageviews = EXCLUDED.pageviews,
          bounces = EXCLUDED.bounces, duration_s = EXCLUDED.duration_s`;
    }

    const next = index + 1;
    const done = next >= IMPORT_STEPS.length;
    await sql`
      UPDATE muninn.apollo_imports SET progress = ${String(next)},
        status = ${done ? "done" : "running"}, finished_at = ${done ? new Date() : null}
      WHERE id = ${run.id}`;
    return { done, label: step.label };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await sql`UPDATE muninn.apollo_imports SET status = 'failed', error = ${message}, finished_at = now() WHERE id = ${run.id}`;
    throw e;
  }
}

export async function deleteImportedData(siteId: string) {
  await sql`DELETE FROM muninn.apollo_imported_daily WHERE site_id = ${siteId}`;
  await sql`DELETE FROM muninn.apollo_imports WHERE site_id = ${siteId}`;
}
