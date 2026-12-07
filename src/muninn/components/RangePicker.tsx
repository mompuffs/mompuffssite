"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

export function RangePicker({
  periods,
  period,
  from,
  to,
}: {
  periods: readonly { id: string; label: string }[];
  period: string;
  from: string;
  to: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [custom, setCustom] = useState(period === "custom");
  const [f, setF] = useState(from);
  const [t, setT] = useState(to);

  const go = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(updates)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    router.push(`${pathname}?${next}`);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        className="input w-auto"
        value={custom ? "custom" : period}
        onChange={(e) => {
          if (e.target.value === "custom") setCustom(true);
          else {
            setCustom(false);
            go({ period: e.target.value, from: null, to: null });
          }
        }}
      >
        {periods.map((p) => (
          <option key={p.id} value={p.id}>{p.label}</option>
        ))}
        <option value="custom">Custom range…</option>
      </select>
      {custom && (
        <>
          <input type="date" className="input w-auto" value={f} max={t} onChange={(e) => setF(e.target.value)} />
          <span className="text-muted">to</span>
          <input type="date" className="input w-auto" value={t} min={f} onChange={(e) => setT(e.target.value)} />
          <button className="btn" onClick={() => go({ period: "custom", from: f, to: t })}>Apply</button>
        </>
      )}
    </div>
  );
}
