import "server-only";
import { sql } from "./db";
import type { Step } from "./stats";

/** value_cents: optional value of one completion, in the site currency (bigint arrives as a string). */
export type Goal = Step & { id: number; site_id: string; name: string; value_cents: string | number | null };
export type Funnel = { id: number; site_id: string; name: string; steps: Step[] };

export async function getGoals(siteId: string): Promise<Goal[]> {
  return (await sql`SELECT id, site_id, name, type, match, value_cents FROM muninn.apollo_goals WHERE site_id = ${siteId} ORDER BY name`) as Goal[];
}

export async function getFunnels(siteId: string): Promise<Funnel[]> {
  return (await sql`SELECT id, site_id, name, steps FROM muninn.apollo_funnels WHERE site_id = ${siteId} ORDER BY name`) as Funnel[];
}

export async function getFunnel(siteId: string, id: number): Promise<Funnel | null> {
  const rows = (await sql`SELECT id, site_id, name, steps FROM muninn.apollo_funnels WHERE site_id = ${siteId} AND id = ${id}`) as Funnel[];
  return rows[0] ?? null;
}

/** Event names and top pages seen recently, to suggest when defining goals and funnel steps. */
export async function getSuggestions(siteId: string): Promise<{ events: string[]; pages: string[] }> {
  const [events, pages] = await Promise.all([
    sql`SELECT name, count(*) FROM muninn.apollo_events
        WHERE site_id = ${siteId} AND ts > now() - interval '90 days' AND name NOT IN ('pageview', 'engagement')
        GROUP BY 1 ORDER BY 2 DESC LIMIT 50`,
    sql`SELECT path, count(*) FROM muninn.apollo_events
        WHERE site_id = ${siteId} AND ts > now() - interval '90 days' AND name = 'pageview'
        GROUP BY 1 ORDER BY 2 DESC LIMIT 100`,
  ]);
  return {
    events: (events as { name: string }[]).map((r) => r.name),
    pages: (pages as { path: string }[]).map((r) => r.path),
  };
}

export function describeStep(step: Step): string {
  return step.type === "event" ? `Event: ${step.match}` : `Visit ${step.match}`;
}
