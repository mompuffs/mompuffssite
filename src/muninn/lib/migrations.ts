import type { PluginMigration } from "@/muninn/types";

// Muninn's tables, all in their own `muninn` schema (see lib/db.ts). Every table keeps a site_id
// column (always 'site' here) so the queries stay the same as hosted Apollo's; Muninn only ever
// tracks MomPuffs. Run by lib/setup.ts when an admin activates Muninn; every statement is safe
// to run again.
export const migrations: PluginMigration[] = [
  {
    name: "0001_init",
    statements: [
      `CREATE SCHEMA IF NOT EXISTS muninn`,
      `CREATE TABLE IF NOT EXISTS muninn.apollo_sites (
        id                 text PRIMARY KEY,
        timezone           text NOT NULL DEFAULT 'America/New_York',
        currency           text NOT NULL DEFAULT 'USD',
        respect_dnt        boolean NOT NULL DEFAULT true,
        enabled            boolean NOT NULL DEFAULT true,
        consent_required   boolean NOT NULL DEFAULT false,
        auto_track         text NOT NULL DEFAULT 'all',
        test_mode          boolean NOT NULL DEFAULT false,
        cron_key           text NOT NULL DEFAULT md5(random()::text || clock_timestamp()::text),
        ga_service_account text,
        reports_checked_at timestamptz,
        created_at         timestamptz NOT NULL DEFAULT now()
      )`,
      `INSERT INTO muninn.apollo_sites (id) VALUES ('site') ON CONFLICT DO NOTHING`,

      `CREATE TABLE IF NOT EXISTS muninn.apollo_events (
        id            bigserial PRIMARY KEY,
        site_id       text NOT NULL DEFAULT 'site',
        ts            timestamptz NOT NULL DEFAULT now(),
        name          text NOT NULL,
        visitor_id    text NOT NULL,
        session_id    text NOT NULL,
        new_visitor   boolean NOT NULL DEFAULT false,
        hostname      text,
        path          text NOT NULL,
        title         text,
        referrer      text,
        referrer_host text,
        utm_source    text,
        utm_medium    text,
        utm_campaign  text,
        utm_term      text,
        utm_content   text,
        country       text,
        region        text,
        city          text,
        browser       text,
        os            text,
        device        text,
        screen_w      int,
        language      text,
        duration_ms   int,
        props         jsonb,
        channel       text,
        click_ids     jsonb,
        scroll_pct    smallint
      )`,
      `CREATE INDEX IF NOT EXISTS apollo_events_site_ts ON muninn.apollo_events (site_id, ts)`,
      `CREATE INDEX IF NOT EXISTS apollo_events_site_name_ts ON muninn.apollo_events (site_id, name, ts)`,
      `CREATE INDEX IF NOT EXISTS apollo_events_session ON muninn.apollo_events (site_id, session_id)`,
      `CREATE INDEX IF NOT EXISTS apollo_events_visitor ON muninn.apollo_events (site_id, visitor_id)`,

      `CREATE TABLE IF NOT EXISTS muninn.apollo_goals (
        id          serial PRIMARY KEY,
        site_id     text NOT NULL DEFAULT 'site',
        name        text NOT NULL,
        type        text NOT NULL CHECK (type IN ('event', 'page')),
        match       text NOT NULL,
        value_cents bigint,
        created_at  timestamptz NOT NULL DEFAULT now()
      )`,

      `CREATE TABLE IF NOT EXISTS muninn.apollo_funnels (
        id         serial PRIMARY KEY,
        site_id    text NOT NULL DEFAULT 'site',
        name       text NOT NULL,
        steps      jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )`,

      `CREATE TABLE IF NOT EXISTS muninn.apollo_report_subscriptions (
        id           serial PRIMARY KEY,
        site_id      text NOT NULL DEFAULT 'site',
        email        text NOT NULL,
        frequency    text NOT NULL CHECK (frequency IN ('weekly', 'monthly')),
        last_period  text,
        last_sent_at timestamptz,
        created_at   timestamptz NOT NULL DEFAULT now(),
        UNIQUE (site_id, email, frequency)
      )`,

      `CREATE TABLE IF NOT EXISTS muninn.apollo_imported_daily (
        site_id    text NOT NULL DEFAULT 'site',
        date       date NOT NULL,
        dimension  text NOT NULL,
        value      text NOT NULL,
        visitors   int NOT NULL DEFAULT 0,
        visits     int NOT NULL DEFAULT 0,
        pageviews  int NOT NULL DEFAULT 0,
        bounces    int NOT NULL DEFAULT 0,
        duration_s bigint NOT NULL DEFAULT 0,
        PRIMARY KEY (site_id, dimension, date, value)
      )`,

      `CREATE TABLE IF NOT EXISTS muninn.apollo_imports (
        id          serial PRIMARY KEY,
        site_id     text NOT NULL DEFAULT 'site',
        source      text NOT NULL DEFAULT 'ga4',
        property_id text NOT NULL,
        start_date  date NOT NULL,
        end_date    date NOT NULL,
        status      text NOT NULL DEFAULT 'running',
        progress    text,
        error       text,
        created_at  timestamptz NOT NULL DEFAULT now(),
        finished_at timestamptz
      )`,

      `CREATE TABLE IF NOT EXISTS muninn.apollo_visitors (
        site_id     text NOT NULL DEFAULT 'site',
        visitor_id  text NOT NULL,
        first_seen  timestamptz NOT NULL DEFAULT now(),
        last_seen   timestamptz NOT NULL DEFAULT now(),
        first_touch jsonb,
        last_touch  jsonb,
        email_hash  text,
        hits        int NOT NULL DEFAULT 0,
        PRIMARY KEY (site_id, visitor_id)
      )`,
      `CREATE INDEX IF NOT EXISTS apollo_visitors_email ON muninn.apollo_visitors (site_id, email_hash) WHERE email_hash IS NOT NULL`,

      `CREATE TABLE IF NOT EXISTS muninn.apollo_suppressions (
        id              serial PRIMARY KEY,
        site_id         text,
        identifier_type text NOT NULL CHECK (identifier_type IN ('visitor', 'email')),
        identifier_hash text NOT NULL,
        source          text NOT NULL DEFAULT 'admin',
        created_at      timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS apollo_suppressions_unique ON muninn.apollo_suppressions (coalesce(site_id, ''), identifier_type, identifier_hash)`,

      `CREATE TABLE IF NOT EXISTS muninn.apollo_conversions (
        id           bigserial PRIMARY KEY,
        site_id      text NOT NULL DEFAULT 'site',
        mode         text NOT NULL DEFAULT 'live' CHECK (mode IN ('live', 'test')),
        event_id     text,
        type         text NOT NULL,
        order_id     text,
        amount_cents bigint NOT NULL DEFAULT 0,
        currency     text NOT NULL DEFAULT 'USD',
        visitor_id   text,
        session_id   text,
        email_hash   text,
        channel      text NOT NULL DEFAULT 'unattributed',
        source       text,
        medium       text,
        campaign     text,
        first_touch  jsonb,
        last_touch   jsonb,
        click_ids    jsonb,
        products     text[],
        origin       text NOT NULL DEFAULT 'browser' CHECK (origin IN ('browser', 'server')),
        props        jsonb,
        occurred_at  timestamptz NOT NULL DEFAULT now(),
        created_at   timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS apollo_conversions_event ON muninn.apollo_conversions (site_id, mode, event_id) WHERE event_id IS NOT NULL`,
      `CREATE UNIQUE INDEX IF NOT EXISTS apollo_conversions_order ON muninn.apollo_conversions (site_id, mode, order_id) WHERE order_id IS NOT NULL AND type = 'purchase'`,
      `CREATE INDEX IF NOT EXISTS apollo_conversions_site_time ON muninn.apollo_conversions (site_id, mode, occurred_at)`,
      `CREATE INDEX IF NOT EXISTS apollo_conversions_visitor ON muninn.apollo_conversions (site_id, visitor_id)`,
      `CREATE INDEX IF NOT EXISTS apollo_conversions_email ON muninn.apollo_conversions (site_id, email_hash) WHERE email_hash IS NOT NULL`,

      `CREATE TABLE IF NOT EXISTS muninn.apollo_site_keys (
        id           serial PRIMARY KEY,
        site_id      text NOT NULL DEFAULT 'site',
        mode         text NOT NULL CHECK (mode IN ('live', 'test')),
        secret_hash  text NOT NULL UNIQUE,
        last4        text NOT NULL,
        label        text NOT NULL DEFAULT '',
        created_by   text,
        created_at   timestamptz NOT NULL DEFAULT now(),
        last_used_at timestamptz,
        revoked_at   timestamptz
      )`,
    ],
  },
];
