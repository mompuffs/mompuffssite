import type { PluginPageProps } from "@/muninn/types";
import { Shell } from "@/muninn/components/Shell";
import { BASE } from "@/muninn/lib/db";
import Link from "next/link";
import { FlowChart } from "@/muninn/components/FlowChart";
import { RangePicker } from "@/muninn/components/RangePicker";
import { requireSite } from "@/muninn/lib/auth";
import { PERIODS, getVisitorFlow, resolveRange } from "@/muninn/lib/stats";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export const title = "Visitor flow · Muninn";

export default async function FlowPage({ searchParams }: PluginPageProps) {
  const { site, role } = await requireSite();
  const sp = searchParams;
  const range = resolveRange(site.timezone, one(sp.period), one(sp.from), one(sp.to));
  const start = one(sp.start) === "channel" ? "channel" : "page";
  const steps = Math.min(6, Math.max(3, Number(one(sp.steps)) || 4));
  const flow = await getVisitorFlow(site, range, { start, steps });

  const firstStep = start === "channel" ? 0 : 1;
  const landing = flow.nodes.filter((n) => n.step === 1);
  const landed = landing.reduce((s, n) => s + n.count, 0);
  const wentOn = landing.reduce((s, n) => s + n.count - n.dropoff, 0);
  const wentPct = landed ? Math.round((wentOn / landed) * 100) : 0;
  const deepest = flow.nodes.filter((n) => n.step === steps).reduce((s, n) => s + n.count, 0);

  // Date range only: the dashboard link from a page box keeps the same period.
  const rangeQuery = new URLSearchParams();
  for (const k of ["period", "from", "to"]) {
    const v = one(sp[k]);
    if (v) rangeQuery.set(k, v);
  }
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
    return `${BASE}/flow?${next}`;
  };
  const pill = (active: boolean) =>
    `rounded-md px-3 py-1 text-sm ${active ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-ink"}`;

  return (
    <Shell site={site} canEdit={role === "admin"}>
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">Visitor flow</h2>
          <p className="text-sm text-muted">How visits move through the site, page by page, and where they leave.</p>
        </div>
        <RangePicker periods={PERIODS} period={range.period} from={range.from} to={range.to} />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { label: "Visits", value: landed.toLocaleString() },
          { label: "Went past the landing page", value: landed ? `${wentPct}%` : "—" },
          { label: "Left after one page", value: landed ? `${100 - wentPct}%` : "—" },
          { label: `Reached page ${steps}`, value: landed ? `${Math.round((deepest / landed) * 100)}%` : "—" },
        ].map((k) => (
          <div key={k.label} className="card p-4">
            <div className="text-xs font-medium uppercase tracking-wide text-muted">{k.label}</div>
            <div className="mt-1 text-xl font-semibold tabular-nums">{k.value}</div>
          </div>
        ))}
      </div>

      <section className="card space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            <span className="mr-1 text-xs text-muted">Start from</span>
            <Link href={href({ start: null })} className={pill(start === "page")}>Landing page</Link>
            <Link href={href({ start: "channel" })} className={pill(start === "channel")}>Channel</Link>
          </div>
          <div className="flex items-center gap-1">
            <span className="mr-1 text-xs text-muted">Pages deep</span>
            {[3, 4, 5, 6].map((n) => (
              <Link key={n} href={href({ steps: n === 4 ? null : String(n) })} className={pill(steps === n)}>
                {n}
              </Link>
            ))}
          </div>
        </div>
        {flow.nodes.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted">No visits in this period.</p>
        ) : (
          <FlowChart nodes={flow.nodes} links={flow.links} firstStep={firstStep} query={rangeQuery.toString()} />
        )}
        <p className="text-xs text-muted">
          Box size is the number of visits. The red edge on a box is the share that left there. Each column keeps its top pages; the rest
          are grouped as &quot;(other pages)&quot;. Reloading the same page isn&apos;t counted as a step. Hover a box to follow its
          visits, or click a page to open the dashboard for it. Imported Google Analytics data isn&apos;t included.
        </p>
      </section>
    </div>
    </Shell>
  );
}
