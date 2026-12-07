import "server-only";
import { Resend } from "resend";

// What Muninn needs from the site it runs on (in Volund these came from the core):
// the site's name and address, and a way to send email.

export const SITE_NAME = "MomPuffs";

export function appUrl(): string {
  return (process.env.NEXTAUTH_URL || "https://www.mompuffs.com").replace(/\/+$/, "");
}

export function emailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY;
}

const FROM = process.env.RESEND_FROM_EMAIL || "MomPuffs <onboarding@resend.dev>";

export async function sendEmail(msg: { to: string; subject: string; html: string; text?: string }): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("Email isn't set up: RESEND_API_KEY is missing.");
  const { error } = await new Resend(key).emails.send({ from: FROM, ...msg });
  if (error) throw new Error(`Resend rejected the email: ${error.message}`);
}
