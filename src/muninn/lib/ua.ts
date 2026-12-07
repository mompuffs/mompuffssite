// Lightweight user-agent classification. Good enough for analytics buckets.

const BOT_RE =
  /bot|crawl|spider|slurp|facebookexternalhit|embedly|quora link|preview|headless|lighthouse|pingdom|uptime|monitor|curl|wget|python-|go-http|java\/|axios|node-fetch|httpclient|phantom|selenium|puppeteer|playwright/i;

export function isBot(ua: string): boolean {
  return !ua || BOT_RE.test(ua);
}

export function parseUA(ua: string): { browser: string; os: string; device: string } {
  let browser = "Other";
  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/.test(ua)) browser = "Opera";
  else if (/SamsungBrowser/.test(ua)) browser = "Samsung Internet";
  else if (/FBAN|FBAV|FB_IAB/.test(ua)) browser = "Facebook App";
  else if (/Instagram/.test(ua)) browser = "Instagram App";
  else if (/Firefox|FxiOS/.test(ua)) browser = "Firefox";
  else if (/Chrome|CriOS/.test(ua)) browser = "Chrome";
  else if (/Safari/.test(ua)) browser = "Safari";

  let os = "Other";
  if (/iPhone|iPad|iPod/.test(ua)) os = "iOS";
  else if (/Android/.test(ua)) os = "Android";
  else if (/Windows/.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/.test(ua)) os = "macOS";
  else if (/CrOS/.test(ua)) os = "ChromeOS";
  else if (/Linux/.test(ua)) os = "Linux";

  let device = "Desktop";
  if (/iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))) device = "Tablet";
  else if (/Mobi|iPhone|iPod|Android/.test(ua)) device = "Mobile";

  return { browser, os, device };
}
