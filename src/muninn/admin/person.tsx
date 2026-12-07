import type { PluginPageProps } from "@/muninn/types";
import { Shell } from "@/muninn/components/Shell";
import { BASE } from "@/muninn/lib/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CHANNEL_LABELS, type Channel, type Touch } from "@/muninn/lib/attribution";
import { requireSite } from "@/muninn/lib/auth";
import { formatMoney } from "@/muninn/lib/money";
import { getPerson } from "@/muninn/lib/people";

const channelName = (c: string | null | undefined) => (c ? (CHANNEL_LABELS[c as Channel] ?? (c === "unattributed" ? "Unattributed" : c)) : "Direct");
const dt = (d: string) =>
  new Date(d).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

function TouchCard({ title, t }: { title: string; t: Touch | null }) {
  return (
    <div className="card p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-muted">{title}</div>
      {t ? (
        <div className="mt-1 space-y-0.5 text-sm">
          <div className="text-lg font-semibold">{channelName(t.channel)}</div>
          <div className="text-muted">
            {t.source}
            {t.medium && t.medium !== "none" ? ` / ${t.medium}` : ""}
            {t.campaign ? ` · ${t.campaign}` : ""}
          </div>
          <div className="text-xs text-muted">
            {dt(t.at)} · landed on <span className="font-mono">{t.landing}</span>
            {Object.keys(t.clickIds ?? {}).length ? ` · ${Object.keys(t.clickIds).join(", ")}` : ""}
          </div>
        </div>
      ) : (
        <div className="mt-1 text-sm text-muted">Unknown</div>
      )}
    </div>
  );
}

export const title = "Person · Muninn";

export default async function PersonPage({ path }: PluginPageProps) {
  const key = path[0] ?? "";
  const { site, role } = await requireSite();
  const p = await getPerson(site.id, key);
  if (!p) notFound();

  return (
    <Shell site={site} canEdit={role === "admin"}>
    <div className="space-y-6">
      <div>
        <Link href={`${BASE}/people`} className="text-sm text-accent hover:underline">← People</Link>
        <h2 className="mt-1 flex items-center gap-2 text-xl font-semibold">
          <span className="font-mono">{p.handle}</span>
          {p.identified ? (
            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent">identified</span>
          ) : (
            <span className="rounded-full bg-canvas px-2 py-0.5 text-xs text-muted">anonymous</span>
          )}
        </h2>
        <p className="text-sm text-muted">
          {p.devices} device{p.devices === 1 ? "" : "s"} · {p.visits} visit{p.visits === 1 ? "" : "s"} · {p.orders} order
          {p.orders === 1 ? "" : "s"} · <b className="text-ink">{formatMoney(p.revenue, site.currency)}</b> total
          {p.first_seen ? ` · first seen ${dt(p.first_seen)}` : ""}
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <TouchCard title="First touch" t={p.first_touch} />
        <TouchCard title="Last touch" t={p.last_touch} />
      </div>

      {p.conversions.length > 0 && (
        <section className="card overflow-x-auto">
          <h3 className="border-b border-border px-4 py-3 font-semibold">Orders & conversions</h3>
          <table className="w-full min-w-[600px] text-left text-sm">
            <tbody className="divide-y divide-border">
              {p.conversions.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2 text-muted">{dt(c.occurred_at)}</td>
                  <td className="px-4 py-2 capitalize">{c.type}</td>
                  <td className="px-4 py-2 font-mono text-xs text-muted">{c.order_id ?? ""}</td>
                  <td className="px-4 py-2 text-muted">{(c.products ?? []).join(", ")}</td>
                  <td className="px-4 py-2 text-muted">{channelName(c.channel)}</td>
                  <td className="px-4 py-2 text-xs text-muted">{c.origin === "server" ? "server" : "website"}</td>
                  <td className={`px-4 py-2 text-right font-medium tabular-nums ${c.amount_cents < 0 ? "text-down" : ""}`}>
                    {formatMoney(c.amount_cents, c.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="card overflow-x-auto">
        <h3 className="border-b border-border px-4 py-3 font-semibold">Visits ({p.sessions.length})</h3>
        {p.sessions.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted">No tracked visits. This person is only known from server-reported sales.</p>
        ) : (
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2">When</th>
                <th className="px-4 py-2">Came from</th>
                <th className="px-4 py-2">Landed on</th>
                <th className="px-4 py-2 text-right">Pages</th>
                <th className="px-4 py-2">Did</th>
                <th className="px-4 py-2 text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {p.sessions.map((s) => (
                <tr key={s.session_id}>
                  <td className="px-4 py-2 text-muted">{dt(s.started)}</td>
                  <td className="px-4 py-2">
                    {channelName(s.channel)}
                    {s.source ? <span className="text-xs text-muted"> · {s.source}</span> : null}
                    {s.campaign ? <span className="text-xs text-muted"> · {s.campaign}</span> : null}
                  </td>
                  <td className="px-4 py-2 font-mono text-xs">{s.entry ?? "—"}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{s.pages}</td>
                  <td className="px-4 py-2 text-xs text-muted">{s.events.join(", ")}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-muted">
                    {s.duration_s >= 60 ? `${Math.floor(s.duration_s / 60)}m ${s.duration_s % 60}s` : `${s.duration_s}s`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card p-4 text-sm">
        <h3 className="mb-2 font-semibold">Devices</h3>
        <ul className="space-y-1 text-muted">
          {p.deviceList.map((d) => (
            <li key={d.visitor_id}>
              {[d.device, d.browser, d.os].filter(Boolean).join(" · ") || "Unknown device"} · first seen {dt(d.first_seen)} · last seen{" "}
              {dt(d.last_seen)}
            </li>
          ))}
        </ul>
      </section>
    </div>
    </Shell>
  );
}
