"use client";

import { useState } from "react";
import { useActionState } from "@/muninn/lib/useActionState";

type NewKey = { secret?: string; error?: string } | null;

export function CreateKeyForm({ siteId, action }: { siteId: string; action: (p: NewKey, f: FormData) => Promise<NewKey> }) {
  const [result, formAction, pending] = useActionState(action, null);
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3">
      <form action={formAction} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="site_id" value={siteId} />
        <input name="label" placeholder="Label, e.g. Stripe webhook" className="input max-w-xs" />
        <select name="mode" className="input w-auto" defaultValue="test">
          <option value="test">Test key</option>
          <option value="live">Live key</option>
        </select>
        <button disabled={pending} className="btn-primary">{pending ? "Creating…" : "Create key"}</button>
      </form>
      {result?.secret && (
        <div className="space-y-2 rounded-lg border border-accent p-3">
          <p className="text-sm font-medium">Copy this key now. It won&apos;t be shown again.</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all rounded bg-canvas px-2 py-1 text-sm">{result.secret}</code>
            <button
              type="button"
              className="btn"
              onClick={() => {
                navigator.clipboard.writeText(result.secret!).then(() => setCopied(true));
              }}
            >
              {copied ? "Copied ✓" : "Copy"}
            </button>
          </div>
          <p className="text-xs text-muted">
            Store it as a secret on the site&apos;s server (e.g. an environment variable). Never put it in website code the
            browser can see.
          </p>
        </div>
      )}
      {result?.error && <p className="text-sm text-down">{result.error}</p>}
    </div>
  );
}

export function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg bg-canvas p-3 pr-16 font-mono text-xs leading-relaxed">{code}</pre>
      <button
        type="button"
        className="absolute right-2 top-2 rounded border border-border px-2 py-0.5 text-xs text-muted hover:text-ink"
        onClick={() => navigator.clipboard.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
