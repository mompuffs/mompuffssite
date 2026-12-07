import type { PluginPageProps } from "@/muninn/types";
import { Shell } from "@/muninn/components/Shell";
import { BASE } from "@/muninn/lib/db";
import Link from "next/link";
import { GoalValueForm } from "@/muninn/components/GoalForms";
import { RangePicker } from "@/muninn/components/RangePicker";
import { TrendChart } from "@/muninn/components/TrendChart";
import { CHANNEL_LABELS, type Channel } from "@/muninn/lib/attribution";
import { requireSite } from "@/muninn/lib/auth";
import { getGoals } from "@/muninn/lib/goals";
import { formatMoney } from "@/muninn/lib/money";
import {
  PERIODS,
  getConversionSeries,
  getConversionTypes,
  getConversionsByDimension,
  getConvertingVisitors,
  getGoalStats,
  getRecentConversions,
  getRevenue,
  resolveRange,
  type ConversionDimension,
} from "@/muninn/lib/stats";
import { setGoalValue } from "./goal-actions";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const channelName = (c: string) => (c === "unattributed" ? "Unattributed" : (CHANNEL_LABELS[c as Channel] ?? c));
const TYPE_LABELS: Record<string, string> = { purchase: "Sale", refund: "Refund", chargeback: "Chargeback", lead: "Lead" };
const typeName = (t: string) => TYPE_LABELS[t] ?? t.charAt(0).toUpperCase() + t.slice(1);
const pct = (n: number) => `${(n * 100).toFixed(n > 0 && n < 0.001 ? 2 : 1)}%`;

export const title = "Conversions · Muninn";

export default async function ConversionsPage({ searchParams }: PluginPageProps) {
  const { site, role } = await requireSite();
  const sp = searchParams;
  const canEdit = role !== "viewer";
  const range = resolveRange(site.timezone, one(sp.period), one(sp.from), one(sp.to));
  const by = (["channel", "source", "campaign"] as const).includes(one(sp.by) as ConversionDimension) ? (one(sp.by) as ConversionDimension) : "channel";
  const model = one(sp.model) === "first" ? "first" : "last";

  const goals = await getGoals(site.id);
  const [goalStats, types, reach, series, rows, recent, revenue] = await Promise.all([
    getGoalStats(site, range, {}, goals),
    getConversionTypes(site, range),
    getConvertingVisitors(site, range, goals),
    getConversionSeries(site, range, goals),
    getConversionsByDimension(site, range, goals, by, model),
    getRecentConversions(site, range),
    getRevenue(site, range, {}),
  ]);

  const money = (c: number) => formatMoney(c, site.currency);
  const goalCompletions = goalStats.reduce((s, g) => s + g.conversions, 0);
  const goalValue = goals.reduce((s, g, i) => s + Number(g.value_cents ?? 0) * goalStats[i].conversions, 0);
  const otherConversions = types.filter((t) => !["purchase", "refund", "chargeback"].includes(t.type)).reduce((s, t) => s + t.count, 0);
  const conversions = goalCompletions + revenue.orders + otherConversions;
  const aov = revenue.orders ? Math.round(revenue.purchaseTotal / revenue.orders) : 0;
  const href = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) {
      const val = one(v);
      if (val) next.set(k, val);
    }
    for (const [k, v] of Object.entries(changes)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    return `${BASE}/conversions?${next}`;
  };

  const kpis: { label: string; value: string; hint: string; tone?: "down" }[] = [
    { label: "Conversions", value: conversions.toLocaleString(), hint: "Goal completions + sales + leads and other recorded conversions" },
    { label: "Conversion rate", value: reach.visitors ? pct(reach.converters / reach.visitors) : "—", hint: "Visitors who completed a goal or bought ÷ all visitors" },
    { label: "Sales", value: revenue.orders.toLocaleString(), hint: "Purchases" },
    { label: "Revenue", value: money(revenue.revenue), hint: "Sales net of refunds" },
    { label: "Avg order", value: revenue.orders ? money(aov) : "—", hint: "Purchase total ÷ purchases" },
    { label: "Refunds", value: money(revenue.refunds), hint: "Refunded and charged back", tone: revenue.refunds ? "down" : undefined },
    { label: "Total value", value: money(revenue.revenue + goalValue), hint: "Revenue + the value you gave your goals" },
  ];
  const nothing = goals.length === 0 && types.length === 0;

  return (
    <Shell site={site} canEdit={role === "admin"}>
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">Conversions</h2>
          <p className="text-sm text-muted">Every goal completion and sale, what each was worth, and where it came from.</p>
        </div>
        <RangePicker periods={PERIODS} period={range.period} from={range.from} to={range.to} />
      </div>

      {nothing && (
        <div className="card space-y-2 p-6 text-sm">
          <p className="font-medium">Nothing to count yet.</p>
          <p className="text-muted">
            Add a <Link href={`${BASE}/goals`} className="text-accent hover:underline">goal</Link> (a thank-you page, a
            signup event) and give it a value, and{" "}
            <Link href={`${BASE}/settings`} className="text-accent hover:underline">record sales</Link> from your
            checkout so each one arrives with its amount.
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {kpis.map((k) => (
          <div key={k.label} className="card p-4" title={k.hint}>
            <div className="text-xs font-medium uppercase tracking-wide text-muted">{k.label}</div>
            <div className={`mt-1 text-xl font-semibold tabular-nums ${k.tone === "down" ? "text-down" : ""}`}>{k.value}</div>
          </div>
        ))}
      </div>

      <TrendChart
        points={series}
        granularity={range.granularity}
        currency={site.currency}
        series={[
          { key: "conversions", label: "Conversions" },
          { key: "value", label: "Value", money: true },
          { key: "sales", label: "Sales" },
          { key: "revenue", label: "Revenue", money: true },
        ]}
      />

      <section className="card overflow-x-auto">
        <div className="border-b border-border px-4 py-3">
          <h3 className="font-semibold">Conversion actions</h3>
          <p className="text-xs text-muted">
            Goals are counted from visits on the site; sales and other conversions arrive with their own amounts.
            {canEdit && goals.length > 0 && " Type a value per completion to put goals in money."}
          </p>
        </div>
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-4 py-2">Action</th>
              <th className="px-4 py-2 text-right">Count</th>
              <th className="px-4 py-2 text-right">People</th>
              <th className="px-4 py-2 text-right" title="Visitors who did it ÷ all visitors">Rate</th>
              <th className="px-4 py-2 text-right">Value each</th>
              <th className="px-4 py-2 text-right">Total value</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {goals.map((g, i) => {
              const st = goalStats[i];
              const each = g.value_cents == null ? null : Number(g.value_cents);
              return (
                <tr key={`g${g.id}`}>
                  <td className="px-4 py-2">
                    <Link href={`${BASE}/dashboard?f_goal=${g.id}`} className="hover:underline">{g.name}</Link>
                    <span className="ml-2 rounded-full border border-border px-1.5 text-xs text-muted">Goal</span>
                    {st.revenue !== 0 && <div className="text-xs text-muted">People who did this also bought {money(st.revenue)}</div>}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{st.conversions.toLocaleString()}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-muted">{st.visitors.toLocaleString()}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{pct(st.rate)}</td>
                  <td className="px-4 py-2 text-right">
                    {canEdit ? (
                      <GoalValueForm siteId={site.id} goalId={g.id} value={each == null ? "" : (each / 100).toFixed(2)} action={setGoalValue} />
                    ) : each == null ? (
                      <span className="text-muted">—</span>
                    ) : (
                      money(each)
                    )}
                  </td>
                  <td className="px-4 py-2 text-right font-medium tabular-nums">
                    {each == null ? <span className="text-muted">—</span> : money(each * st.conversions)}
                  </td>
                </tr>
              );
            })}
            {types.map((t) => (
              <tr key={`t${t.type}`}>
                <td className="px-4 py-2">
                  {typeName(t.type)}
                  <span className="ml-2 rounded-full border border-border px-1.5 text-xs text-muted">Recorded</span>
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{t.count.toLocaleString()}</td>
                <td className="px-4 py-2 text-right tabular-nums text-muted">{t.people.toLocaleString()}</td>
                <td className="px-4 py-2 text-right text-muted">—</td>
                <td className="px-4 py-2 text-right tabular-nums text-muted">{t.count && t.value ? money(Math.round(t.value / t.count)) : "—"}</td>
                <td className={`px-4 py-2 text-right font-medium tabular-nums ${t.value < 0 ? "text-down" : ""}`}>{money(t.value)}</td>
              </tr>
            ))}
            {goals.length === 0 && types.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted">No goals or recorded conversions yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <section className="card overflow-x-auto">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="flex gap-1">
            {(["channel", "source", "campaign"] as const).map((l) => (
              <Link
                key={l}
                href={href({ by: l === "channel" ? null : l })}
                className={`rounded-md px-3 py-1 text-sm capitalize ${by === l ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-ink"}`}
              >
                By {l}
              </Link>
            ))}
          </div>
          <div className="flex items-center gap-2 text-xs text-muted" title="Goals are always credited to the visit they happened in">
            Sales credited by:
            {(["last", "first"] as const).map((m) => (
              <Link
                key={m}
                href={href({ model: m === "last" ? null : m })}
                className={`rounded-full px-2 py-0.5 ${model === m ? "bg-accent-soft text-accent" : "hover:text-ink"}`}
              >
                {m === "last" ? "Last touch" : "First touch"}
              </Link>
            ))}
          </div>
        </div>
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-4 py-2 capitalize">{by}</th>
              <th className="px-4 py-2 text-right">Goal completions</th>
              <th className="px-4 py-2 text-right">Goal value</th>
              <th className="px-4 py-2 text-right">Sales</th>
              <th className="px-4 py-2 text-right">Revenue</th>
              <th className="px-4 py-2 text-right">Total value</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted">No conversions in this period.</td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.value}>
                <td className="px-4 py-2">{by === "channel" ? channelName(r.value) : r.value}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.goals.toLocaleString()}</td>
                <td className="px-4 py-2 text-right tabular-nums text-muted">{r.goalValue ? money(r.goalValue) : "—"}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.sales.toLocaleString()}</td>
                <td className="px-4 py-2 text-right tabular-nums">{money(r.revenue)}</td>
                <td className="px-4 py-2 text-right font-medium tabular-nums">{money(r.revenue + r.goalValue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card overflow-x-auto">
        <h3 className="border-b border-border px-4 py-3 font-semibold">
          Latest sales and recorded conversions {recent.length === 50 && <span className="text-xs font-normal text-muted">(newest 50)</span>}
        </h3>
        {recent.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted">None in this period.</p>
        ) : (
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2">When</th>
                <th className="px-4 py-2">What</th>
                <th className="px-4 py-2 text-right">Amount</th>
                <th className="px-4 py-2">From</th>
                <th className="px-4 py-2">Products</th>
                <th className="px-4 py-2">Person</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {recent.map((c) => (
                <tr key={c.id}>
                  <td className="whitespace-nowrap px-4 py-1.5 text-muted">
                    {new Date(c.occurred_at).toLocaleString("en-US", { timeZone: site.timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  </td>
                  <td className="px-4 py-1.5">
                    {typeName(c.type)}
                    {c.order_id && <span className="ml-1 font-mono text-xs text-muted">#{c.order_id}</span>}
                    <span className="ml-1 text-xs text-muted">· {c.origin === "server" ? "server" : "website"}</span>
                  </td>
                  <td className={`px-4 py-1.5 text-right tabular-nums ${c.amount_cents < 0 ? "text-down" : ""}`}>
                    {formatMoney(c.amount_cents, c.currency)}
                  </td>
                  <td className="px-4 py-1.5">
                    {channelName(c.channel)}
                    {c.source && <span className="text-muted"> · {c.source}</span>}
                    {c.campaign && <div className="text-xs text-muted">{c.campaign}</div>}
                  </td>
                  <td className="max-w-48 truncate px-4 py-1.5 text-xs text-muted" title={c.products?.join(", ")}>
                    {c.products?.join(", ") || "—"}
                  </td>
                  <td className="px-4 py-1.5">
                    {c.person ? (
                      <Link href={`${BASE}/people/${c.person}`} className="text-xs text-accent hover:underline">View</Link>
                    ) : (
                      <span className="text-xs text-muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
    </Shell>
  );
}
