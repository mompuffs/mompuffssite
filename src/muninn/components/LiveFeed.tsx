"use client";

import { useEffect, useState } from "react";
import { CHANNEL_LABELS, type Channel } from "@/muninn/lib/attribution";
import { formatMoney } from "@/muninn/lib/money";

type Hit = { id: string; ts: string; name: string; path: string; channel: string | null; country: string | null; city: string | null; device: string | null; browser: string | null; visitor: string };
type Money = { id: string; occurred_at: string; type: string; amount_cents: string; currency: string; channel: string; origin: string; mode: string; order_id: string | null };
type Feed = { events: Hit[]; money: Money[]; mix: { channel: string; visits: string }[]; active: number };

const channelName = (c: string | null) => (c ? (CHANNEL_LABELS[c as Channel] ?? (c === "unattributed" ? "Unattributed" : c)) : "");
const time = (d: string) => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });

export function LiveFeed({ siteId }: { siteId: string }) {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (paused) return;
    let stop = false;
    const tick = async () => {
      try {
        const res = await fetch(`/api/muninn/live`, { cache: "no-store" });
        if (!res.ok) throw new Error();
        const data = (await res.json()) as Feed;
        if (!stop) {
          setFeed(data);
          setError(false);
        }
      } catch {
        if (!stop) setError(true);
      }
    };
    tick();
    const id = setInterval(tick, 5000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [siteId, paused]);

  const totalMix = Math.max(1, ...(feed?.mix ?? []).map((m) => Number(m.visits)));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm">
          <span className={`inline-block h-2.5 w-2.5 rounded-full ${paused ? "bg-muted" : "animate-pulse bg-up"}`} />
          <b className="tabular-nums">{feed?.active ?? "…"}</b> visitors in the last 5 minutes
          {error && <span className="text-down"> · connection problem, retrying</span>}
        </div>
        <button className="btn" onClick={() => setPaused(!paused)}>{paused ? "Resume" : "Pause"}</button>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="card p-4">
          <h3 className="mb-3 font-semibold">Channel mix · last 30 min</h3>
          {!feed?.mix.length ? (
            <p className="text-sm text-muted">No new visits.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {feed.mix.map((m) => (
                <li key={m.channel} className="relative flex justify-between px-2 py-1">
                  <span className="absolute inset-y-0 left-0 rounded bg-bar" style={{ width: `${(Number(m.visits) / totalMix) * 100}%` }} />
                  <span className="relative">{channelName(m.channel)}</span>
                  <span className="relative tabular-nums">{m.visits}</span>
                </li>
              ))}
            </ul>
          )}
          <h3 className="mb-3 mt-6 font-semibold">Latest money events</h3>
          {!feed?.money.length ? (
            <p className="text-sm text-muted">None yet.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {feed.money.map((m) => (
                <li key={m.id} className="flex justify-between gap-2">
                  <span className="truncate text-muted">
                    {time(m.occurred_at)} · <span className="capitalize text-ink">{m.type}</span>
                    {m.mode === "test" && <span className="ml-1 rounded bg-canvas px-1 text-xs">test</span>}
                  </span>
                  <span className={`tabular-nums ${Number(m.amount_cents) < 0 ? "text-down" : ""}`}>
                    {formatMoney(Number(m.amount_cents), m.currency)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card overflow-x-auto lg:col-span-2">
          <h3 className="border-b border-border px-4 py-3 font-semibold">Latest hits</h3>
          <table className="w-full min-w-[560px] text-left text-sm">
            <tbody className="divide-y divide-border">
              {!feed?.events.length && (
                <tr>
                  <td className="px-4 py-6 text-muted">{feed ? "No hits yet." : "Loading…"}</td>
                </tr>
              )}
              {feed?.events.map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap px-4 py-1.5 text-muted tabular-nums">{time(e.ts)}</td>
                  <td className="px-4 py-1.5">{e.name === "pageview" ? "Pageview" : <b>{e.name}</b>}</td>
                  <td className="max-w-[16rem] truncate px-4 py-1.5 font-mono text-xs" title={e.path}>{e.path}</td>
                  <td className="px-4 py-1.5 text-muted">{channelName(e.channel)}</td>
                  <td className="px-4 py-1.5 text-muted">{[e.city, e.country].filter(Boolean).join(", ")}</td>
                  <td className="px-4 py-1.5 text-muted">{[e.device, e.browser].filter(Boolean).join(" · ")}</td>
                  <td className="px-4 py-1.5 font-mono text-xs text-muted">{e.visitor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
