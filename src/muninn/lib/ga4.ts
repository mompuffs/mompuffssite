import "server-only";
import { createSign } from "node:crypto";

// Minimal Google Analytics 4 Data API client using a service-account key: the JSON key file
// pasted into Muninn Settings, or the GA_SERVICE_ACCOUNT_JSON environment variable.

let keyJson: string | null = null;

/** Sets the key saved in Muninn Settings (call before using the client). */
export function setServiceAccount(json: string | null) {
  if (json !== keyJson) {
    keyJson = json;
    cached = null;
  }
}

type ServiceAccount = { client_email: string; private_key: string; token_uri?: string };

function serviceAccount(): ServiceAccount {
  const raw = keyJson || process.env.GA_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("Add a Google service-account key under Import from Google Analytics first.");
  let sa: ServiceAccount;
  try {
    sa = JSON.parse(raw);
  } catch {
    throw new Error("The service-account key isn't valid JSON. Paste the whole key file.");
  }
  if (!sa.client_email || !sa.private_key) throw new Error("The service-account key is missing client_email or private_key.");
  return sa;
}

export function serviceAccountEmail(): string | null {
  try {
    return serviceAccount().client_email;
  } catch {
    return null;
  }
}

let cached: { token: string; exp: number } | null = null;

async function accessToken(): Promise<string> {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  const sa = serviceAccount();
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/analytics.readonly",
    aud: sa.token_uri ?? "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key, "base64url");
  const res = await fetch(sa.token_uri ?? "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${signature}`,
    }),
  });
  if (!res.ok) throw new Error(`Google sign-in failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: json.access_token, exp: Date.now() + json.expires_in * 1000 };
  return json.access_token;
}

export type ReportRow = { dims: string[]; metrics: number[] };

/** Runs a GA4 report over a date range, following pagination. */
export async function runReport(
  propertyId: string,
  startDate: string,
  endDate: string,
  dimensions: string[],
  metrics: string[],
): Promise<ReportRow[]> {
  const token = await accessToken();
  const rows: ReportRow[] = [];
  const limit = 100_000;
  for (let offset = 0; ; offset += limit) {
    const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        dateRanges: [{ startDate, endDate }],
        dimensions: dimensions.map((name) => ({ name })),
        metrics: metrics.map((name) => ({ name })),
        limit,
        offset,
        keepEmptyRows: false,
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      if (res.status === 403) {
        throw new Error(
          `Google denied access to property ${propertyId}. Add ${serviceAccountEmail()} as a Viewer in GA4 (Admin → Property access management), and make sure the Google Analytics Data API is enabled in your Cloud project.`,
        );
      }
      throw new Error(`GA4 API error (${res.status}): ${body.slice(0, 300)}`);
    }
    const json = (await res.json()) as {
      rows?: { dimensionValues: { value: string }[]; metricValues: { value: string }[] }[];
      rowCount?: number;
    };
    for (const r of json.rows ?? []) {
      rows.push({ dims: r.dimensionValues.map((d) => d.value), metrics: r.metricValues.map((m) => Number(m.value)) });
    }
    if (!json.rowCount || offset + limit >= json.rowCount) break;
  }
  return rows;
}
