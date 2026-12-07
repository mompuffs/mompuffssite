"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Props = {
  siteId: string;
  serviceEmail: string | null;
  defaultPropertyId: string;
  defaultStart: string;
  endDate: string;
  imported: { from: string; to: string } | null;
  lastRun: { status: string; progress: number; error: string | null } | null;
  totalSteps: number;
};

export function ImportPanel(p: Props) {
  const router = useRouter();
  const [propertyId, setPropertyId] = useState(p.defaultPropertyId);
  const [start, setStart] = useState(p.defaultStart);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const call = async (body: object) => {
    const res = await fetch(`/api/muninn/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
    return json;
  };

  const run = async (first: object) => {
    setBusy(true);
    setError(null);
    try {
      await call(first);
      for (;;) {
        const r = await call({ action: "step" });
        if (r.done) break;
        setStatus(`Imported ${r.label.toLowerCase()} (${r.progress} of ${r.total})…`);
      }
      setStatus("Import complete.");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const interrupted = p.lastRun && p.lastRun.status !== "done" && p.lastRun.progress < p.totalSteps;

  return (
    <section className="card space-y-4 p-6">
      <div>
        <h2 className="text-lg font-semibold">Import from Google Analytics</h2>
        <p className="text-sm text-muted">
          Brings in daily totals from a GA4 property for dates before Muninn started tracking this site
          (up to {p.endDate}). Imported data shows on the dashboard when no filters are applied.
        </p>
      </div>

      {!p.serviceEmail ? (
        <p className="rounded-lg bg-canvas p-3 text-sm">
          Google access isn&apos;t set up yet: save a service-account key under Google Analytics access above.
        </p>
      ) : (
        <p className="text-sm text-muted">
          Make sure <code className="rounded bg-canvas px-1 text-ink">{p.serviceEmail}</code> is a Viewer on the GA4
          property (GA4 Admin → Property access management).
        </p>
      )}

      {p.imported && (
        <p className="text-sm">
          <span className="text-up">✓</span> Imported data covers <b>{p.imported.from}</b> to <b>{p.imported.to}</b>.
        </p>
      )}
      {interrupted && !busy && (
        <p className="text-sm text-down">
          The last import stopped early{p.lastRun?.error ? `: ${p.lastRun.error}` : "."}{" "}
          <button className="underline" onClick={() => run({ action: "resume" })}>Resume it</button>
        </p>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1">
          <span className="block text-sm font-medium">GA4 property ID</span>
          <input
            className="input w-44 font-mono"
            inputMode="numeric"
            placeholder="412345678"
            value={propertyId}
            onChange={(e) => setPropertyId(e.target.value)}
          />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium">Import from</span>
          <input type="date" className="input w-auto" value={start} max={p.endDate} onChange={(e) => setStart(e.target.value)} />
        </label>
        <button
          className="btn-primary"
          disabled={busy || !p.serviceEmail || !propertyId}
          onClick={() => {
            if (p.imported && !confirm("This replaces the data imported before. Continue?")) return;
            run({ action: "start", propertyId, startDate: start });
          }}
        >
          {busy ? "Importing…" : p.imported ? "Re-import" : "Import"}
        </button>
        {p.imported && !busy && (
          <button
            className="btn"
            onClick={async () => {
              if (!confirm("Delete all imported Google Analytics data for this site?")) return;
              await call({ action: "delete" });
              setStatus("Imported data deleted.");
              router.refresh();
            }}
          >
            Delete imported data
          </button>
        )}
      </div>
      {status && <p className="text-sm text-muted">{status}</p>}
      {error && <p className="text-sm text-down">{error}</p>}
      {busy && <p className="text-xs text-muted">Keep this page open until it finishes.</p>}
    </section>
  );
}
