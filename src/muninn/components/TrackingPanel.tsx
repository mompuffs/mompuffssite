"use client";


import { useActionState } from "@/muninn/lib/useActionState";

type Action = (prev: string | null, form: FormData) => Promise<string | null>;

function Message({ text }: { text: string | null }) {
  if (!text) return null;
  return <p className={`text-sm ${text.startsWith("✓") ? "text-up" : "text-down"}`}>{text}</p>;
}

export function SuppressForm({ siteId, action }: { siteId: string; action: Action }) {
  const [msg, formAction, pending] = useActionState(action, null);
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (!confirm("Opt this person out? Data already linked to their email is deleted and can't be recovered.")) e.preventDefault();
      }}
      className="space-y-2"
    >
      <input type="hidden" name="site_id" value={siteId} />
      <div className="flex flex-wrap items-center gap-2">
        <input name="email" type="email" required placeholder="person@example.com" className="input max-w-xs" />
        <button disabled={pending} className="btn">{pending ? "Working…" : "Opt out & delete their data"}</button>
      </div>
      <Message text={msg} />
    </form>
  );
}

const AUTO_OPTIONS = [
  { id: "downloads", label: "File downloads" },
  { id: "forms", label: "Form submissions (which form, never what was typed)" },
  { id: "contact", label: "Phone and email link clicks" },
  { id: "scroll", label: "Scroll depth" },
  { id: "video", label: "Video plays and progress" },
];

export function TrackingForm({
  action,
  enabled,
  consentRequired,
  testMode,
  respectDnt,
  auto,
}: {
  action: Action;
  enabled: boolean;
  consentRequired: boolean;
  testMode: boolean;
  respectDnt: boolean;
  auto: string;
}) {
  const [msg, formAction, pending] = useActionState(action, null);
  const on = (id: string) => auto === "all" || (auto !== "off" && auto.split(",").includes(id));
  const box = (name: string, checked: boolean, title: string, hint: string) => (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" name={name} defaultChecked={checked} className="mt-1" />
      <span>
        <b>{title}</b> <span className="text-muted">{hint}</span>
      </span>
    </label>
  );
  return (
    <form action={formAction} className="space-y-3">
      {box("enabled", enabled, "Track visitors.", "Adds the Muninn tracker to every public page of this site. Admin pages are never tracked.")}
      {box(
        "consent_required",
        consentRequired,
        "Wait for cookie consent.",
        "Nothing is tracked until your consent banner calls muninn('consent', true).",
      )}
      {box("respect_dnt", respectDnt, "Respect Do Not Track and Global Privacy Control.", "Visitors whose browser sends these signals aren't tracked.")}
      {box("test_mode", testMode, "Test mode for sales.", "Sales recorded by the website are marked as test data and never appear in reports.")}
      <fieldset className="space-y-1.5 border-t border-border pt-3">
        <legend className="mb-1 text-sm font-medium">Track automatically</legend>
        {AUTO_OPTIONS.map((o) => (
          <label key={o.id} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="auto" value={o.id} defaultChecked={on(o.id)} /> {o.label}
          </label>
        ))}
        <p className="text-xs text-muted">Outbound link clicks and page engagement time are always tracked.</p>
      </fieldset>
      <div className="flex items-center gap-3">
        <button disabled={pending} className="btn-primary">{pending ? "Saving…" : "Save tracking settings"}</button>
        <Message text={msg} />
      </div>
    </form>
  );
}

export function GaKeyForm({ action, email }: { action: Action; email: string | null }) {
  const [msg, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="space-y-2">
      <label className="block text-sm font-medium" htmlFor="ga-key">
        Google service-account key {email && <span className="font-normal text-muted">(saved: {email})</span>}
      </label>
      <textarea
        id="ga-key"
        name="key"
        rows={3}
        className="input font-mono text-xs"
        placeholder={email ? "Paste a new key to replace it, or save empty to remove it" : '{ "type": "service_account", … }'}
      />
      <div className="flex items-center gap-3">
        <button disabled={pending} className="btn">{pending ? "Saving…" : "Save key"}</button>
        <Message text={msg} />
      </div>
    </form>
  );
}
