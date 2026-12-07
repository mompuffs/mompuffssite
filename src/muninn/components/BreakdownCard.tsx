"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import { CHANNEL_LABELS, type Channel } from "@/muninn/lib/attribution";

export type Row = { value: string; visitors: number; count: number };
export type Tab = {
  id: string;
  label: string;
  column: string; // header for the value column
  filterKey?: string; // clicking a row adds ?f_<filterKey>=value
  countLabel?: string; // show a second numeric column
  rows: Row[];
  format?: "country" | "path" | "channel";
};

const regionNames =
  typeof Intl !== "undefined" && "DisplayNames" in Intl
    ? new Intl.DisplayNames(["en"], { type: "region" })
    : null;

function flag(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return "";
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

function label(value: string, format?: Tab["format"]): string {
  if (format === "channel") return CHANNEL_LABELS[value as Channel] ?? value;
  if (format === "country") {
    let name = value;
    try {
      name = regionNames?.of(value) ?? value;
    } catch {}
    return `${flag(value)} ${name}`;
  }
  return value;
}

export function BreakdownCard({ title, tabs }: { title: string; tabs: Tab[] }) {
  const [active, setActive] = useState(tabs[0].id);
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = tabs.find((t) => t.id === active) ?? tabs[0];
  const max = Math.max(1, ...tab.rows.map((r) => r.visitors));

  const filterHref = (value: string) => {
    const next = new URLSearchParams(params);
    next.set(`f_${tab.filterKey}`, value);
    return `${pathname}?${next}`;
  };

  return (
    <div className="card flex min-h-[22rem] flex-col p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{title}</h3>
        {tabs.length > 1 && (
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
        )}
      </div>
      <div className="mb-1 flex justify-between text-xs font-medium uppercase tracking-wide text-muted">
        <span>{tab.column}</span>
        <span className="flex gap-6">
          {tab.countLabel && <span className="w-16 text-right">{tab.countLabel}</span>}
          <span className="w-16 text-right">Visitors</span>
        </span>
      </div>
      {tab.rows.length === 0 ? (
        <p className="m-auto text-sm text-muted">No data yet</p>
      ) : (
        <ul className="space-y-1">
          {tab.rows.map((r) => {
            const text = label(r.value, tab.format);
            const inner = (
              <>
                <span
                  className="absolute inset-y-0 left-0 rounded bg-bar"
                  style={{ width: `${(r.visitors / max) * 100}%` }}
                />
                <span className={`relative truncate ${tab.format === "path" ? "font-mono text-xs" : ""}`} title={r.value}>
                  {text}
                </span>
              </>
            );
            return (
              <li key={r.value} className="flex items-center gap-4 text-sm">
                {tab.filterKey ? (
                  <Link href={filterHref(r.value)} className="relative flex min-w-0 flex-1 items-center px-2 py-1 hover:underline">
                    {inner}
                  </Link>
                ) : (
                  <div className="relative flex min-w-0 flex-1 items-center px-2 py-1">{inner}</div>
                )}
                {tab.countLabel && <span className="w-16 text-right tabular-nums text-muted">{r.count.toLocaleString()}</span>}
                <span className="w-16 text-right font-medium tabular-nums">{r.visitors.toLocaleString()}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
