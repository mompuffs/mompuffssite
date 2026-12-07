import "server-only";
import { CHANNEL_LABELS, type Channel } from "./attribution";
import { appUrl, emailConfigured, sendEmail as sendVolundEmail } from "./host";
import { BASE, SITE_ID, getSite, sql, type Site } from "./db";
import { getGoals } from "./goals";
import {
  addDays,
  getBreakdown,
  getGoalStats,
  getSummary,
  localToday,
  previousRange,
  resolveRange,
  type BreakdownRow,
  type Range,
  type Summary,
} from "./stats";

export type Frequency = "weekly" | "monthly";

export type Subscription = {
  id: number;
  site_id: string;
  email: string;
  frequency: Frequency;
  last_period: string | null;
  last_sent_at: string | null;
};

export async function getSubscriptions(siteId: string): Promise<Subscription[]> {
  return (await sql`
    SELECT id, site_id, email, frequency, last_period, last_sent_at FROM muninn.apollo_report_subscriptions
    WHERE site_id = ${siteId} ORDER BY email, frequency`) as Subscription[];
}

/**
 * The period a report due *today* (in the site's timezone) should cover, or null if
 * none is due: weekly reports go out Mondays for the previous Mon–Sun, monthly
 * reports on the 1st for the previous calendar month.
 */
export function duePeriod(
  freq: Frequency,
  tz: string,
  today = localToday(tz),
): { from: string; to: string; key: string } | null {
  const d = new Date(today + "T00:00:00Z");
  if (freq === "weekly") {
    if (d.getUTCDay() !== 1) return null;
    const from = addDays(today, -7);
    return { from, to: addDays(today, -1), key: `weekly:${from}` };
  }
  if (d.getUTCDate() !== 1) return null;
  const to = addDays(today, -1);
  const from = to.slice(0, 8) + "01";
  return { from, to, key: `monthly:${from.slice(0, 7)}` };
}

// ---------- Email rendering ----------

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function fmtDuration(s: number): string {
  return s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

function fmtDate(d: string): string {
  return new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
}

function change(cur: number, old: number, lowerIsBetter = false): string {
  if (!old) return `<span style="color:#6b7280">—</span>`;
  const c = (cur - old) / old;
  if (Math.round(c * 100) === 0) return `<span style="color:#6b7280">0%</span>`;
  const good = lowerIsBetter ? c < 0 : c > 0;
  return `<span style="color:${good ? "#059669" : "#dc2626"}">${c > 0 ? "▲" : "▼"} ${Math.abs(Math.round(c * 100))}%</span>`;
}

function metricCell(label: string, value: string, delta: string): string {
  return `<td style="padding:12px;border:1px solid #e3e6eb;border-radius:8px;width:33%;vertical-align:top">
    <div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#6b7280">${label}</div>
    <div style="font-size:22px;font-weight:600;margin:4px 0">${value}</div>
    <div style="font-size:12px">${delta}</div></td>`;
}

function table(title: string, rows: BreakdownRow[], col: string, format: (v: string) => string = esc): string {
  if (!rows.length) return "";
  const body = rows
    .map(
      (r) => `<tr><td style="padding:6px 0;border-bottom:1px solid #f0f1f4;font-size:14px;word-break:break-all">${format(r.value)}</td>
      <td style="padding:6px 0;border-bottom:1px solid #f0f1f4;font-size:14px;text-align:right;font-weight:600">${r.visitors.toLocaleString()}</td></tr>`,
    )
    .join("");
  return `<h3 style="font-size:15px;margin:28px 0 8px">${title}</h3>
    <table width="100%" cellspacing="0" cellpadding="0">
      <tr><td style="font-size:11px;text-transform:uppercase;color:#6b7280;padding-bottom:4px">${col}</td>
      <td style="font-size:11px;text-transform:uppercase;color:#6b7280;text-align:right;padding-bottom:4px">Visitors</td></tr>
      ${body}</table>`;
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
const country = (code: string) => {
  try {
    return esc(regionNames.of(code) ?? code);
  } catch {
    return esc(code);
  }
};

export async function buildReport(
  site: Site,
  range: Range,
  heading: string,
  appUrl: string,
): Promise<{ subject: string; html: string }> {
  const goals = await getGoals(site.id);
  const [cur, prev, channels, pages, sources, countries, goalStats] = await Promise.all([
    getSummary(site, range, {}),
    getSummary(site, previousRange(range), {}),
    getBreakdown(site, range, {}, "channel", 8),
    getBreakdown(site, range, {}, "page", 8),
    getBreakdown(site, range, {}, "source", 8),
    getBreakdown(site, range, {}, "country", 5),
    getGoalStats(site, range, {}, goals),
  ]);
  const m = (k: keyof Summary) => [cur[k], prev[k]] as const;
  const dates = range.from === range.to ? fmtDate(range.from) : `${fmtDate(range.from)} – ${fmtDate(range.to)}`;
  const link = `${appUrl}${BASE}/dashboard?period=custom&from=${range.from}&to=${range.to}`;

  const goalsHtml = goals.length
    ? `<h3 style="font-size:15px;margin:28px 0 8px">Goal conversions</h3>
      <table width="100%" cellspacing="0" cellpadding="0">${goals
        .map(
          (g, i) => `<tr><td style="padding:6px 0;border-bottom:1px solid #f0f1f4;font-size:14px">${esc(g.name)}</td>
          <td style="padding:6px 0;border-bottom:1px solid #f0f1f4;font-size:14px;text-align:right">${goalStats[i].visitors.toLocaleString()} visitors</td>
          <td style="padding:6px 0;border-bottom:1px solid #f0f1f4;font-size:14px;text-align:right;font-weight:600;width:70px">${(goalStats[i].rate * 100).toFixed(1)}%</td></tr>`,
        )
        .join("")}</table>`
    : "";

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f6f7f9;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#16181d">
  <table width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 12px">
  <table width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#fff;border-radius:12px;border:1px solid #e3e6eb">
  <tr><td style="padding:28px">
    <div style="font-size:13px;color:#4f46e5;font-weight:600">MUNINN · ${esc(heading.toUpperCase())}</div>
    <h1 style="font-size:22px;margin:6px 0 2px">${esc(site.name)}</h1>
    <div style="font-size:14px;color:#6b7280">${dates} · compared with the previous period</div>
    <table width="100%" cellspacing="8" cellpadding="0" style="margin:20px -8px 0">
      <tr>${metricCell("Unique visitors", cur.visitors.toLocaleString(), change(...m("visitors")))}
          ${metricCell("Visits", cur.visits.toLocaleString(), change(...m("visits")))}
          ${metricCell("Pageviews", cur.pageviews.toLocaleString(), change(...m("pageviews")))}</tr>
      <tr>${metricCell("Views / visit", cur.views_per_visit.toFixed(2), change(...m("views_per_visit")))}
          ${metricCell("Bounce rate", `${Math.round(cur.bounce_rate * 100)}%`, change(...m("bounce_rate"), true))}
          ${metricCell("Visit duration", fmtDuration(cur.avg_duration_s), change(...m("avg_duration_s")))}</tr>
    </table>
    ${table("Top channels", channels, "Channel", (v) => esc(CHANNEL_LABELS[v as Channel] ?? v))}
    ${table("Top pages", pages, "Page")}
    ${table("Top sources", sources, "Source")}
    ${table("Top countries", countries, "Country", country)}
    ${goalsHtml}
    <div style="margin-top:28px"><a href="${esc(link)}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px;font-weight:600">Open full dashboard</a></div>
  </td></tr></table>
  <div style="font-size:12px;color:#9ca3af;padding:16px">Muninn analytics report for ${esc(site.domain)}. Manage who receives these under Muninn → Settings in the admin.</div>
  </td></tr></table></body></html>`;

  const visitors = `${cur.visitors.toLocaleString()} ${cur.visitors === 1 ? "visitor" : "visitors"}`;
  return { subject: `${site.name}: ${visitors} · ${heading} (${dates})`, html };
}

export function rangeFor(site: Site, from: string, to: string): Range {
  return resolveRange(site.timezone, "custom", from, to);
}

export { appUrl };

// ---------- Sending ----------

export async function sendEmail(to: string, subject: string, html: string): Promise<void> {
  if (!emailConfigured()) throw new Error("Email isn't set up on this site (RESEND_API_KEY).");
  const text = html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  await sendVolundEmail({ to, subject, html, text });
}

/**
 * Sends the weekly/monthly reports due today. Runs from the tracker's hits (at most once an
 * hour, claimed in the database so parallel hits don't double up) and from the cron URL.
 */
export async function maybeSendReports(force = false) {
  if (!force) {
    const claimed = await sql`
      UPDATE muninn.apollo_sites SET reports_checked_at = now()
      WHERE id = ${SITE_ID} AND (reports_checked_at IS NULL OR reports_checked_at < now() - interval '1 hour')
      RETURNING id`;
    if (!claimed.length) return [];
  }
  return sendDueReports();
}

export async function sendDueReports() {
  const site = await getSite();
  const rows = (await sql`
    SELECT id, email, frequency, last_period FROM muninn.apollo_report_subscriptions WHERE site_id = ${site.id}`) as Pick<Subscription, "id" | "email" | "frequency" | "last_period">[];
  const built = new Map<string, Promise<{ subject: string; html: string }>>();
  const results: { email: string; period: string; ok: boolean; error?: string }[] = [];

  for (const row of rows) {
    const due = duePeriod(row.frequency, site.timezone);
    if (!due || row.last_period === due.key) continue;

    // Claim the send first so an overlapping run can't send it twice.
    const claimed = await sql`
      UPDATE muninn.apollo_report_subscriptions SET last_period = ${due.key}
      WHERE id = ${row.id} AND last_period IS NOT DISTINCT FROM ${row.last_period}::text
      RETURNING id`;
    if (!claimed.length) continue;

    if (!built.has(due.key)) {
      const heading = row.frequency === "weekly" ? "Weekly report" : "Monthly report";
      built.set(due.key, buildReport(site, rangeFor(site, due.from, due.to), heading, appUrl()));
    }
    try {
      const { subject, html } = await built.get(due.key)!;
      await sendEmail(row.email, subject, html);
      await sql`UPDATE muninn.apollo_report_subscriptions SET last_sent_at = now() WHERE id = ${row.id}`;
      results.push({ email: row.email, period: due.key, ok: true });
    } catch (e) {
      // Release the claim so a later run can retry.
      await sql`UPDATE muninn.apollo_report_subscriptions SET last_period = ${row.last_period} WHERE id = ${row.id}`;
      results.push({ email: row.email, period: due.key, ok: false, error: String(e) });
    }
  }
  return results;
}
