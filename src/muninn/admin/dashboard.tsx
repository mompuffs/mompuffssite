import type { PluginPageProps } from "@/muninn/types";
import { Shell } from "@/muninn/components/Shell";
import { BASE } from "@/muninn/lib/db";
import Link from "next/link";
import { BreakdownCard } from "@/muninn/components/BreakdownCard";
import { RangePicker } from "@/muninn/components/RangePicker";
import { RevenueCard } from "@/muninn/components/RevenueCard";
import { Realtime } from "@/muninn/components/Realtime";
import { TrendChart } from "@/muninn/components/TrendChart";
import { CHANNEL_LABELS, type Channel } from "@/muninn/lib/attribution";
import { requireSite } from "@/muninn/lib/auth";
import { getGoals } from "@/muninn/lib/goals";
import { importedRange } from "@/muninn/lib/importer";
import { formatMoney } from "@/muninn/lib/money";
import {
  FILTER_KEYS,
  PERIODS,
  getBreakdown,
  getEventDetails,
  getGoalStats,
  getPageEngagement,
  getRevenue,
  getRevenueBreakdown,
  hasRevenue,
  getRealtime,
  getSummary,
  getTimeseries,
  previousRange,
  resolveRange,
  type Dimension,
  type EventDetail,
  type PageEngagement,
  type FilterKey,
  type Filters,
  type RevenueDimension,
  type RevenueSummary,
  type Summary,
} from "@/muninn/lib/stats";

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

function formatDuration(s: number): string {
  if (s < 60) return `${Math.round(s)}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.round(s % 60)}s`;
}

const METRICS: { key: keyof Summary; label: string; format: (n: number) => string; lowerIsBetter?: boolean }[] = [
  { key: "visitors", label: "Unique visitors", format: (n) => n.toLocaleString() },
  { key: "visits", label: "Visits", format: (n) => n.toLocaleString() },
  { key: "pageviews", label: "Pageviews", format: (n) => n.toLocaleString() },
  { key: "views_per_visit", label: "Views / visit", format: (n) => n.toFixed(2) },
  { key: "bounce_rate", label: "Bounce rate", format: (n) => `${Math.round(n * 100)}%`, lowerIsBetter: true },
  { key: "avg_duration_s", label: "Visit duration", format: formatDuration },
];

function GoalsCard({
  goals,
  query,
  activeGoal,
  currency,
}: {
  goals: { id: number; name: string; visitors: number; conversions: number; rate: number; revenue: number }[];
  query: Record<string, string | string[] | undefined>;
  activeGoal?: number;
  currency?: string;
}) {
  const href = (id: number) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      const val = one(v);
      if (val) next.set(k, val);
    }
    next.set("f_goal", String(id));
    return `${BASE}/dashboard?${next}`;
  };
  return (
    <div className="card flex min-h-[22rem] flex-col p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-semibold">Goal conversions</h3>
        <Link href={`${BASE}/goals`} className="text-xs text-accent hover:underline">Manage goals</Link>
      </div>
      {goals.length === 0 ? (
        <div className="m-auto text-center text-sm text-muted">
          <p>No goals yet.</p>
          <Link href={`${BASE}/goals`} className="text-accent hover:underline">Set up a goal</Link>
        </div>
      ) : (
        <>
          <div className="mb-1 flex justify-between text-xs font-medium uppercase tracking-wide text-muted">
            <span>Goal</span>
            <span className="flex gap-4">
              <span className="w-16 text-right">Uniques</span>
              <span className="w-16 text-right">Total</span>
              <span className="w-14 text-right">CR</span>
              {currency && <span className="w-20 text-right" title="Revenue from people who completed the goal">Revenue</span>}
            </span>
          </div>
          <ul className="space-y-1">
            {goals.map((g) => (
              <li key={g.id} className="flex items-center gap-4 text-sm">
                <Link
                  href={href(g.id)}
                  className={`relative flex min-w-0 flex-1 items-center px-2 py-1 hover:underline ${activeGoal === g.id ? "font-semibold" : ""}`}
                >
                  <span className="absolute inset-y-0 left-0 rounded bg-bar" style={{ width: `${g.rate * 100}%` }} />
                  <span className="relative truncate">{g.name}</span>
                </Link>
                <span className="w-16 text-right tabular-nums">{g.visitors.toLocaleString()}</span>
                <span className="w-16 text-right tabular-nums text-muted">{g.conversions.toLocaleString()}</span>
                <span className="w-14 text-right font-medium tabular-nums">{(g.rate * 100).toFixed(1)}%</span>
                {currency && <span className="w-20 text-right tabular-nums">{formatMoney(g.revenue, currency, true)}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function EngagementCard({ rows }: { rows: PageEngagement[] }) {
  const max = Math.max(1, ...rows.map((r) => r.avg_time_s));
  return (
    <div className="card flex min-h-[22rem] flex-col p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-semibold">Page engagement</h3>
        <span className="text-xs text-muted" title="Time the page was actually visible, and how far down people scrolled">time visible · scroll depth</span>
      </div>
      <div className="mb-1 flex justify-between text-xs font-medium uppercase tracking-wide text-muted">
        <span>Page</span>
        <span className="flex gap-4">
          <span className="w-16 text-right">Views</span>
          <span className="w-16 text-right">Avg time</span>
          <span className="w-16 text-right">Scroll</span>
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="m-auto text-sm text-muted">No engagement data yet</p>
      ) : (
        <ul className="space-y-1">
          {rows.map((r) => (
            <li key={r.path} className="flex items-center gap-4 text-sm">
              <div className="relative flex min-w-0 flex-1 items-center px-2 py-1">
                <span className="absolute inset-y-0 left-0 rounded bg-bar" style={{ width: `${(r.avg_time_s / max) * 100}%` }} />
                <span className="relative truncate font-mono text-xs" title={r.path}>{r.path}</span>
              </div>
              <span className="w-16 text-right tabular-nums text-muted">{r.views.toLocaleString()}</span>
              <span className="w-16 text-right tabular-nums">{formatDuration(r.avg_time_s)}</span>
              <span className="w-16 text-right tabular-nums">{r.avg_scroll == null ? "—" : `${Math.round(r.avg_scroll)}%`}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EventDetailsCard({ name, rows }: { name: string; rows: EventDetail[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="card flex min-h-[22rem] flex-col p-4">
      <h3 className="mb-3 font-semibold">Details: {name}</h3>
      <div className="mb-1 flex justify-between text-xs font-medium uppercase tracking-wide text-muted">
        <span>Property · value</span>
        <span className="flex gap-4">
          <span className="w-16 text-right">Count</span>
          <span className="w-16 text-right">Visitors</span>
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="m-auto text-sm text-muted">This event has no properties</p>
      ) : (
        <ul className="space-y-1">
          {rows.map((r) => (
            <li key={r.property + r.value} className="flex items-center gap-4 text-sm">
              <div className="relative flex min-w-0 flex-1 items-center px-2 py-1">
                <span className="absolute inset-y-0 left-0 rounded bg-bar" style={{ width: `${(r.count / max) * 100}%` }} />
                <span className="relative truncate" title={r.value}>
                  <span className="text-muted">{r.property}:</span> {r.value}
                </span>
              </div>
              <span className="w-16 text-right tabular-nums text-muted">{r.count.toLocaleString()}</span>
              <span className="w-16 text-right font-medium tabular-nums">{r.visitors.toLocaleString()}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RevenueKpis({
  rev,
  prev,
  visitors,
  prevVisitors,
  currency,
}: {
  rev: RevenueSummary;
  prev: RevenueSummary;
  visitors: number;
  prevVisitors: number;
  currency: string;
}) {
  const aov = (r: RevenueSummary) => (r.orders ? r.purchaseTotal / r.orders : 0);
  const cr = (r: RevenueSummary, v: number) => (v ? Math.min(1, r.webBuyers / v) : 0);
  const cells: { label: string; cur: number; old: number; format: (n: number) => string; lowerIsBetter?: boolean; hint?: string }[] = [
    { label: "Revenue", cur: rev.revenue, old: prev.revenue, format: (n) => formatMoney(n, currency), hint: "Net of refunds" },
    { label: "Orders", cur: rev.orders, old: prev.orders, format: (n) => n.toLocaleString() },
    { label: "Avg order", cur: aov(rev), old: aov(prev), format: (n) => formatMoney(n, currency) },
    { label: "Conversion rate", cur: cr(rev, visitors), old: cr(prev, prevVisitors), format: (n) => `${(n * 100).toFixed(2)}%`, hint: "Tracked visitors who bought ÷ unique visitors" },
    { label: "Refunds", cur: rev.refunds, old: prev.refunds, format: (n) => formatMoney(n, currency), lowerIsBetter: true },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {cells.map((c) => {
        const change = c.old ? (c.cur - c.old) / Math.abs(c.old) : null;
        const good = change !== null && (c.lowerIsBetter ? change < 0 : change > 0);
        return (
          <div key={c.label} className="card p-4" title={c.hint}>
            <div className="text-xs font-medium uppercase tracking-wide text-muted">{c.label}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{c.format(c.cur)}</div>
            <div className={`text-xs ${change === null || change === 0 ? "text-muted" : good ? "text-up" : "text-down"}`}>
              {change === null ? "—" : `${change > 0 ? "↑" : change < 0 ? "↓" : ""} ${Math.abs(Math.round(change * 100))}%`}
              <span className="text-muted"> vs previous</span>
            </div>
          </div>
        );
      })}
      {rev.currencies.length > 1 && (
        <p className="col-span-full text-xs text-down">
          Sales were recorded in several currencies ({rev.currencies.join(", ")}); totals add them as-is without conversion.
        </p>
      )}
    </div>
  );
}

export const title = "Muninn";

export default async function SiteDashboard({ searchParams }: PluginPageProps) {
  const sp = searchParams;
  const { site, role } = await requireSite();

  const range = resolveRange(site.timezone, one(sp.period), one(sp.from), one(sp.to));
  const prev = previousRange(range);
  const [goals, imported] = await Promise.all([getGoals(site.id), importedRange(site.id)]);
  const filters: Filters = {};
  for (const key of Object.keys(FILTER_KEYS) as FilterKey[]) {
    const v = one(sp[`f_${key}`]);
    if (v) filters[key] = v;
  }
  const goalFilter = goals.find((g) => String(g.id) === one(sp.f_goal));
  if (goalFilter) filters.goal = goalFilter;

  const dims: Dimension[] = [
    "channel", "page", "entry", "exit", "source", "referrer", "utm_medium", "utm_campaign",
    "country", "region", "city", "browser", "os", "device", "event",
  ];
  const [summary, prevSummary, series, realtime, goalStats, ...lists] = await Promise.all([
    getSummary(site, range, filters),
    getSummary(site, prev, filters),
    getTimeseries(site, range, filters),
    getRealtime(site),
    getGoalStats(site, range, filters, goals),
    ...dims.map((d) => getBreakdown(site, range, filters, d)),
  ]);
  const b = Object.fromEntries(dims.map((d, i) => [d, lists[i]])) as Record<Dimension, (typeof lists)[number]>;

  const [engagement, eventDetails] = await Promise.all([
    getPageEngagement(site, range, filters),
    filters.event ? getEventDetails(site, range, filters, filters.event) : Promise.resolve(null),
  ]);

  // Revenue sections appear once a site has recorded any sale.
  const showRevenue = await hasRevenue(site.id);
  const model = one(sp.model) === "first" ? "first" : "last";
  const revenueDims: RevenueDimension[] = ["channel", "source", "campaign", "product"];
  const [rev, prevRev, ...revLists] = showRevenue
    ? await Promise.all([
        getRevenue(site, range, filters),
        getRevenue(site, prev, filters),
        ...revenueDims.map((d) => getRevenueBreakdown(site, range, filters, d, model)),
      ])
    : [];

  const removeFilter = (key: string) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) {
      const val = one(v);
      if (val && k !== `f_${key}`) next.set(k, val);
    }
    return `${BASE}/dashboard?${next}`;
  };

  return (
    <Shell site={site} canEdit={role === "admin"}>
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Realtime siteId={site.id} initial={realtime.visitors} />
        <RangePicker periods={PERIODS} period={range.period} from={range.from} to={range.to} />
      </div>

      {imported && imported.from <= range.to && imported.to >= range.from && (
        <p className="text-xs text-muted">
          {Object.keys(filters).length > 0
            ? "Filters apply to Muninn's own data only; imported Google Analytics data is left out while filtering."
            : `Includes imported Google Analytics data up to ${imported.to}. Goals, funnels, exit pages and events use Muninn data only.`}
        </p>
      )}

      {Object.keys(filters).length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Filtered by</span>
          {goalFilter && (
            <Link href={removeFilter("goal")} className="rounded-full bg-accent-soft px-3 py-1 text-accent hover:underline">
              Goal: <b>{goalFilter.name}</b> ✕
            </Link>
          )}
          {(Object.entries(filters).filter(([k]) => k !== "goal") as [FilterKey, string][]).map(([k, v]) => (
            <Link key={k} href={removeFilter(k)} className="rounded-full bg-accent-soft px-3 py-1 text-accent hover:underline">
              {FILTER_KEYS[k]}: <b>{k === "channel" ? (CHANNEL_LABELS[v as Channel] ?? v) : v}</b> ✕
            </Link>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {METRICS.map((m) => {
          const cur = summary[m.key];
          const old = prevSummary[m.key];
          const change = old ? (cur - old) / old : null;
          const good = change !== null && (m.lowerIsBetter ? change < 0 : change > 0);
          return (
            <div key={m.key} className="card p-4">
              <div className="text-xs font-medium uppercase tracking-wide text-muted">{m.label}</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{m.format(cur)}</div>
              <div className={`text-xs ${change === null || change === 0 ? "text-muted" : good ? "text-up" : "text-down"}`}>
                {change === null ? "—" : `${change > 0 ? "↑" : change < 0 ? "↓" : ""} ${Math.abs(Math.round(change * 100))}%`}
                <span className="text-muted"> vs previous</span>
              </div>
            </div>
          );
        })}
      </div>

      {showRevenue && rev && prevRev && <RevenueKpis rev={rev} prev={prevRev} visitors={summary.visitors} prevVisitors={prevSummary.visitors} currency={site.currency} />}

      <TrendChart points={series} granularity={range.granularity} currency={showRevenue ? site.currency : undefined} />

      <div className="grid gap-4 lg:grid-cols-2">
        <BreakdownCard
          title="Traffic sources"
          tabs={[
            { id: "channel", label: "Channels", column: "Channel", filterKey: "channel", rows: b.channel, format: "channel" },
            { id: "source", label: "Sources", column: "Source", filterKey: "source", rows: b.source },
            { id: "referrer", label: "Referrers", column: "Referrer URL", rows: b.referrer, format: "path" },
            { id: "utm_medium", label: "Medium", column: "UTM medium", filterKey: "utm_medium", rows: b.utm_medium },
            { id: "utm_campaign", label: "Campaign", column: "UTM campaign", filterKey: "utm_campaign", rows: b.utm_campaign },
          ]}
        />
        {showRevenue && (
          <RevenueCard
            currency={site.currency}
            model={model}
            tabs={[
              { id: "channel", label: "Channels", column: "Channel", rows: revLists[0] ?? [] },
              { id: "source", label: "Sources", column: "Source", rows: revLists[1] ?? [] },
              { id: "campaign", label: "Campaigns", column: "Campaign", rows: revLists[2] ?? [] },
              { id: "product", label: "Products", column: "Product", rows: revLists[3] ?? [] },
            ]}
          />
        )}
        <BreakdownCard
          title="Pages"
          tabs={[
            { id: "page", label: "Top pages", column: "Page", filterKey: "page", countLabel: "Views", rows: b.page, format: "path" },
            { id: "entry", label: "Entry pages", column: "Entry page", filterKey: "entry", countLabel: "Visits", rows: b.entry, format: "path" },
            { id: "exit", label: "Exit pages", column: "Exit page", countLabel: "Visits", rows: b.exit, format: "path" },
          ]}
        />
        <BreakdownCard
          title="Locations"
          tabs={[
            { id: "country", label: "Countries", column: "Country", filterKey: "country", rows: b.country, format: "country" },
            { id: "region", label: "Regions", column: "Region", filterKey: "region", rows: b.region },
            { id: "city", label: "Cities", column: "City", filterKey: "city", rows: b.city },
          ]}
        />
        <BreakdownCard
          title="Devices"
          tabs={[
            { id: "device", label: "Device", column: "Device", filterKey: "device", rows: b.device },
            { id: "browser", label: "Browser", column: "Browser", filterKey: "browser", rows: b.browser },
            { id: "os", label: "OS", column: "Operating system", filterKey: "os", rows: b.os },
          ]}
        />
        <GoalsCard
          goals={goals.map((g, i) => ({ id: g.id, name: g.name, ...goalStats[i] }))}
          query={sp}
          activeGoal={goalFilter?.id}
          currency={showRevenue ? site.currency : undefined}
        />
        <BreakdownCard
          title="Events"
          tabs={[{ id: "event", label: "Events", column: "Event", filterKey: "event", countLabel: "Events", rows: b.event }]}
        />
        {eventDetails && filters.event && <EventDetailsCard name={filters.event} rows={eventDetails} />}
        <EngagementCard rows={engagement} />
      </div>
    </div>
    </Shell>
  );
}
