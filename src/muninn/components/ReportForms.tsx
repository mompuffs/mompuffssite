"use client";


import { useActionState } from "@/muninn/lib/useActionState";

type Action = (prev: string | null, form: FormData) => Promise<string | null>;

export function AddSubscriptionForm({ siteId, action }: { siteId: string; action: Action }) {
  const [error, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="site_id" value={siteId} />
      <div className="flex flex-wrap items-center gap-3">
        <input name="email" type="email" required placeholder="name@example.com" className="input max-w-xs" />
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" name="frequency" value="weekly" defaultChecked /> Weekly
        </label>
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" name="frequency" value="monthly" /> Monthly
        </label>
        <button disabled={pending} className="btn-primary">{pending ? "Adding…" : "Add recipient"}</button>
      </div>
      {error && <p className="text-sm text-down">{error}</p>}
    </form>
  );
}

export function TestReportForm({ siteId, action, defaultEmail }: { siteId: string; action: Action; defaultEmail: string }) {
  const [message, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="site_id" value={siteId} />
      <div className="flex flex-wrap items-center gap-3">
        <input name="email" type="email" required defaultValue={defaultEmail} className="input max-w-xs" />
        <button disabled={pending} className="btn">{pending ? "Sending…" : "Send test report"}</button>
      </div>
      {message && <p className={`text-sm ${message.startsWith("Sent") ? "text-up" : "text-down"}`}>{message}</p>}
    </form>
  );
}
