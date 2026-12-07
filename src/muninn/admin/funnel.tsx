import type { PluginPageProps } from "@/muninn/types";
import { Shell } from "@/muninn/components/Shell";
import { BASE } from "@/muninn/lib/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RangePicker } from "@/muninn/components/RangePicker";
import { requireSite } from "@/muninn/lib/auth";
import { describeStep, getFunnel } from "@/muninn/lib/goals";
import { PERIODS, getFunnel as runFunnel, resolveRange } from "@/muninn/lib/stats";

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export const title = "Funnel · Muninn";

export default async function FunnelPage({ path, searchParams }: PluginPageProps) {
  const fid = path[0] ?? "";
  const sp = searchParams;
  const { site, role } = await requireSite();
  if (!/^\d+$/.test(fid)) notFound();
  const funnel = await getFunnel(site.id, Number(fid));
  if (!funnel) notFound();

  const range = resolveRange(site.timezone, one(sp.period), one(sp.from), one(sp.to));
  const stats = await runFunnel(site, range, {}, funnel.steps);
  const first = stats[0].visits;
  const last = stats[stats.length - 1].visits;

  return (
    <Shell site={site} canEdit={role === "admin"}>
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link href={`${BASE}/goals`} className="text-sm text-accent hover:underline">← Goals & funnels</Link>
          <h2 className="text-xl font-semibold">{funnel.name}</h2>
        </div>
        <RangePicker periods={PERIODS} period={range.period} from={range.from} to={range.to} />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <div className="card p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-muted">Entered funnel</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{first.toLocaleString()}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-muted">Completed</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{last.toLocaleString()}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-muted">Conversion rate</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{first ? ((last / first) * 100).toFixed(1) : "0.0"}%</div>
        </div>
      </div>

      <ol className="card space-y-5 p-6">
        {funnel.steps.map((step, i) => {
          const n = stats[i].visits;
          const prev = i ? stats[i - 1].visits : n;
          const dropped = prev - n;
          const pctOfFirst = first ? n / first : 0;
          return (
            <li key={i} className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex items-baseline gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
                    {i + 1}
                  </span>
                  <span className="font-medium">{step.label || describeStep(step)}</span>
                </div>
                <div className="text-sm tabular-nums">
                  <b>{n.toLocaleString()}</b> visits
                  <span className="text-muted"> · {(pctOfFirst * 100).toFixed(1)}%</span>
                </div>
              </div>
              <div className="h-8 w-full overflow-hidden rounded-lg bg-canvas">
                <div className="h-full rounded-lg bg-accent" style={{ width: `${Math.max(pctOfFirst * 100, n ? 1 : 0)}%` }} />
              </div>
              {i > 0 && (
                <div className="text-xs text-muted">
                  {dropped > 0 ? (
                    <span className="text-down">
                      ↓ {dropped.toLocaleString()} dropped off ({prev ? ((dropped / prev) * 100).toFixed(1) : "0"}% of step {i})
                    </span>
                  ) : (
                    "No drop-off from the previous step"
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
    </Shell>
  );
}
