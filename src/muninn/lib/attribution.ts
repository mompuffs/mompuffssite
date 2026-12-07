// Classifies how a visit arrived: marketing channel + source, from the landing URL's
// campaign tags and ad click ids, and the referring site. Pure and deterministic, so
// it's shared by the collector, backfills and imports. Adapted from Viewmedia's pixel.

export type Channel =
  | "paid_search"
  | "paid_social"
  | "social"
  | "email"
  | "organic_search"
  | "referral"
  | "campaign"
  | "direct";

export const CHANNEL_LABELS: Record<Channel, string> = {
  paid_search: "Paid search",
  paid_social: "Paid social",
  social: "Organic social",
  email: "Email",
  organic_search: "Organic search",
  referral: "Referral",
  campaign: "Other campaign",
  direct: "Direct",
};

export type Touch = {
  channel: Channel;
  source: string;
  medium: string;
  campaign: string;
  clickIds: Record<string, string>;
  landing: string; // path the visit landed on
  at: string; // ISO time
};

// Ad-platform click ids: Google (gclid/gbraid/wbraid/dclid), Microsoft, Meta, TikTok,
// LinkedIn, X/Twitter, Pinterest, Snapchat.
export const CLICK_ID_KEYS = ["gclid", "gbraid", "wbraid", "dclid", "msclkid", "fbclid", "ttclid", "li_fat_id", "twclid", "epik", "sccid"];
const SEARCH_CLICK_IDS = ["gclid", "gbraid", "wbraid", "dclid", "msclkid"];

const SEARCH_HOSTS = ["google.", "bing.", "yahoo.", "duckduckgo.", "ecosia.", "baidu.", "yandex.", "search.brave.", "startpage."];
const SOCIAL = [
  "facebook", "fb.com", "instagram", "meta", "twitter", "t.co", "x.com", "linkedin", "lnkd.in", "tiktok",
  "youtube", "pinterest", "reddit", "snapchat", "threads", "bsky", "mastodon", "tumblr", "quora", "nextdoor",
];
const EMAIL_HOSTS = ["mail.google.", "outlook.", "mail.yahoo.", "mail.aol.", "webmail."];

const hostOf = (url: string | null | undefined): string => {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};
const matchesAny = (value: string, list: string[]) => !!value && list.some((s) => value.includes(s));

export function extractClickIds(params: URLSearchParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of CLICK_ID_KEYS) {
    const v = params.get(k);
    if (v) out[k] = v.slice(0, 500);
  }
  return out;
}

/** referrer must already be external (the collector drops same-site referrers). */
export function deriveTouch(input: { url: URL; referrer: string | null; at?: Date }): Touch {
  const q = input.url.searchParams;
  const clickIds = extractClickIds(q);
  const utmSource = (q.get("utm_source") ?? "").toLowerCase();
  const utmMedium = (q.get("utm_medium") ?? "").toLowerCase();
  const campaign = q.get("utm_campaign") ?? "";
  const refHost = hostOf(input.referrer);

  const searchClick = SEARCH_CLICK_IDS.some((k) => clickIds[k]);
  const socialClick = Object.keys(clickIds).some((k) => !SEARCH_CLICK_IDS.includes(k));
  const paidMedium = /(^|[^a-z])(cpc|ppc|cpm|cpv|paid|display|ads?|retargeting|paidsearch|paid_search|paidsocial|paid_social)([^a-z]|$)/.test(utmMedium);
  const socialSource = matchesAny(utmSource, SOCIAL) || matchesAny(refHost, SOCIAL);

  let source = utmSource;
  if (!source) {
    if (clickIds.gclid || clickIds.gbraid || clickIds.wbraid || clickIds.dclid) source = "google";
    else if (clickIds.msclkid) source = "bing";
    else if (clickIds.fbclid) source = "facebook";
    else if (clickIds.ttclid) source = "tiktok";
    else if (clickIds.li_fat_id) source = "linkedin";
    else if (clickIds.twclid) source = "x";
    else if (clickIds.epik) source = "pinterest";
    else if (clickIds.sccid) source = "snapchat";
    else if (refHost) source = refHost;
    else source = "direct";
  }
  const medium = utmMedium || (Object.keys(clickIds).length ? "cpc" : refHost ? "referral" : "none");

  let channel: Channel;
  if (searchClick || (paidMedium && !socialSource)) channel = "paid_search";
  else if (socialClick || (paidMedium && socialSource)) channel = "paid_social";
  else if (/e-?mail|newsletter/.test(utmMedium) || /e-?mail|newsletter/.test(utmSource) || matchesAny(refHost, EMAIL_HOSTS)) channel = "email";
  else if (socialSource) channel = "social";
  else if (utmSource || campaign) channel = "campaign";
  else if (matchesAny(refHost, SEARCH_HOSTS)) channel = "organic_search";
  else if (refHost) channel = "referral";
  else channel = "direct";

  return {
    channel,
    source,
    medium,
    campaign,
    clickIds,
    landing: input.url.pathname,
    at: (input.at ?? new Date()).toISOString(),
  };
}

/** Anything but direct counts as a real marketing touch (a later direct visit doesn't erase it). */
export const isRealTouch = (t: Touch) => t.channel !== "direct";

// Map Google Analytics 4's default channel groups onto Muninn's channels (for imports).
export function channelFromGa(group: string): Channel | null {
  const g = group.toLowerCase();
  if (g === "paid search" || g === "paid shopping") return "paid_search";
  if (g === "paid social" || g === "paid video") return "paid_social";
  if (g === "organic social" || g === "organic video") return "social";
  if (g === "email") return "email";
  if (g === "organic search" || g === "organic shopping") return "organic_search";
  if (g === "referral") return "referral";
  if (g === "direct") return "direct";
  if (g === "(other)" || g === "unassigned" || g.startsWith("(")) return null;
  return "campaign"; // Display, Affiliates, Audio, SMS, Cross-network, Mobile push...
}
