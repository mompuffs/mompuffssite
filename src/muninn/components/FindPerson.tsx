"use client";

import { useActionState } from "@/muninn/lib/useActionState";

export function FindPerson({ siteId, action }: { siteId: string; action: (p: string | null, f: FormData) => Promise<string | null> }) {
  const [msg, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="site_id" value={siteId} />
      <input name="email" type="email" required placeholder="Find by email…" className="input w-64" autoComplete="off" />
      <button disabled={pending} className="btn">{pending ? "Searching…" : "Find"}</button>
      {msg && <span className="text-sm text-down">{msg}</span>}
    </form>
  );
}
