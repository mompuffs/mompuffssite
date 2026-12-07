"use server";

import { revalidatePath } from "next/cache";
import { requireSite } from "@/muninn/lib/auth";
import { BASE, sql } from "@/muninn/lib/db";
import { parseAmount } from "@/muninn/lib/money";
import type { Step } from "@/muninn/lib/stats";

function readStep(type: unknown, match: unknown, label?: unknown): Step | string {
  const t = String(type);
  let m = String(match ?? "").trim();
  if (t !== "event" && t !== "page") return "Choose a step type.";
  if (!m) return "Every goal and step needs a value.";
  if (t === "page" && !m.startsWith("/")) m = "/" + m;
  if (m.length > 300) return "That value is too long.";
  const step: Step = { type: t, match: m };
  const l = String(label ?? "").trim();
  if (l) step.label = l.slice(0, 80);
  return step;
}

/** Optional goal value: null when empty, undefined when it isn't an amount. */
function readValue(raw: FormDataEntryValue | null): number | null | undefined {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const cents = parseAmount(s);
  return cents === null || cents > 1e11 ? undefined : cents;
}

export async function createGoal(_prev: string | null, form: FormData): Promise<string | null> {
  const { site: { id: siteId } } = await requireSite(undefined, "editor");
  const step = readStep(form.get("type"), form.get("match"));
  if (typeof step === "string") return step;
  const name = String(form.get("name") ?? "").trim() || step.match;
  const value = readValue(form.get("value"));
  if (value === undefined) return "Enter the value as an amount, like 5 or 49.99, or leave it empty.";
  await sql`INSERT INTO muninn.apollo_goals (site_id, name, type, match, value_cents)
    VALUES (${siteId}, ${name.slice(0, 80)}, ${step.type}, ${step.match}, ${value})`;
  revalidatePath(BASE, "layout");
  return null;
}

export async function deleteGoal(form: FormData) {
  const { site: { id: siteId } } = await requireSite(undefined, "editor");
  await sql`DELETE FROM muninn.apollo_goals WHERE id = ${Number(form.get("id"))} AND site_id = ${siteId}`;
  revalidatePath(BASE, "layout");
}

export async function createFunnel(_prev: string | null, form: FormData): Promise<string | null> {
  const { site: { id: siteId } } = await requireSite(undefined, "editor");
  const name = String(form.get("name") ?? "").trim();
  if (!name) return "Give the funnel a name.";
  const types = form.getAll("step_type");
  const matches = form.getAll("step_match");
  const labels = form.getAll("step_label");
  const steps: Step[] = [];
  for (let i = 0; i < types.length; i++) {
    if (!String(matches[i] ?? "").trim()) continue;
    const step = readStep(types[i], matches[i], labels[i]);
    if (typeof step === "string") return step;
    steps.push(step);
  }
  if (steps.length < 2 || steps.length > 8) return "A funnel needs between 2 and 8 steps.";
  await sql`INSERT INTO muninn.apollo_funnels (site_id, name, steps) VALUES (${siteId}, ${name.slice(0, 80)}, ${JSON.stringify(steps)})`;
  revalidatePath(BASE, "layout");
  return null;
}

export async function deleteFunnel(form: FormData) {
  const { site: { id: siteId } } = await requireSite(undefined, "editor");
  await sql`DELETE FROM muninn.apollo_funnels WHERE id = ${Number(form.get("id"))} AND site_id = ${siteId}`;
  revalidatePath(BASE, "layout");
}

/** Set or clear what one completion of a goal is worth. */
export async function setGoalValue(_prev: string | null, form: FormData): Promise<string | null> {
  const { site: { id: siteId } } = await requireSite(undefined, "editor");
  const value = readValue(form.get("value"));
  if (value === undefined) return "Enter an amount, like 5 or 49.99.";
  await sql`UPDATE muninn.apollo_goals SET value_cents = ${value} WHERE id = ${Number(form.get("id"))} AND site_id = ${siteId}`;
  revalidatePath(BASE, "layout");
  return "✓";
}
