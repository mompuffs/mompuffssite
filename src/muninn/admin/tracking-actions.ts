"use server";

import { createHash, randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireSite } from "@/muninn/lib/auth";
import { BASE, sql } from "@/muninn/lib/db";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AUTO = ["downloads", "forms", "contact", "scroll", "video"];
const hashEmail = async (email: string) => createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

/** Tracking switches: on/off, consent, automatic tracking, test mode and Do Not Track. */
export async function saveTracking(_prev: string | null, form: FormData): Promise<string | null> {
  const { site } = await requireSite(undefined, "editor");
  const picked = form.getAll("auto").map(String).filter((f) => AUTO.includes(f));
  const auto = picked.length === AUTO.length ? "all" : picked.join(",") || "off";
  await sql`
    UPDATE muninn.apollo_sites SET
      enabled = ${form.get("enabled") === "on"},
      consent_required = ${form.get("consent_required") === "on"},
      test_mode = ${form.get("test_mode") === "on"},
      respect_dnt = ${form.get("respect_dnt") === "on"},
      auto_track = ${auto}
    WHERE id = ${site.id}`;
  revalidatePath(BASE, "layout");
  return "✓ Saved. Visitors get the new settings within about 5 minutes.";
}

/** Saves (or clears) the Google service-account key used for GA4 imports. */
export async function saveGaKey(_prev: string | null, form: FormData): Promise<string | null> {
  const { site } = await requireSite(undefined, "editor");
  const raw = String(form.get("key") ?? "").trim();
  if (!raw) {
    await sql`UPDATE muninn.apollo_sites SET ga_service_account = NULL WHERE id = ${site.id}`;
    revalidatePath(BASE, "layout");
    return "✓ Key removed.";
  }
  try {
    const key = JSON.parse(raw);
    if (typeof key.client_email !== "string" || typeof key.private_key !== "string") {
      return "That isn't a service-account key: it needs client_email and private_key.";
    }
  } catch {
    return "Paste the whole JSON key file, from { to }.";
  }
  await sql`UPDATE muninn.apollo_sites SET ga_service_account = ${raw} WHERE id = ${site.id}`;
  revalidatePath(BASE, "layout");
  return "✓ Key saved.";
}

/** Makes a new secret for the cron URL. The old URL stops working. */
export async function rotateCronKey() {
  const { site } = await requireSite(undefined, "editor");
  await sql`UPDATE muninn.apollo_sites SET cron_key = ${randomBytes(16).toString("hex")} WHERE id = ${site.id}`;
  revalidatePath(BASE, "layout");
}

/**
 * Opt a person out by email: blocks future tracking/exports for that address, and
 * deletes the data already linked to it (visitors who identified with that email).
 */
export async function suppressEmail(_prev: string | null, form: FormData): Promise<string | null> {
  const { site } = await requireSite(undefined, "editor");
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return "Enter a valid email address.";
  const hash = await hashEmail(email);
  await sql`
    INSERT INTO muninn.apollo_suppressions (site_id, identifier_type, identifier_hash, source)
    VALUES (${site.id}, 'email', ${hash}, 'admin') ON CONFLICT DO NOTHING`;
  const linked = (await sql`SELECT visitor_id FROM muninn.apollo_visitors WHERE site_id = ${site.id} AND email_hash = ${hash}`) as {
    visitor_id: string;
  }[];
  const ids = linked.map((v) => v.visitor_id);
  if (ids.length) {
    await sql`DELETE FROM muninn.apollo_events WHERE site_id = ${site.id} AND visitor_id = ANY(${ids})`;
    await sql`DELETE FROM muninn.apollo_visitors WHERE site_id = ${site.id} AND visitor_id = ANY(${ids})`;
    for (const id of ids) {
      await sql`INSERT INTO muninn.apollo_suppressions (site_id, identifier_type, identifier_hash, source)
                VALUES (${site.id}, 'visitor', ${id}, 'admin') ON CONFLICT DO NOTHING`;
    }
  }
  revalidatePath(BASE, "layout");
  return `✓ Opted out. ${ids.length ? `Deleted data from ${ids.length} linked device${ids.length === 1 ? "" : "s"}.` : "No tracked data was linked to that email."}`;
}

export async function removeSuppression(form: FormData) {
  const { site } = await requireSite(undefined, "editor");
  await sql`DELETE FROM muninn.apollo_suppressions WHERE id = ${Number(form.get("id"))} AND site_id = ${site.id}`;
  revalidatePath(BASE, "layout");
}
