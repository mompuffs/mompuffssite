"use server";

import { redirect } from "next/navigation";
import { requireSite } from "@/muninn/lib/auth";
import { BASE, sql } from "@/muninn/lib/db";
import { hashEmail } from "@/muninn/lib/revenue";

/** Look someone up by email. The address is hashed immediately and never stored or logged. */
export async function findPerson(_prev: string | null, form: FormData): Promise<string | null> {
  const { site } = await requireSite(undefined);
  const email = String(form.get("email") ?? "").trim();
  if (!email.includes("@")) return "Enter an email address.";
  const hash = hashEmail(email);
  const found = await sql`
    SELECT 1 FROM muninn.apollo_visitors WHERE site_id = ${site.id} AND email_hash = ${hash}
    UNION ALL SELECT 1 FROM muninn.apollo_conversions WHERE site_id = ${site.id} AND email_hash = ${hash}
    LIMIT 1`;
  if (!found.length) return "No one with that email has been identified on this site.";
  redirect(`${BASE}/people/e-${hash}`);
}
