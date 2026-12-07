import "server-only";
import { Pool, type PoolConfig } from "pg";
import { SITE_NAME, appUrl } from "./host";

// Muninn runs raw SQL on the site's Postgres database, in its own `muninn` schema (the
// muninn.apollo_* tables). Prisma's `db push` only manages the `public` schema, so it never
// sees or drops these tables, and Muninn never touches the site's own tables.
//
// `sql` keeps the interface Muninn was written for (Neon's): a tagged template that returns
// the rows, plus sql.query(text, params). node-postgres parses values the same way Neon does
// (bigint and numeric come back as strings, timestamps as Dates).

// Prisma-only connection options that Postgres itself would reject.
const PRISMA_ONLY = ["pgbouncer", "connection_limit", "pool_timeout", "schema", "sslmode"];

function poolConfig(): PoolConfig {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error("DATABASE_URL is not set");
  const url = new URL(raw);
  for (const p of PRISMA_ONLY) url.searchParams.delete(p);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return {
    connectionString: url.toString(),
    ssl: local ? undefined : { rejectUnauthorized: false },
    max: 3,
    idleTimeoutMillis: 10_000,
  };
}

const globalForMuninn = globalThis as unknown as { muninnPool?: Pool };
function pool(): Pool {
  if (!globalForMuninn.muninnPool) {
    globalForMuninn.muninnPool = new Pool(poolConfig());
    globalForMuninn.muninnPool.on("error", (e) => console.error("Muninn database pool:", e));
  }
  return globalForMuninn.muninnPool;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rows = Record<string, any>[];

async function run(text: string, params: unknown[]): Promise<Rows> {
  const res = await pool().query(text, params as unknown[]);
  return res.rows;
}

function sqlTag(strings: TemplateStringsArray, ...values: unknown[]): Promise<Rows> {
  let text = strings[0];
  for (let i = 1; i < strings.length; i++) text += `$${i}` + strings[i];
  return run(text, values);
}

export const sql = Object.assign(sqlTag, {
  query: (text: string, params: unknown[] = []) => run(text, params),
});

/** Muninn tracks one site: MomPuffs. Every row's site_id is this value. */
export const SITE_ID = "site";

export { BASE } from "./paths";

export type Site = {
  id: string;
  name: string; // the site's name
  domain: string; // host of the site's public address
  timezone: string; // for days, weeks and months in reports (Muninn → Settings)
  currency: string; // ISO 4217, for revenue display and defaults
  respect_dnt: boolean; // honor Do Not Track / Global Privacy Control
  enabled: boolean; // tracker added to public pages
  consent_required: boolean; // wait for muninn('consent', true) before tracking
  auto_track: string; // "all", "off" or a list: downloads forms contact scroll video
  test_mode: boolean; // browser sales are recorded as test data
  cron_key: string; // secret for /api/muninn/cron
  ga_service_account: string | null; // Google service-account JSON for GA4 imports
  reports_checked_at: string | null;
};

type SiteRow = Omit<Site, "name" | "domain">;

export function validTimezone(tz: string | null | undefined): string {
  if (!tz) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

export function siteDomain(): string {
  try {
    return new URL(appUrl()).hostname.replace(/^www\./, "");
  } catch {
    return "localhost";
  }
}

/** True once Muninn has been activated (its tables exist). */
export async function isInstalled(): Promise<boolean> {
  const [row] = await sql`SELECT to_regclass('muninn.apollo_sites') IS NOT NULL AS ok`;
  return row?.ok === true;
}

/** Muninn's settings row, created when it's activated. */
export async function getSiteRow(): Promise<SiteRow> {
  let [row] = (await sql`SELECT * FROM muninn.apollo_sites WHERE id = ${SITE_ID}`) as SiteRow[];
  if (!row) {
    [row] = (await sql`INSERT INTO muninn.apollo_sites (id) VALUES (${SITE_ID}) ON CONFLICT (id) DO UPDATE SET id = EXCLUDED.id RETURNING *`) as SiteRow[];
  }
  return row;
}

export async function getSite(): Promise<Site> {
  const row = await getSiteRow();
  return { ...row, name: SITE_NAME, domain: siteDomain(), timezone: validTimezone(row.timezone) };
}
