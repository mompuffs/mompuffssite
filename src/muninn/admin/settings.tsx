import { ImportPanel } from "@/muninn/components/ImportPanel";
import { AddSubscriptionForm, TestReportForm } from "@/muninn/components/ReportForms";
import { CodeBlock, CreateKeyForm } from "@/muninn/components/SalesPanel";
import { Shell } from "@/muninn/components/Shell";
import { GaKeyForm, SuppressForm, TrackingForm } from "@/muninn/components/TrackingPanel";
import { emailConfigured } from "@/muninn/lib/host";
import { requireSite } from "@/muninn/lib/auth";
import { sql } from "@/muninn/lib/db";
import { serviceAccountEmail, setServiceAccount } from "@/muninn/lib/ga4";
import { IMPORT_STEPS, importEndDate, importedRange, latestImport } from "@/muninn/lib/importer";
import { formatMoney } from "@/muninn/lib/money";
import { appUrl, getSubscriptions } from "@/muninn/lib/reports";
import { listSiteKeys } from "@/muninn/lib/revenue";
import { addDays } from "@/muninn/lib/stats";
import { addSubscription, removeSubscription, sendTestReport } from "./report-actions";
import { clearTestData, createKey, revokeKey, setCurrency, setTimezone } from "./sales-actions";
import { removeSuppression, rotateCronKey, saveGaKey, saveTracking, suppressEmail } from "./tracking-actions";

export const title = "Settings · Muninn";

const TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  "UTC",
];

const WEBSITE_CODE = `muninn('purchase', { amount: 49.99, order_id: 'ORDER-1234', products: ['gift-box'], email: 'buyer@example.com' })

// Optional extras
muninn('identify', 'buyer@example.com')   // link this device to a person (hashed in the browser)
muninn('event', 'Lead', { revenue: 25, event_id: 'lead-881' })  // any event can carry a value
// If your server also reports this lead, send the same event_id from both sides: it counts once.`;

function serverCode(origin: string, currency: string): string {
  return `curl -X POST ${origin}/api/muninn/postback \\
  -H "Authorization: Bearer sk_test_..." \\
  -H "Content-Type: application/json" \\
  -d '{"event_id":"evt_123","type":"purchase","order_id":"ORDER-1234","amount":4999,
       "currency":"${currency}","email":"buyer@example.com","products":["gift-box"]}'

# Refund part or all of it later (same order_id, new event_id):
  -d '{"event_id":"evt_124","type":"refund","order_id":"ORDER-1234","amount":4999}'`;
}

export default async function SiteSettingsPage() {
  const { site, user, role } = await requireSite(undefined, "editor");
  setServiceAccount(site.ga_service_account);

  const origin = appUrl();
  const [[{ n }], subs, lastImport, imported, importEnd, optouts, keys, recent] = await Promise.all([
    sql`SELECT count(*) AS n FROM muninn.apollo_events WHERE site_id = ${site.id}` as unknown as Promise<{ n: string }[]>,
    getSubscriptions(site.id),
    latestImport(site.id),
    importedRange(site.id),
    importEndDate(site),
    sql`SELECT id, identifier_type, source, created_at FROM muninn.apollo_suppressions WHERE site_id = ${site.id} ORDER BY created_at DESC` as unknown as Promise<
      { id: number; identifier_type: "visitor" | "email"; source: string; created_at: string }[]
    >,
    listSiteKeys(site.id),
    sql`SELECT id, occurred_at, mode, type, order_id, amount_cents, currency, channel, origin FROM muninn.apollo_conversions
        WHERE site_id = ${site.id} ORDER BY id DESC LIMIT 15` as unknown as Promise<
      { id: number; occurred_at: string; mode: string; type: string; order_id: string | null; amount_cents: string; currency: string; channel: string; origin: string }[]
    >,
  ]);
  const shortDate = (d: string) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const cronUrl = `${origin}/api/muninn/cron?key=${site.cron_key}`;

  return (
    <Shell site={site} canEdit={role === "admin"}>
      <div className="space-y-8">
        <section className="card space-y-4 p-6">
          <div>
            <h2 className="text-lg font-semibold">Tracking</h2>
            <p className="text-sm">
              Status:{" "}
              {!site.enabled ? (
                <span className="text-down">switched off</span>
              ) : Number(n) > 0 ? (
                <span className="text-up">receiving data ({Number(n).toLocaleString()} events so far)</span>
              ) : (
                <span className="text-muted">on, waiting for the first visit to a public page…</span>
              )}
            </p>
          </div>
          <TrackingForm
            action={saveTracking}
            enabled={site.enabled}
            consentRequired={site.consent_required}
            testMode={site.test_mode}
            respectDnt={site.respect_dnt}
            auto={site.auto_track}
          />
          <details className="border-t border-border pt-4 text-sm">
            <summary className="cursor-pointer font-medium">Custom events, cookie consent and options</summary>
            <div className="mt-3 space-y-3 text-muted">
              <p>Track a custom event (button click, signup, purchase) from JavaScript on your pages:</p>
              <pre className="overflow-x-auto rounded-lg bg-canvas p-3 font-mono text-xs">{`muninn('event', 'Signup', { plan: 'pro' })`}</pre>
              <p>
                Muninn uses first-party cookies (<code>_mun_v</code> visitor, <code>_mun_s</code> session, and <code>_mun_sv</code>{" "}
                set by the server). With &quot;Wait for cookie consent&quot; on, call <code>muninn(&apos;consent&apos;, true)</code> when the
                visitor accepts. Nothing is tracked until then.
              </p>
              <p>
                Skip one link or form with a <code>data-muninn-ignore</code> attribute, and give a form or video a clearer name with{" "}
                <code>data-muninn-name=&quot;Newsletter signup&quot;</code>.
              </p>
            </div>
          </details>
        </section>

        <section className="card space-y-5 p-6">
          <div>
            <h2 className="text-lg font-semibold">Sales tracking</h2>
            <p className="text-sm text-muted">
              Record purchases from the website, from a server, or both. The same <code>order_id</code> from both sides counts once: the
              server&apos;s amount wins, and the website supplies which ad or link brought the buyer.
            </p>
          </div>

          <form action={setCurrency} className="flex flex-wrap items-center gap-2 text-sm">
            <label htmlFor="currency">Reporting currency</label>
            <select id="currency" name="currency" defaultValue={site.currency} className="input w-auto">
              {["USD", "CAD", "EUR", "GBP", "AUD", "NZD", "MXN", "JPY", "INR", "BRL", "CHF", "SEK"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <button className="btn">Save</button>
          </form>

          <div className="space-y-2">
            <h3 className="font-medium">1. From the website</h3>
            <p className="text-sm text-muted">On the order confirmation page, after the page has loaded:</p>
            <CodeBlock code={WEBSITE_CODE} />
          </div>

          <div className="space-y-2">
            <h3 className="font-medium">2. From a server (recommended for real money)</h3>
            <p className="text-sm text-muted">
              Server reports can&apos;t be stopped by ad blockers and can include refunds. Send them from your checkout or payment
              webhook (e.g. Stripe&apos;s <code>checkout.session.completed</code> and <code>charge.refunded</code>). Amounts are in cents.
            </p>
            <CodeBlock code={serverCode(origin, site.currency)} />
            <p className="text-xs text-muted">
              Pass the visitor&apos;s <code>_mun_v</code> cookie as <code>&quot;visitor_id&quot;</code> for exact attribution, or an email
              (hashed on arrival) to match the person across devices. Replays with the same <code>event_id</code> are ignored, so
              retries are safe.
            </p>
          </div>

          <div className="space-y-2">
            <h3 className="font-medium">Server keys</h3>
            {keys.length > 0 && (
              <ul className="divide-y divide-border rounded-lg border border-border text-sm">
                {keys.map((k) => (
                  <li key={k.id} className={`flex flex-wrap items-center gap-3 px-3 py-2 ${k.revoked_at ? "opacity-50" : ""}`}>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${k.mode === "live" ? "bg-accent-soft text-accent" : "bg-canvas text-muted"}`}>
                      {k.mode}
                    </span>
                    <code className="text-xs">sk_{k.mode}_…{k.last4}</code>
                    <span className="flex-1 text-muted">{k.label}</span>
                    <span className="text-xs text-muted">
                      {k.revoked_at ? `revoked ${shortDate(k.revoked_at)}` : k.last_used_at ? `last used ${shortDate(k.last_used_at)}` : "never used"}
                    </span>
                    {!k.revoked_at && (
                      <form action={revokeKey}>
                        <input type="hidden" name="id" value={k.id} />
                        <button className="text-xs text-muted hover:text-down">Revoke</button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <CreateKeyForm siteId={site.id} action={createKey} />
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">Recent sales & conversions</h3>
              <div className="flex flex-wrap gap-2 text-sm">
                {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a file download, not a page */}
                <a href="/api/muninn/export?kind=conversions" className="btn">Export conversions CSV</a>
                {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a file download, not a page */}
                <a href="/api/muninn/export?kind=audience" className="btn" title="Hashed emails for ad-platform custom audiences">
                  Export audience CSV
                </a>
              </div>
            </div>
            {recent.length === 0 ? (
              <p className="text-sm text-muted">Nothing recorded yet.</p>
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border text-sm">
                {recent.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-3 px-3 py-1.5">
                    <span className="w-16 text-muted">{shortDate(c.occurred_at)}</span>
                    {c.mode === "test" && <span className="rounded bg-canvas px-1.5 text-xs text-muted">test</span>}
                    <span className="capitalize">{c.type}</span>
                    <span className="font-mono text-xs text-muted">{c.order_id ?? ""}</span>
                    <span className="flex-1 text-xs text-muted">
                      {c.origin === "server" ? "server" : "website"} · {c.channel}
                    </span>
                    <span className={`tabular-nums ${Number(c.amount_cents) < 0 ? "text-down" : ""}`}>
                      {formatMoney(Number(c.amount_cents), c.currency)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {recent.some((c) => c.mode === "test") && (
              <form action={clearTestData}>
                <button className="text-xs text-muted hover:text-down">Delete all test-mode sales</button>
              </form>
            )}
          </div>
        </section>

        <section className="card space-y-4 p-6">
          <h2 className="text-lg font-semibold">Privacy</h2>
          <div className="space-y-2">
            <h3 className="font-medium">Opt-outs ({optouts.length})</h3>
            <p className="text-sm text-muted">
              Visitors can opt themselves out if a page calls <code>muninn(&apos;optout&apos;)</code>, for example from a &quot;Don&apos;t
              track me&quot; button on your privacy page. To handle a request by email, enter the address here. Muninn blocks it and
              deletes any data already linked to it.
            </p>
            <SuppressForm siteId={site.id} action={suppressEmail} />
            {optouts.length > 0 && (
              <ul className="max-h-48 divide-y divide-border overflow-auto rounded-lg border border-border text-sm">
                {optouts.slice(0, 50).map((o) => (
                  <li key={o.id} className="flex items-center gap-3 px-3 py-1.5">
                    <span className="flex-1">
                      {o.identifier_type === "email" ? "Email address" : "Browser/device"}{" "}
                      <span className="text-muted">
                        · {o.source === "visitor" ? "opted out themselves" : "added by admin"} ·{" "}
                        {new Date(o.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                      </span>
                    </span>
                    <form action={removeSuppression}>
                      <input type="hidden" name="id" value={o.id} />
                      <button className="text-xs text-muted hover:text-down">Undo</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section className="card space-y-5 p-6">
          <div>
            <h2 className="text-lg font-semibold">Email reports</h2>
            <p className="text-sm text-muted">
              Weekly reports go out on Mondays for the previous Monday–Sunday; monthly reports on the 1st for the previous month, in
              the timezone below (which every report uses for its days).
            </p>
            <form action={setTimezone} className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              <label htmlFor="timezone">Timezone</label>
              <select id="timezone" name="timezone" defaultValue={site.timezone} className="input w-auto">
                {Array.from(new Set([site.timezone, ...TIMEZONES])).map((tz) => (
                  <option key={tz}>{tz}</option>
                ))}
              </select>
              <button className="btn">Save</button>
            </form>
            {!emailConfigured() && (
              <p className="mt-2 rounded-lg bg-down-soft p-3 text-sm text-down">
                Email isn&apos;t set up on this site, so reports can&apos;t be sent. Add a <code>RESEND_API_KEY</code> to the site&apos;s
                environment.
              </p>
            )}
          </div>
          {subs.length > 0 && (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {subs.map((s) => (
                <li key={s.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">{s.email}</span>
                  <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs capitalize text-accent">{s.frequency}</span>
                  <span className="hidden w-40 text-right text-xs text-muted sm:inline">
                    {s.last_sent_at
                      ? `Last sent ${new Date(s.last_sent_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
                      : "Not sent yet"}
                  </span>
                  <form action={removeSubscription}>
                    <input type="hidden" name="id" value={s.id} />
                    <button className="px-2 text-muted hover:text-down" aria-label={`Remove ${s.email} ${s.frequency}`}>✕</button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <AddSubscriptionForm siteId={site.id} action={addSubscription} />
          <div className="border-t border-border pt-4">
            <p className="mb-2 text-sm text-muted">Preview a report for the last 7 days:</p>
            <TestReportForm siteId={site.id} action={sendTestReport} defaultEmail={user.email} />
          </div>
          <div className="space-y-2 border-t border-border pt-4 text-sm">
            <p className="text-muted">
              Reports are sent when the site gets visits. So they also go out on quiet days, have a scheduler (for example
              cron-job.org, or a cron job on any server) open this address once a day:
            </p>
            <CodeBlock code={cronUrl} />
            <form action={rotateCronKey}>
              <button className="text-xs text-muted hover:text-down">Make a new address (the old one stops working)</button>
            </form>
          </div>
        </section>

        <section className="card space-y-3 p-6">
          <h2 className="text-lg font-semibold">Google Analytics access</h2>
          <p className="text-sm text-muted">
            To import history from Google Analytics 4, create a service account in Google Cloud with the Google Analytics Data API
            enabled, download its JSON key and paste it here. The key is stored in this site&apos;s database and only administrators
            can replace it.
          </p>
          <GaKeyForm action={saveGaKey} email={serviceAccountEmail()} />
        </section>

        <ImportPanel
          siteId={site.id}
          serviceEmail={serviceAccountEmail()}
          defaultPropertyId={lastImport?.property_id ?? ""}
          defaultStart={lastImport?.start_date ?? addDays(importEnd, -730)}
          endDate={importEnd}
          imported={imported}
          lastRun={lastImport && { status: lastImport.status, progress: Number(lastImport.progress ?? 0), error: lastImport.error }}
          totalSteps={IMPORT_STEPS.length}
        />
      </div>
    </Shell>
  );
}
