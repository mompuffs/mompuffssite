"use client";

import { BASE } from "@/muninn/lib/paths";
import { useMemo, useState } from "react";
import { CHANNEL_LABELS, type Channel } from "@/muninn/lib/attribution";

type Node = { id: string; step: number; label: string; count: number; dropoff: number; other?: boolean };
type Link = { source: string; target: string; count: number };

const NODE_W = 172;
const GAP_X = 96; // room for the links between columns
const GAP_Y = 10;
const MIN_H = 26;
const BODY_H = 440; // height the busiest column is scaled to (before minimum node heights)
const PAD = 8;

/**
 * Sankey-style flow: one column per step, boxes sized by visits, bands for visits moving on.
 * Hover a box to follow its visits; click a page to see the dashboard for it.
 */
export function FlowChart({
  nodes,
  links,
  firstStep,
  query,
}: {
  nodes: Node[];
  links: Link[];
  firstStep: number;
  /** Clicking a page box opens the dashboard filtered to that page, keeping the date range. */
  query: string;
}) {
  const pageHref = (path: string) => {
    const next = new URLSearchParams(query);
    next.set("f_page", path);
    return `${BASE}/dashboard?${next}`;
  };
  const lastStep = Math.max(...nodes.map((n) => n.step));
  const [hover, setHover] = useState<string | null>(null);

  const layout = useMemo(() => {
    const steps = [...new Set(nodes.map((n) => n.step))].sort((a, b) => a - b);
    const maxTotal = Math.max(1, ...steps.map((s) => nodes.filter((n) => n.step === s).reduce((t, n) => t + n.count, 0)));
    const maxCount = Math.max(...steps.map((s) => nodes.filter((n) => n.step === s).length));
    const k = (BODY_H - GAP_Y * Math.max(0, maxCount - 1)) / maxTotal;
    const box = new Map<string, { x: number; y: number; h: number }>();
    let height = 0;
    for (const s of steps) {
      let y = PAD;
      for (const n of nodes.filter((n) => n.step === s)) {
        const h = Math.max(MIN_H, n.count * k);
        box.set(n.id, { x: PAD + (s - firstStep) * (NODE_W + GAP_X), y, h });
        y += h + GAP_Y;
      }
      height = Math.max(height, y);
    }
    // Stack each node's bands top to bottom, in the order of the boxes they connect to.
    const outY = new Map<string, number>(), inY = new Map<string, number>();
    const order = (id: string) => box.get(id)!.y;
    const bands = [...links]
      .filter((l) => box.has(l.source) && box.has(l.target))
      .sort((a, b) => order(a.source) - order(b.source) || order(a.target) - order(b.target))
      .map((l) => {
        const s = box.get(l.source)!, t = box.get(l.target)!;
        const th = Math.max(1.5, l.count * k);
        const y0 = s.y + (outY.get(l.source) ?? 0);
        outY.set(l.source, (outY.get(l.source) ?? 0) + th);
        return { ...l, th, x0: s.x + NODE_W, y0, x1: t.x, ty: t };
      })
      .sort((a, b) => order(a.target) - order(b.target) || order(a.source) - order(b.source))
      .map((b) => {
        const y1 = b.ty.y + (inY.get(b.target) ?? 0);
        inY.set(b.target, (inY.get(b.target) ?? 0) + b.th);
        return { ...b, y1 };
      });
    const width = PAD * 2 + steps.length * NODE_W + (steps.length - 1) * GAP_X;
    return { box, bands, width, height: height + PAD, steps };
  }, [nodes, links, firstStep]);

  const related = (l: Link) => !hover || l.source === hover || l.target === hover;
  const hovered = nodes.find((n) => n.id === hover);
  const label = (n: Node) => (n.step === 0 ? (CHANNEL_LABELS[n.label as Channel] ?? n.label) : n.label);

  return (
    <div className="relative overflow-x-auto">
      <div className="mb-2 flex text-xs font-medium uppercase tracking-wide text-muted" style={{ width: layout.width }}>
        {layout.steps.map((s, i) => (
          <div key={s} style={{ width: NODE_W, marginLeft: i ? GAP_X : PAD }}>
            {s === 0 ? "Channel" : s === 1 ? "Landing page" : `Page ${s}`}
          </div>
        ))}
      </div>
      <svg width={layout.width} height={layout.height} className="block" onMouseLeave={() => setHover(null)}>
        {layout.bands.map((b) => {
          const xm = (b.x0 + b.x1) / 2;
          return (
            <path
              key={`${b.source}>${b.target}`}
              d={`M${b.x0},${b.y0} C${xm},${b.y0} ${xm},${b.y1} ${b.x1},${b.y1} L${b.x1},${b.y1 + b.th} C${xm},${b.y1 + b.th} ${xm},${b.y0 + b.th} ${b.x0},${b.y0 + b.th} Z`}
              fill="var(--accent)"
              opacity={hover ? (related(b) ? 0.55 : 0.06) : 0.22}
            >
              <title>{`${b.count.toLocaleString()} visits`}</title>
            </path>
          );
        })}
        {nodes.map((n) => {
          const b = layout.box.get(n.id);
          if (!b) return null;
          const dim = hover && hover !== n.id && !links.some((l) => (l.source === hover && l.target === n.id) || (l.target === hover && l.source === n.id));
          const clickable = n.step > 0 && !n.other;
          const body = (
            <g opacity={dim ? 0.35 : 1} onMouseEnter={() => setHover(n.id)} style={{ cursor: clickable ? "pointer" : "default" }}>
              <rect
                x={b.x}
                y={b.y}
                width={NODE_W}
                height={b.h}
                rx={6}
                fill={n.other ? "var(--canvas)" : n.step === 0 ? "var(--bar)" : "var(--accent-soft)"}
                stroke={hover === n.id ? "var(--accent)" : "var(--border)"}
              />
              {n.step < lastStep && n.dropoff > 0 && n.count > 0 && (
                <rect x={b.x + NODE_W - 4} y={b.y + b.h * (1 - n.dropoff / n.count)} width={4} height={b.h * (n.dropoff / n.count)} rx={2} fill="var(--down)" opacity={0.8} />
              )}
              <clipPath id={`c${n.id.replace(/[^a-z0-9]/gi, "_")}`}>
                <rect x={b.x + 6} y={b.y} width={NODE_W - 58} height={b.h} />
              </clipPath>
              <text
                x={b.x + 8}
                y={b.y + Math.min(b.h / 2, 13) + 4}
                fontSize={12}
                fill={n.other ? "var(--muted)" : "var(--ink)"}
                fontFamily={n.step > 0 && !n.other ? "var(--font-mono), monospace" : undefined}
                clipPath={`url(#c${n.id.replace(/[^a-z0-9]/gi, "_")})`}
              >
                {label(n)}
              </text>
              <text x={b.x + NODE_W - 10} y={b.y + Math.min(b.h / 2, 13) + 4} fontSize={12} textAnchor="end" fill="var(--muted)">
                {n.count.toLocaleString()}
              </text>
              <title>{label(n)}</title>
            </g>
          );
          return clickable ? (
            <a key={n.id} href={pageHref(n.label)}>
              {body}
            </a>
          ) : (
            <g key={n.id}>{body}</g>
          );
        })}
      </svg>
      {hovered && hovered.step === lastStep && (
        <div className="pointer-events-none sticky left-0 mt-2 inline-block rounded-lg border border-border bg-surface px-3 py-2 text-sm">
          <div className="font-mono text-xs">{label(hovered)}</div>
          <div>
            <b>{hovered.count.toLocaleString()}</b> visits reached this as page {hovered.step}
          </div>
        </div>
      )}
      {hovered && hovered.step < lastStep && (
        <div className="pointer-events-none sticky left-0 mt-2 inline-block rounded-lg border border-border bg-surface px-3 py-2 text-sm">
          <div className="font-mono text-xs">{label(hovered)}</div>
          <div>
            <b>{hovered.count.toLocaleString()}</b> visits ·{" "}
            <span className="text-up">{(hovered.count - hovered.dropoff).toLocaleString()} went on</span> ·{" "}
            <span className="text-down">
              {hovered.dropoff.toLocaleString()} left ({hovered.count ? Math.round((hovered.dropoff / hovered.count) * 100) : 0}%)
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
