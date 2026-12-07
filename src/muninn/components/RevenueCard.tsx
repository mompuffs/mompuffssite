"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import { CHANNEL_LABELS, type Channel } from "@/muninn/lib/attribution";
import { formatMoney } from "@/muninn/lib/money";

type Row = { value: string; revenue: number; orders: number };
type Tab = { id: string; label: string; column: string; rows: Row[] };

const channelLabel = (v: string) => (v === "unattributed" ? "Unattributed" : (CHANNEL_LABELS[v as Channel] ?? v));

export function RevenueCard({ tabs, currency, model }: { tabs: Tab[]; currency: string; model: "last" | "first" }) {
  const [active, setActive] = useState(tabs[0].id);
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = tabs.find((t) => t.id === active) ?? tabs[0];
  const max = Math.max(1, ...tab.rows.map((r) => Math.abs(r.revenue)));
  const modelHref = (m: "last" | "first") => {
    const next = new URLSearchParams(params);
    if (m === "last") next.delete("model");
    else next.set("model", m);
    return `${pathname}?${next}`;
  };

  return (
    <div className="card flex min-h-[22rem] flex-col p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Revenue</h3>
        <div className="flex flex-wrap gap-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setActive(t.id)}
              className={`rounded-md px-2 py-0.5 text-xs ${
                t.id === tab.id ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-ink"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {tab.id !== "product" && (
        <div className="mb-2 flex items-center gap-2 text-xs text-muted">
          Credit:
          {(["last", "first"] as const).map((m) => (
            <Link
              key={m}
              href={modelHref(m)}
              className={`rounded-full px-2 py-0.5 ${model === m ? "bg-accent-soft text-accent" : "hover:text-ink"}`}
              title={m === "last" ? "The last campaign/ad/link that brought the buyer back" : "What first brought the buyer to the site"}
            >
              {m === "last" ? "Last touch" : "First touch"}
            </Link>
          ))}
        </div>
      )}
      <div className="mb-1 flex justify-between text-xs font-medium uppercase tracking-wide text-muted">
        <span>{tab.column}</span>
        <span className="flex gap-6">
          <span className="w-14 text-right">Orders</span>
          <span className="w-24 text-right">Revenue</span>
        </span>
      </div>
      {tab.rows.length === 0 ? (
        <p className="m-auto text-sm text-muted">No revenue in this period</p>
      ) : (
        <ul className="space-y-1">
          {tab.rows.map((r) => (
            <li key={r.value} className="flex items-center gap-4 text-sm">
              <div className="relative flex min-w-0 flex-1 items-center px-2 py-1">
                <span className="absolute inset-y-0 left-0 rounded bg-bar" style={{ width: `${(Math.abs(r.revenue) / max) * 100}%` }} />
                <span className="relative truncate" title={r.value}>
                  {tab.id === "channel" ? channelLabel(r.value) : r.value}
                </span>
              </div>
              <span className="w-14 text-right tabular-nums text-muted">{r.orders.toLocaleString()}</span>
              <span className="w-24 text-right font-medium tabular-nums">{formatMoney(r.revenue, currency)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
