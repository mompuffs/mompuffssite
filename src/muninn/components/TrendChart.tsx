"use client";

import { useEffect, useRef, useState } from "react";
import { formatMoney } from "@/muninn/lib/money";

type Point = { bucket: string } & Record<string, number | string>;
/** One line the chart can show. money: values are cents in the given currency. */
export type Series = { key: string; label: string; money?: boolean };

function formatBucket(bucket: string, granularity: string): string {
  const d = new Date(bucket + ":00Z");
  if (granularity === "hour") {
    return d.toLocaleString("en-US", { timeZone: "UTC", weekday: "short", hour: "numeric" });
  }
  if (granularity === "month") {
    return d.toLocaleString("en-US", { timeZone: "UTC", month: "short", year: "numeric" });
  }
  return d.toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
}

export function TrendChart({
  points,
  granularity,
  currency,
  series,
}: {
  points: Point[];
  granularity: string;
  /** Set when the site records revenue: adds a Revenue tab (and formats money series). */
  currency?: string;
  /** Lines to offer; defaults to visitors, pageviews and (with a currency) revenue. */
  series?: Series[];
}) {
  const metrics: Series[] = series ?? [
    { key: "visitors", label: "Visitors" },
    { key: "pageviews", label: "Pageviews" },
    ...(currency ? [{ key: "revenue", label: "Revenue", money: true }] : []),
  ];
  const [metricKey, setMetric] = useState(metrics[0].key);
  const current = metrics.find((m) => m.key === metricKey) ?? metrics[0];
  const metric = current.key;
  const val = (p: Point) => Number(p[metric] ?? 0);
  const fmt = (v: number, compact = false) =>
    current.money ? formatMoney(v, currency ?? "USD", compact) : compact && v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : v.toLocaleString();
  const [hover, setHover] = useState<number | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(1000);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(300, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const H = 256, PAD_L = 44, PAD_B = 28, PAD_T = 12;
  const values = points.map(val);
  const rawMax = Math.max(current.money ? 100 : 1, ...values);
  const mag = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const max = Math.ceil(rawMax / mag) * mag;
  const x = (i: number) => PAD_L + (points.length <= 1 ? 0 : (i / (points.length - 1)) * (W - PAD_L - 8));
  const y = (v: number) => PAD_T + (1 - v / max) * (H - PAD_T - PAD_B);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(val(p))}`).join(" ");
  const area = points.length
    ? `${line} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z`
    : "";
  const ticks = [...new Set([0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f)))];
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(W / 110))));

  return (
    <div className="card p-4">
      <div className="mb-2 flex gap-2">
        {metrics.map((m) => (
          <button
            key={m.key}
            onClick={() => setMetric(m.key)}
            className={`rounded-md px-3 py-1 text-sm ${
              metric === m.key ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-ink"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>
      <div className="relative w-full min-w-0 overflow-hidden" ref={wrap}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          height={H}
          className="block w-full"
          onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - r.left) / r.width) * W;
            const i = Math.round(((px - PAD_L) / (W - PAD_L - 8)) * (points.length - 1));
            setHover(Math.min(points.length - 1, Math.max(0, i)));
          }}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD_L} x2={W} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              <text x={PAD_L - 8} y={y(t) + 4} textAnchor="end" fontSize={12} fill="var(--muted)">
                {fmt(t, true)}
              </text>
            </g>
          ))}
          {points.map((p, i) =>
            i % labelEvery === 0 ? (
              <text key={p.bucket} x={x(i)} y={H - 8} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} fontSize={12} fill="var(--muted)">
                {formatBucket(p.bucket, granularity)}
              </text>
            ) : null,
          )}
          <path d={area} fill="var(--accent)" opacity={0.12} />
          <path d={line} fill="none" stroke="var(--accent)" strokeWidth={2.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          {hover !== null && points[hover] && (
            <line x1={x(hover)} x2={x(hover)} y1={PAD_T} y2={y(0)} stroke="var(--muted)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
          )}
        </svg>
        {hover !== null && points[hover] && (
          <div
            className="pointer-events-none absolute top-2 -translate-x-1/2 rounded-lg border border-border bg-surface px-3 py-2 text-sm shadow-lg"
            style={{ left: `${(x(hover) / W) * 100}%` }}
          >
            <div className="text-muted">{formatBucket(points[hover].bucket, granularity)}</div>
            <div className="font-semibold">
              {fmt(val(points[hover]))} {current.money ? "" : current.label.toLowerCase()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
