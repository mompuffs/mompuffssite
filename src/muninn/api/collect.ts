import { deriveTouch, isRealTouch } from "@/muninn/lib/attribution";
import { SITE_ID, getSiteRow, sql } from "@/muninn/lib/db";
import { maybeSendReports } from "@/muninn/lib/reports";
import { identify, isEmailHash, isSuppressed, recordConversion } from "@/muninn/lib/revenue";
import { isBot, parseUA } from "@/muninn/lib/ua";

// POST /api/muninn/collect: one hit from the tracker on this site's public pages.

// Server-set visitor cookie. The tracker and the site share an origin, so this is a
// first-party cookie that browsers keep much longer than cookies set by JavaScript
// (Safari caps those at 7 days).
const SERVER_VID = "_mun_sv";
const SERVER_VID_MAX_AGE = 400 * 24 * 3600;

type SiteConfig = { respectDnt: boolean; currency: string; enabled: boolean };

// Cache the settings briefly so each hit doesn't need an extra query.
let siteCache: { site: SiteConfig; at: number } | null = null;
async function siteConfig(): Promise<SiteConfig> {
  if (siteCache && Date.now() - siteCache.at < 60_000) return siteCache.site;
  const row = await getSiteRow();
  const site = { respectDnt: row.respect_dnt, currency: row.currency, enabled: row.enabled };
  siteCache = { site, at: Date.now() };
  return site;
}

function hostMatches(host: string, domain: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  const d = domain.toLowerCase().replace(/^www\./, "");
  return !!d && (h === d || h.endsWith("." + d));
}

const str = (v: unknown, max: number) =>
  typeof v === "string" && v.length > 0 ? v.slice(0, max) : null;

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, v] = part.trim().split("=");
    if (k === name) return v && /^[A-Za-z0-9._-]{8,64}$/.test(v) ? v : null;
  }
  return null;
}

const decode = (v: string | null) => {
  if (!v) return null;
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
};

export async function POST(req: Request) {
  const headers = { "Cache-Control": "no-store" };
  const ok = (extra: Record<string, string> = {}) => new Response(null, { status: 202, headers: { ...headers, ...extra } });

  const ua = req.headers.get("user-agent") ?? "";
  if (isBot(ua)) return ok();

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return new Response("bad json", { status: 400, headers });
  }

  const siteId = SITE_ID;
  const name = str(body.n, 120);
  const bodyVid = str(body.v, 64);
  const sessionId = str(body.sid, 64);
  const rawUrl = str(body.u, 2000);
  if (body.s !== SITE_ID || !name || !bodyVid || !sessionId || !rawUrl) {
    return new Response("missing fields", { status: 400, headers });
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return new Response("bad url", { status: 400, headers });
  }

  // Only hits from this site's own pages count.
  const requestHost = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(":")[0].toLowerCase();
  const site = await siteConfig().catch(() => null); // null: not activated yet
  if (!site || !site.enabled || !hostMatches(url.hostname, requestHost)) return ok();

  // Send any email reports that are due (checked at most once an hour), after answering.
  void maybeSendReports().catch((e) => console.error("Muninn reports:", e));

  // Visitor id: the server cookie wins when present (it outlives the JS cookie).
  const serverVid = readCookie(req, SERVER_VID);
  const visitorId = serverVid ?? bodyVid;
  const secure = (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "")) === "https";
  const setCookie: Record<string, string> = serverVid
    ? {}
    : { "Set-Cookie": `${SERVER_VID}=${visitorId}; Path=/; Max-Age=${SERVER_VID_MAX_AGE}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}` };

  // Visitor opted out (muninn('optout')): remember it, record nothing.
  if (name === "_optout") {
    await sql`
      INSERT INTO muninn.apollo_suppressions (site_id, identifier_type, identifier_hash, source)
      VALUES (${siteId}, 'visitor', ${visitorId}, 'visitor') ON CONFLICT DO NOTHING`;
    return ok(setCookie);
  }
  // Honor Do Not Track / Global Privacy Control when the site asks us to.
  if (site.respectDnt && (body.gpc === true || req.headers.get("sec-gpc") === "1" || req.headers.get("dnt") === "1")) {
    return ok();
  }

  if (await isSuppressed(siteId, visitorId)) return ok();

  // muninn('identify', email): the tracker sends only a SHA-256 hash of the address.
  if (name === "_identify") {
    const eh = typeof body.eh === "string" ? body.eh.toLowerCase() : "";
    if (!isEmailHash(eh)) return ok(setCookie);
    if (await isSuppressed(siteId, null, eh)) {
      // This person opted out by email: block the device they just identified on too.
      await sql`
        INSERT INTO muninn.apollo_suppressions (site_id, identifier_type, identifier_hash, source)
        VALUES (${siteId}, 'visitor', ${visitorId}, 'admin') ON CONFLICT DO NOTHING`;
      return ok(setCookie);
    }
    await identify(siteId, visitorId, eh);
    return ok(setCookie);
  }

  let referrer: string | null = null;
  let referrerHost: string | null = null;
  const rawRef = str(body.r, 2000);
  if (rawRef) {
    try {
      const r = new URL(rawRef);
      if (!hostMatches(r.hostname, requestHost)) {
        referrer = rawRef;
        referrerHost = r.hostname.replace(/^www\./, "");
      }
    } catch {}
  }

  // Attribution: classify the hit that starts a visit, or any hit carrying campaign info.
  const touch = deriveTouch({ url, referrer });
  const newSession = body.ns === true;
  const stampTouch = newSession || isRealTouch(touch);
  const clickIds = Object.keys(touch.clickIds).length ? JSON.stringify(touch.clickIds) : null;

  const q = url.searchParams;
  const { browser, os, device } = parseUA(ua);
  const h = req.headers;
  const duration = typeof body.d === "number" ? Math.max(0, Math.round(body.d)) : null;
  const scroll = typeof body.sd === "number" ? Math.max(0, Math.min(100, Math.round(body.sd))) : null;
  const props =
    body.p && typeof body.p === "object" ? JSON.stringify(body.p).slice(0, 4000) : null;

  await sql`
    INSERT INTO muninn.apollo_events (
      site_id, name, visitor_id, session_id, new_visitor, hostname, path, title,
      referrer, referrer_host, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
      country, region, city, browser, os, device, screen_w, language, duration_ms, props,
      channel, click_ids, scroll_pct
    ) VALUES (
      ${siteId}, ${name}, ${visitorId}, ${sessionId}, ${body.nv === true && !serverVid}, ${url.hostname},
      ${url.pathname.slice(0, 1000)}, ${str(body.t, 300)},
      ${referrer}, ${referrerHost},
      ${str(q.get("utm_source"), 200)}, ${str(q.get("utm_medium"), 200)},
      ${str(q.get("utm_campaign"), 200)}, ${str(q.get("utm_term"), 200)},
      ${str(q.get("utm_content"), 200)},
      ${h.get("x-vercel-ip-country") ?? h.get("cf-ipcountry")}, ${decode(h.get("x-vercel-ip-country-region"))},
      ${decode(h.get("x-vercel-ip-city"))},
      ${browser}, ${os}, ${device},
      ${typeof body.w === "number" ? Math.round(body.w) : null}, ${str(body.l, 20)},
      ${duration}, ${props},
      ${stampTouch ? touch.channel : null}, ${clickIds}, ${scroll}
    )`;

  // First touch is set once; last touch only moves on a real (non-direct) touch.
  if (name !== "engagement") {
    const t = JSON.stringify(touch);
    const real = isRealTouch(touch);
    await sql`
      INSERT INTO muninn.apollo_visitors (site_id, visitor_id, first_touch, last_touch, hits)
      VALUES (${siteId}, ${visitorId}, ${t}::jsonb, ${real ? t : null}::jsonb, 1)
      ON CONFLICT (site_id, visitor_id) DO UPDATE SET
        last_seen = now(),
        hits = apollo_visitors.hits + 1,
        first_touch = coalesce(apollo_visitors.first_touch, EXCLUDED.first_touch),
        last_touch = CASE WHEN ${real} THEN EXCLUDED.first_touch ELSE apollo_visitors.last_touch END`;
  }

  // Money: muninn('purchase', …) or any event with a revenue value.
  const cv = body.cv && typeof body.cv === "object" ? (body.cv as Record<string, unknown>) : null;
  if (cv) {
    const amount = Number(cv.amount);
    if (Number.isFinite(amount) && amount >= 0 && amount < 1e9) {
      const currency = typeof cv.currency === "string" && /^[A-Za-z]{3}$/.test(cv.currency) ? cv.currency.toUpperCase() : site.currency;
      const products = Array.isArray(cv.products) ? cv.products.filter((p): p is string => typeof p === "string") : [];
      await recordConversion({
        siteId,
        mode: body.md === "test" ? "test" : "live",
        type: (str(cv.type, 60) ?? "conversion").toLowerCase(), // same casing as server reports
        orderId: str(cv.order_id, 200),
        eventId: str(cv.event_id, 200),
        amountCents: Math.round(amount * 100),
        currency,
        visitorId,
        sessionId,
        products,
        origin: "browser",
        props: body.p && typeof body.p === "object" ? (body.p as Record<string, unknown>) : null,
        currentTouch: touch,
      });
    }
  }

  return ok(setCookie);
}
