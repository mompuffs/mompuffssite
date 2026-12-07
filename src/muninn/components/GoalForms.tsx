"use client";

import { useState } from "react";
import { useActionState } from "@/muninn/lib/useActionState";

type Action = (prev: string | null, form: FormData) => Promise<string | null>;
type Suggestions = { events: string[]; pages: string[] };

function StepInputs({
  type,
  onType,
  names,
}: {
  type: string;
  onType: (t: string) => void;
  names: { type: string; match: string };
}) {
  return (
    <div className="flex flex-1 gap-2">
      <select name={names.type} value={type} onChange={(e) => onType(e.target.value)} className="input w-36 shrink-0">
        <option value="page">Visits page</option>
        <option value="event">Custom event</option>
      </select>
      <input
        name={names.match}
        className="input font-mono"
        list={type === "page" ? "apollo-pages" : "apollo-events"}
        placeholder={type === "page" ? "/thank-you  or  /blog/*" : "Signup"}
      />
    </div>
  );
}

/** Autocomplete lists used by the step inputs. Render once per page. */
export function SuggestionLists({ suggestions }: { suggestions: Suggestions }) {
  return (
    <>
      <datalist id="apollo-pages">
        {suggestions.pages.map((p) => <option key={p} value={p} />)}
      </datalist>
      <datalist id="apollo-events">
        {suggestions.events.map((e) => <option key={e} value={e} />)}
      </datalist>
    </>
  );
}

export function GoalForm({ siteId, action, suggestions }: { siteId: string; action: Action; suggestions: Suggestions }) {
  const [error, formAction, pending] = useActionState(action, null);
  const [type, setType] = useState(suggestions.events.length ? "event" : "page");
  return (
    <form action={formAction} className="card space-y-3 p-5">
      <h3 className="font-semibold">New goal</h3>
      <input type="hidden" name="site_id" value={siteId} />
      <input name="name" className="input" placeholder="Goal name, e.g. Newsletter signup" />
      <StepInputs type={type} onType={setType} names={{ type: "type", match: "match" }} />
      <label className="flex items-center gap-2 text-sm">
        <span className="shrink-0 text-muted">Value per completion</span>
        <input name="value" inputMode="decimal" className="input max-w-32" placeholder="optional, e.g. 5" />
      </label>
      <p className="text-xs text-muted">
        Page goals match the path exactly; use <code>*</code> as a wildcard (<code>/checkout/*</code>).
      </p>
      {error && <p className="text-sm text-down">{error}</p>}
      <button disabled={pending} className="btn-primary">{pending ? "Adding…" : "Add goal"}</button>
    </form>
  );
}

let nextStepId = 0;
const newStep = (type = "page") => ({ id: nextStepId++, type });

export function FunnelForm({ siteId, action }: { siteId: string; action: Action }) {
  const [error, formAction, pending] = useActionState(action, null);
  const [steps, setSteps] = useState(() => [newStep(), newStep()]);
  return (
    <form action={formAction} className="card space-y-3 p-5">
      <h3 className="font-semibold">New funnel</h3>
      <input type="hidden" name="site_id" value={siteId} />
      <input name="name" className="input" placeholder="Funnel name, e.g. Article to signup" required />
      <ol className="space-y-2">
        {steps.map((st, i) => (
          <li key={st.id} className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
              {i + 1}
            </span>
            <StepInputs
              type={st.type}
              onType={(v) => setSteps(steps.map((x) => (x.id === st.id ? { ...x, type: v } : x)))}
              names={{ type: "step_type", match: "step_match" }}
            />
            <input type="hidden" name="step_label" value="" />
            {steps.length > 2 && (
              <button
                type="button"
                className="px-2 text-muted hover:text-down"
                aria-label="Remove step"
                onClick={() => setSteps(steps.filter((x) => x.id !== st.id))}
              >
                ✕
              </button>
            )}
          </li>
        ))}
      </ol>
      {steps.length < 8 && (
        <button type="button" className="btn" onClick={() => setSteps([...steps, newStep()])}>+ Add step</button>
      )}
      {error && <p className="text-sm text-down">{error}</p>}
      <div>
        <button disabled={pending} className="btn-primary">{pending ? "Creating…" : "Create funnel"}</button>
      </div>
    </form>
  );
}

/** Inline "worth per completion" field for one goal; saves on Enter or when the field loses focus. */
export function GoalValueForm({
  siteId,
  goalId,
  value,
  action,
}: {
  siteId: string;
  goalId: number;
  value: string;
  action: Action;
}) {
  const [message, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="flex items-center justify-end gap-1">
      <input type="hidden" name="site_id" value={siteId} />
      <input type="hidden" name="id" value={goalId} />
      <input
        name="value"
        defaultValue={value}
        inputMode="decimal"
        placeholder="—"
        aria-label="Value per completion"
        className="w-20 rounded-md border border-border bg-surface px-2 py-0.5 text-right text-sm tabular-nums"
        onBlur={(e) => {
          if (e.currentTarget.value !== e.currentTarget.defaultValue) e.currentTarget.form?.requestSubmit();
        }}
      />
      <span className={`w-3 text-xs ${message === "✓" ? "text-up" : "text-down"}`} title={message && message !== "✓" ? message : undefined}>
        {pending ? "…" : message === "✓" ? "✓" : message ? "!" : ""}
      </span>
    </form>
  );
}
