"use server";

import { revalidatePath } from "next/cache";
import { requireSite } from "@/muninn/lib/auth";
import { BASE, sql, validTimezone } from "@/muninn/lib/db";
import { createSiteKey } from "@/muninn/lib/revenue";

export type NewKey = { secret?: string; error?: string } | null;

/** Creates a server key. The plaintext is returned exactly once, for the admin to copy. */
export async function createKey(_prev: NewKey, form: FormData): Promise<NewKey> {
  const { site, user } = await requireSite(undefined, "editor");
  const mode = form.get("mode") === "test" ? "test" : "live";
  const label = String(form.get("label") ?? "").trim();
  const secret = await createSiteKey(site.id, mode, label, user.id);
  revalidatePath(BASE, "layout");
  return { secret };
}

export async function revokeKey(form: FormData) {
  const { site } = await requireSite(undefined, "editor");
  await sql`UPDATE muninn.apollo_site_keys SET revoked_at = now() WHERE id = ${Number(form.get("id"))} AND site_id = ${site.id} AND revoked_at IS NULL`;
  revalidatePath(BASE, "layout");
}

export async function setCurrency(form: FormData) {
  const { site } = await requireSite(undefined, "editor");
  const currency = String(form.get("currency") ?? "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return;
  await sql`UPDATE muninn.apollo_sites SET currency = ${currency} WHERE id = ${site.id}`;
  revalidatePath(BASE, "layout");
}

/** The timezone reports use for days, weeks and months. */
export async function setTimezone(form: FormData) {
  const { site } = await requireSite(undefined, "editor");
  const tz = String(form.get("timezone") ?? "");
  if (validTimezone(tz) !== tz) return;
  await sql`UPDATE muninn.apollo_sites SET timezone = ${tz} WHERE id = ${site.id}`;
  revalidatePath(BASE, "layout");
}

/** Removes every test-mode conversion for the site (test data never shows in reports anyway). */
export async function clearTestData() {
  const { site } = await requireSite(undefined, "editor");
  await sql`DELETE FROM muninn.apollo_conversions WHERE site_id = ${site.id} AND mode = 'test'`;
  revalidatePath(BASE, "layout");
}
