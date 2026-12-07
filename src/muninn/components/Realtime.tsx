"use client";

import { useEffect, useState } from "react";

export function Realtime({ siteId, initial }: { siteId: string; initial: number }) {
  const [count, setCount] = useState(initial);
  useEffect(() => {
    const tick = async () => {
      try {
        const res = await fetch(`/api/muninn/realtime`, { cache: "no-store" });
        if (res.ok) setCount((await res.json()).visitors);
      } catch {}
    };
    const id = setInterval(tick, 15_000);
    return () => clearInterval(id);
  }, [siteId]);

  return (
    <span className="inline-flex items-center gap-2 text-sm">
      <span className="relative flex h-2.5 w-2.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-up opacity-60" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-up" />
      </span>
      <span>
        <b className="tabular-nums">{count}</b> {count === 1 ? "visitor" : "visitors"} right now
      </span>
    </span>
  );
}
