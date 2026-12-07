"use server";

import { revalidatePath } from "next/cache";
import { requireSite } from "@/muninn/lib/auth";
import { BASE, sql } from "@/muninn/lib/db";
import { appUrl, buildReport, rangeFor, sendEmail } from "@/muninn/lib/reports";
import { addDays, localToday } from "@/muninn/lib/stats";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function addSubscription(_prev: string | null, form: FormData): Promise<string | null> {
  const { site: { id: siteId } } = await requireSite(undefined, "editor");
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const freqs = form.getAll("frequency").map(String).filter((f) => f === "weekly" || f === "monthly");
  if (!EMAIL_RE.test(email)) return "Enter a valid email address.";
  if (!freqs.length) return "Pick weekly, monthly, or both.";
  for (const f of freqs) {
    await sql`INSERT INTO muninn.apollo_report_subscriptions (site_id, email, frequency) VALUES (${siteId}, ${email}, ${f})
              ON CONFLICT DO NOTHING`;
  }
  revalidatePath(BASE, "layout");
  return null;
}

export async function removeSubscription(form: FormData) {
  const { site: { id: siteId } } = await requireSite(undefined, "editor");
  await sql`DELETE FROM muninn.apollo_report_subscriptions WHERE id = ${Number(form.get("id"))} AND site_id = ${siteId}`;
  revalidatePath(BASE, "layout");
}

/** Sends a report for the last 7 full days to one address, right now. */
export async function sendTestReport(_prev: string | null, form: FormData): Promise<string | null> {
  const { site } = await requireSite(undefined, "editor");
  const email = String(form.get("email") ?? "").trim();
  if (!EMAIL_RE.test(email)) return "Enter a valid email address.";
  const today = localToday(site.timezone);
  const range = rangeFor(site, addDays(today, -7), addDays(today, -1));
  try {
    const { subject, html } = await buildReport(site, range, "Test report", appUrl());
    await sendEmail(email, `[Test] ${subject}`, html);
  } catch (e) {
    return `Couldn't send: ${e instanceof Error ? e.message : String(e)}`;
  }
  return `Sent a test report to ${email}.`;
}
