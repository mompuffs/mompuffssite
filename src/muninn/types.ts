// The page and migration shapes Muninn's screens were written against (Volund's plugin
// types), kept so the ported code reads the same.
export type PluginPageProps = {
  /** URL segments after the screen's key: /admin/analytics/people/abc → ["abc"]. */
  path: string[];
  searchParams: Record<string, string | string[] | undefined>;
};

export type PluginMigration = { name: string; statements: string[] };
