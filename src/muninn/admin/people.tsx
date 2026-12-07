import type { PluginPageProps } from "@/muninn/types";
import { Shell } from "@/muninn/components/Shell";
import { BASE } from "@/muninn/lib/db";
import Link from "next/link";
import { FindPerson } from "@/muninn/components/FindPerson";
import { CHANNEL_LABELS, type Channel, type Touch } from "@/muninn/lib/attribution";
import { requireSite } from "@/muninn/lib/auth";
import { formatMoney } from "@/muninn/lib/money";
import { listPeople, type PeopleFilter } from "@/muninn/lib/people";
import { findPerson } from "./people-actions";

const channel = (t: Touch | null) => (t ? (CHANNEL_LABELS[t.channel as Channel] ?? t.channel) : "Direct");
const when = (d: string | null) =>
  d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—";

export const title = "People · Muninn";

export default async function PeoplePage({ searchParams }: PluginPageProps) {
  const { site, role } = await requireSite();
  const f = searchParams.show;
  const filter: PeopleFilter = f === "identified" || f === "buyers" ? f : "all";
  const { people, totals } = await listPeople(site.id, filter);

  return (
    <Shell site={site} canEdit={role === "admin"}>
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["People", totals.people.toLocaleString()],
          ["Identified", totals.identified.toLocaleString()],
          ["Buyers", totals.buyers.toLocaleString()],
          ["Total revenue", formatMoney(totals.revenue, site.currency)],
        ].map(([k, v]) => (
          <div key={k} className="card p-4">
            <div className="text-xs font-medium uppercase tracking-wide text-muted">{k}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{v}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1">
          {(["all", "identified", "buyers"] as const).map((k) => (
            <Link
              key={k}
              href={k === "all" ? `${BASE}/people` : `${BASE}/people?show=${k}`}
              className={`rounded-md px-3 py-1 text-sm capitalize ${filter === k ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-ink"}`}
            >
              {k === "all" ? "Everyone" : k}
            </Link>
          ))}
        </div>
        <FindPerson siteId={site.id} action={findPerson} />
      </div>

      <p className="text-xs text-muted">
        A person is all the devices linked by <code>muninn(&apos;identify&apos;, email)</code> or a sale carrying their
        email. Emails are stored only as a one-way hash, so a person&apos;s label is the start of that hash. All-time data, top 200.
      </p>

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="border-b border-border text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-4 py-2">Person</th>
              <th className="px-4 py-2">Journey (first → last touch)</th>
              <th className="px-4 py-2 text-right">Devices</th>
              <th className="px-4 py-2 text-right">Visits</th>
              <th className="px-4 py-2 text-right">Orders</th>
              <th className="px-4 py-2 text-right">Revenue</th>
              <th className="px-4 py-2 text-right">Last seen</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {people.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted">No people yet.</td>
              </tr>
            )}
            {people.map((p) => (
              <tr key={p.key} className="hover:bg-accent-soft/40">
                <td className="px-4 py-2">
                  <Link href={`${BASE}/people/${p.key}`} className="font-mono hover:underline">{p.handle}</Link>
                  {p.identified && <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent">identified</span>}
                </td>
                <td className="px-4 py-2 text-muted">
                  {p.first_touch ? (
                    <>
                      {channel(p.first_touch)} <span className="text-ink">→</span> {channel(p.last_touch ?? p.first_touch)}
                      {p.last_touch?.campaign ? <span className="text-xs"> · {p.last_touch.campaign}</span> : null}
                    </>
                  ) : (
                    <span className="text-xs">not tracked on the site (server-reported sale only)</span>
                  )}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{p.devices}</td>
                <td className="px-4 py-2 text-right tabular-nums">{p.visits}</td>
                <td className="px-4 py-2 text-right tabular-nums">{p.orders}</td>
                <td className={`px-4 py-2 text-right font-medium tabular-nums ${p.revenue ? "" : "text-muted"}`}>
                  {p.revenue ? formatMoney(p.revenue, site.currency) : "—"}
                </td>
                <td className="px-4 py-2 text-right text-muted">{when(p.last_seen)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
    </Shell>
  );
}
