import { getSiteRow } from "@/muninn/lib/db";
import { TRACKER } from "@/muninn/lib/tracker-source";

// GET /api/muninn/a.js: the tracker with this site's settings. Empty while tracking
// is switched off in Muninn's Settings. Cached briefly, so settings changes reach visitors
// within a few minutes.
export async function GET() {
  // Before Muninn is activated (no tables yet), or if the database is unreachable, serve an
  // empty script: the site's pages must never break because of analytics.
  const site = await getSiteRow().catch(() => null);
  if (!site) {
    return new Response("/* Muninn isn't active. */\n", {
      headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "public, max-age=300" },
    });
  }
  const config = {
    consent: site.consent_required,
    test: site.test_mode,
    auto: site.auto_track,
    local: process.env.NODE_ENV === "development",
  };
  const body = site.enabled
    ? TRACKER.replace("__MUNINN_CONFIG__", JSON.stringify(config))
    : "/* Muninn tracking is switched off. */\n";
  return new Response(body, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
    },
  });
}
