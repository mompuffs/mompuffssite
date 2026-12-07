import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { Touch } from "./attribution";
import { sql } from "./db";

// Recording money events. Browser purchases (tracker) and server postbacks both land
// here, so dedup and attribution behave the same whichever side reports first.

export type Mode = "live" | "test";

export type ConversionInput = {
  siteId: string;
  mode: Mode;
  eventId?: string | null;
  type: string; // purchase | refund | chargeback | lead | custom
  orderId?: string | null;
  amountCents: number; // already signed (refunds negative)
  currency: string;
  visitorId?: string | null;
  sessionId?: string | null;
  emailHash?: string | null;
  products?: string[];
  origin: "browser" | "server";
  props?: Record<string, unknown> | null;
  occurredAt?: Date | null;
  /** The touch of the hit that carried this conversion (browser only). */
  currentTouch?: Touch | null;
};

export type ConversionResult = { id: number; duplicate: boolean; channel: string; attributed: boolean };

type Attribution = {
  channel: string;
  source: string | null;
  medium: string | null;
  campaign: string | null;
  first_touch: Touch | null;
  last_touch: Touch | null;
  click_ids: Record<string, string> | null;
};

const EMPTY: Attribution = {
  channel: "unattributed",
  source: null,
  medium: null,
  campaign: null,
  first_touch: null,
  last_touch: null,
  click_ids: null,
};

export const isEmailHash = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
export const hashEmail = (email: string) => createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

/** True if this visitor or email has opted out of this site. */
export async function isSuppressed(siteId: string, visitorId?: string | null, emailHash?: string | null): Promise<boolean> {
  if (!visitorId && !emailHash) return false;
  const rows = await sql`
    SELECT 1 FROM muninn.apollo_suppressions
    WHERE (site_id = ${siteId} OR site_id IS NULL)
      AND ((identifier_type = 'visitor' AND identifier_hash = ${visitorId ?? ""})
        OR (identifier_type = 'email' AND identifier_hash = ${emailHash ?? ""}))
    LIMIT 1`;
  return rows.length > 0;
}

/**
 * Who gets credit: the person's first touch, and their last real (non-direct) touch
 * across every device linked to them (by visitor id, or by hashed email).
 */
async function attribute(input: ConversionInput): Promise<Attribution> {
  const devices = (await sql`
    SELECT first_seen, first_touch, last_touch FROM muninn.apollo_visitors
    WHERE site_id = ${input.siteId}
      AND (visitor_id = ${input.visitorId ?? ""} OR (email_hash IS NOT NULL AND email_hash = ${input.emailHash ?? ""}))`) as {
    first_seen: string;
    first_touch: Touch | null;
    last_touch: Touch | null;
  }[];
  const first = [...devices].sort((a, b) => +new Date(a.first_seen) - +new Date(b.first_seen))[0]?.first_touch ?? null;
  let last: Touch | null = null;
  for (const d of devices) if (d.last_touch && (!last || d.last_touch.at > last.at)) last = d.last_touch;
  // The hit carrying the conversion counts if it's itself a campaign touch.
  const cur = input.currentTouch;
  if (cur && cur.channel !== "direct" && (!last || cur.at > last.at)) last = cur;
  const credit = last ?? first ?? (cur ? cur : null);
  if (!credit) return EMPTY;
  return {
    channel: credit.channel,
    source: credit.source,
    medium: credit.medium,
    campaign: credit.campaign || null,
    first_touch: first ?? credit,
    last_touch: credit,
    click_ids: Object.keys(credit.clickIds ?? {}).length ? credit.clickIds : null,
  };
}

/** Records one money event. Idempotent on event_id; purchases also dedupe on order_id. */
export async function recordConversion(input: ConversionInput): Promise<ConversionResult> {
  // The same event_id twice is a replay, unless the other side (website vs server) sent it:
  // then both describe one conversion (e.g. a lead) and are merged like an order.
  let twin: Existing | null = null;
  if (input.eventId) {
    const [seen] = (await sql`
      SELECT id, origin, channel FROM muninn.apollo_conversions
      WHERE site_id = ${input.siteId} AND mode = ${input.mode} AND event_id = ${input.eventId}`) as Existing[];
    if (seen && seen.origin === input.origin) {
      return { id: seen.id, duplicate: true, channel: seen.channel, attributed: seen.channel !== "unattributed" };
    }
    twin = seen ?? null;
  }

  // A device that already identified carries its person's email to the sale.
  if (input.visitorId && !input.emailHash) {
    const [v] = (await sql`
      SELECT email_hash FROM muninn.apollo_visitors WHERE site_id = ${input.siteId} AND visitor_id = ${input.visitorId}`) as { email_hash: string | null }[];
    if (v?.email_hash) input.emailHash = v.email_hash;
  }

  // Opted-out people still count toward totals, but nothing links the sale to them.
  const suppressed = await isSuppressed(input.siteId, input.visitorId, input.emailHash);
  const person = suppressed ? { visitorId: null, sessionId: null, emailHash: null } : input;

  let attr: Attribution;
  const reversal = input.type === "refund" || input.type === "chargeback";
  if (reversal && input.orderId) {
    // Refunds inherit the original sale's credit, so revenue by channel nets out correctly.
    const [orig] = (await sql`
      SELECT channel, source, medium, campaign, first_touch, last_touch, click_ids, visitor_id, email_hash, products
      FROM muninn.apollo_conversions WHERE site_id = ${input.siteId} AND mode = ${input.mode}
        AND order_id = ${input.orderId} AND type = 'purchase'`) as (Attribution & {
      visitor_id: string | null;
      email_hash: string | null;
      products: string[] | null;
    })[];
    attr = orig ?? EMPTY;
    // Refunds also inherit the order's products, so every report nets out.
    if (orig && !input.products?.length && orig.products) input.products = orig.products;
    if (orig && !suppressed) {
      person.visitorId ??= orig.visitor_id;
      person.emailHash ??= orig.email_hash;
    }
  } else {
    attr = suppressed ? EMPTY : await attribute(input);
  }

  const row = {
    eventId: input.eventId ?? null,
    orderId: input.orderId ?? null,
    products: input.products?.length ? input.products.slice(0, 50).map((p) => p.slice(0, 120)) : null,
    props: input.props ? JSON.stringify(input.props).slice(0, 4000) : null,
    occurredAt: input.occurredAt ?? new Date(),
  };

  if (twin) return mergeInto(twin, input, person, attr, row);

  // A purchase reported by both the browser and the server is one order: the server's
  // amount wins, the browser's visitor (and so its attribution) fills in what's missing.
  if (input.type === "purchase" && row.orderId) {
    const merged = await mergeOrder(input, person, attr, row);
    if (merged) return merged;
  }

  const inserted = (await sql`
    INSERT INTO muninn.apollo_conversions (
      site_id, mode, event_id, type, order_id, amount_cents, currency, visitor_id, session_id, email_hash,
      channel, source, medium, campaign, first_touch, last_touch, click_ids, products, origin, props, occurred_at
    ) VALUES (
      ${input.siteId}, ${input.mode}, ${row.eventId}, ${input.type.slice(0, 60)}, ${row.orderId}, ${Math.round(input.amountCents)},
      ${input.currency}, ${person.visitorId ?? null}, ${person.sessionId ?? null}, ${person.emailHash ?? null},
      ${attr.channel}, ${attr.source}, ${attr.medium}, ${attr.campaign},
      ${attr.first_touch ? JSON.stringify(attr.first_touch) : null}::jsonb, ${attr.last_touch ? JSON.stringify(attr.last_touch) : null}::jsonb,
      ${attr.click_ids ? JSON.stringify(attr.click_ids) : null}::jsonb, ${row.products}, ${input.origin},
      ${row.props}::jsonb, ${row.occurredAt}
    )
    ON CONFLICT DO NOTHING
    RETURNING id`) as { id: number }[];
  if (inserted[0]) return { id: inserted[0].id, duplicate: false, channel: attr.channel, attributed: attr.channel !== "unattributed" };

  // Lost a race with a concurrent report of the same event/order.
  if (input.type === "purchase" && row.orderId) {
    const merged = await mergeOrder(input, person, attr, row);
    if (merged) return merged;
  }
  return { id: 0, duplicate: true, channel: attr.channel, attributed: attr.channel !== "unattributed" };
}

type Existing = { id: number; origin: string; channel: string };
type Person = { visitorId?: string | null; sessionId?: string | null; emailHash?: string | null };
type RowExtras = { eventId: string | null; orderId: string | null; products: string[] | null };

async function mergeOrder(input: ConversionInput, person: Person, attr: Attribution, row: RowExtras): Promise<ConversionResult | null> {
  const [existing] = (await sql`
    SELECT id, origin, channel FROM muninn.apollo_conversions
    WHERE site_id = ${input.siteId} AND mode = ${input.mode} AND order_id = ${row.orderId} AND type = 'purchase'`) as Existing[];
  return existing ? mergeInto(existing, input, person, attr, row) : null;
}

/**
 * Folds a second report of the same conversion into the first: the server's amount wins,
 * and whichever side knows the visitor (usually the website) supplies the attribution.
 */
async function mergeInto(existing: Existing, input: ConversionInput, person: Person, attr: Attribution, row: RowExtras): Promise<ConversionResult> {
  const fromServer = input.origin === "server";
  const betterCredit = existing.channel === "unattributed" && attr.channel !== "unattributed";
  await sql`
    UPDATE muninn.apollo_conversions SET
      amount_cents = CASE WHEN ${fromServer} THEN ${Math.round(input.amountCents)} ELSE amount_cents END,
      currency     = CASE WHEN ${fromServer} THEN ${input.currency} ELSE currency END,
      origin       = CASE WHEN ${fromServer} THEN 'server' ELSE origin END,
      event_id     = coalesce(event_id, ${row.eventId}),
      order_id     = coalesce(order_id, ${row.orderId}),
      products     = coalesce(products, ${row.products}),
      visitor_id   = coalesce(visitor_id, ${person.visitorId ?? null}),
      session_id   = coalesce(session_id, ${person.sessionId ?? null}),
      email_hash   = coalesce(email_hash, ${person.emailHash ?? null}),
      channel      = CASE WHEN ${betterCredit} THEN ${attr.channel} ELSE channel END,
      source       = CASE WHEN ${betterCredit} THEN ${attr.source} ELSE source END,
      medium       = CASE WHEN ${betterCredit} THEN ${attr.medium} ELSE medium END,
      campaign     = CASE WHEN ${betterCredit} THEN ${attr.campaign} ELSE campaign END,
      first_touch  = CASE WHEN ${betterCredit} THEN ${attr.first_touch ? JSON.stringify(attr.first_touch) : null}::jsonb ELSE first_touch END,
      last_touch   = CASE WHEN ${betterCredit} THEN ${attr.last_touch ? JSON.stringify(attr.last_touch) : null}::jsonb ELSE last_touch END,
      click_ids    = CASE WHEN ${betterCredit} THEN ${attr.click_ids ? JSON.stringify(attr.click_ids) : null}::jsonb ELSE click_ids END
    WHERE id = ${existing.id}`;
  const channel = betterCredit ? attr.channel : existing.channel;
  // Same side reporting the same order twice is a duplicate; the other side is a merge.
  return { id: existing.id, duplicate: existing.origin === input.origin && !fromServer, channel, attributed: channel !== "unattributed" };
}

/** Links a visitor's device to a hashed email (cross-device stitching). */
export async function identify(siteId: string, visitorId: string, emailHash: string): Promise<void> {
  await sql`
    INSERT INTO muninn.apollo_visitors (site_id, visitor_id, email_hash) VALUES (${siteId}, ${visitorId}, ${emailHash})
    ON CONFLICT (site_id, visitor_id) DO UPDATE SET email_hash = EXCLUDED.email_hash, last_seen = now()`;
  // Earlier anonymous sales from this device now belong to the person.
  await sql`UPDATE muninn.apollo_conversions SET email_hash = ${emailHash} WHERE site_id = ${siteId} AND visitor_id = ${visitorId} AND email_hash IS NULL`;
}

// ---------- Server keys ----------

export type SiteKey = { id: number; mode: Mode; last4: string; label: string; created_at: string; last_used_at: string | null; revoked_at: string | null };

const keyHash = (secret: string) => createHash("sha256").update(secret).digest("hex");

/** Creates a key and returns its plaintext, which is never stored or shown again. */
export async function createSiteKey(siteId: string, mode: Mode, label: string, userId: string): Promise<string> {
  const secret = `sk_${mode}_${randomBytes(24).toString("base64url")}`;
  await sql`
    INSERT INTO muninn.apollo_site_keys (site_id, mode, secret_hash, last4, label, created_by)
    VALUES (${siteId}, ${mode}, ${keyHash(secret)}, ${secret.slice(-4)}, ${label.slice(0, 60)}, ${userId})`;
  return secret;
}

/** Resolves an Authorization bearer secret to its site and mode. */
export async function resolveSiteKey(secret: string): Promise<{ siteId: string; mode: Mode } | null> {
  if (!/^sk_(live|test)_[A-Za-z0-9_-]{20,}$/.test(secret)) return null;
  const [row] = (await sql`
    UPDATE muninn.apollo_site_keys SET last_used_at = now()
    WHERE secret_hash = ${keyHash(secret)} AND revoked_at IS NULL
    RETURNING site_id, mode`) as { site_id: string; mode: Mode }[];
  return row ? { siteId: row.site_id, mode: row.mode } : null;
}

export async function listSiteKeys(siteId: string): Promise<SiteKey[]> {
  return (await sql`
    SELECT id, mode, last4, label, created_at, last_used_at, revoked_at FROM muninn.apollo_site_keys
    WHERE site_id = ${siteId} ORDER BY revoked_at IS NOT NULL, created_at DESC`) as SiteKey[];
}
