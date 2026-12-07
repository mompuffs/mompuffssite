import { sql } from "@/muninn/lib/db";
import { hashEmail, isEmailHash, recordConversion, resolveSiteKey } from "@/muninn/lib/revenue";

/*
  Server-to-server conversions: a site's backend (checkout, Stripe webhook, CRM) reports
  purchases, refunds, chargebacks and offline sales here. Authenticated with a site secret
  (Authorization: Bearer sk_live_… / sk_test_…), which also fixes the site and mode.

  POST /api/muninn/postback
  {
    "event_id": "evt_123",          required, unique per event (e.g. the Stripe event id)
    "type": "purchase",             purchase | refund | chargeback | lead | any custom name
    "order_id": "order_987",        links refunds to their purchase; dedups with the browser
    "amount": 4999,                 integer minor units (cents), never negative
    "currency": "USD",              optional, defaults to the site's currency
    "visitor_id": "…",              optional: the _mun_v cookie, for exact attribution
    "email" | "customer_email_hash" optional: stitches the sale to the person (email is hashed here)
    "products": ["soul-blueprint"], optional
    "occurred_at": "2026-09-24T14:03:22Z",
    "metadata": {}
  }
  Responses: 200 {ok, id, attributed, channel} | 200 {ok, duplicate: true} | 401 | 422 (don't retry) | 5xx (retry)
*/

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export async function POST(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const key = await resolveSiteKey(auth.startsWith("Bearer ") ? auth.slice(7).trim() : "");
  if (!key) return json({ error: "unauthorized" }, 401);

  let b: Record<string, unknown>;
  try {
    b = await req.json();
  } catch {
    return json({ error: "invalid json" }, 422);
  }

  const eventId = typeof b.event_id === "string" ? b.event_id.slice(0, 200) : "";
  const type = (typeof b.type === "string" ? b.type : "purchase").toLowerCase().slice(0, 60);
  const amount = Number(b.amount ?? 0);
  if (!eventId) return json({ error: "event_id is required (use a unique id per event, e.g. the Stripe event id)" }, 422);
  if (!Number.isInteger(amount) || amount < 0 || amount > 1e12) {
    return json({ error: "amount must be a non-negative integer in minor units (cents)" }, 422);
  }
  if ((type === "refund" || type === "chargeback") && !b.order_id) {
    return json({ error: "refunds and chargebacks need the order_id of the original purchase" }, 422);
  }


  const [site] = (await sql`SELECT currency FROM muninn.apollo_sites WHERE id = ${key.siteId}`) as { currency: string }[];
  const currency =
    typeof b.currency === "string" && /^[A-Za-z]{3}$/.test(b.currency) ? b.currency.toUpperCase() : site?.currency ?? "USD";
  let emailHash: string | null = null;
  if (isEmailHash(b.customer_email_hash)) emailHash = b.customer_email_hash;
  else if (typeof b.email === "string" && b.email.includes("@")) emailHash = hashEmail(b.email);
  const occurred = typeof b.occurred_at === "string" ? new Date(b.occurred_at) : null;
  const products = (Array.isArray(b.products) ? b.products : Array.isArray(b.product_slugs) ? b.product_slugs : []).map(String);

  const result = await recordConversion({
    siteId: key.siteId,
    mode: key.mode,
    eventId,
    type,
    orderId: b.order_id == null ? null : String(b.order_id).slice(0, 200),
    amountCents: type === "refund" || type === "chargeback" ? -amount : amount,
    currency,
    visitorId: typeof b.visitor_id === "string" ? b.visitor_id.slice(0, 64) : null,
    emailHash,
    products,
    origin: "server",
    props: b.metadata && typeof b.metadata === "object" ? (b.metadata as Record<string, unknown>) : null,
    occurredAt: occurred && !isNaN(+occurred) ? occurred : null,
  });

  if (result.duplicate) return json({ ok: true, duplicate: true, id: result.id });
  return json({ ok: true, id: result.id, mode: key.mode, attributed: result.attributed, channel: result.channel });
}
