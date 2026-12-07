import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { isInstalled } from "@/muninn/lib/db";
import { BASE } from "@/muninn/lib/paths";
import { activateMuninn } from "@/muninn/lib/setup";
import type { PluginPageProps } from "@/muninn/types";

// Muninn Analytics (src/muninn): /admin/analytics/<screen>/… The admin layout already limits
// this to admins; each screen checks again itself.
export const dynamic = "force-dynamic";

type Screen = { default: (props: PluginPageProps) => unknown; title?: string };

const SCREENS: Record<string, () => Promise<Screen>> = {
  dashboard: () => import("@/muninn/admin/dashboard"),
  conversions: () => import("@/muninn/admin/conversions"),
  goals: () => import("@/muninn/admin/goals"),
  funnels: () => import("@/muninn/admin/funnel"),
  people: () => import("@/muninn/admin/people-route"),
  live: () => import("@/muninn/admin/live"),
  flow: () => import("@/muninn/admin/flow"),
  settings: () => import("@/muninn/admin/settings"),
};

type Props = { params: { path?: string[] }; searchParams: PluginPageProps["searchParams"] };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const load = SCREENS[params.path?.[0] ?? "dashboard"];
  const title = load ? (await load()).title : undefined;
  return { title: title ?? "Muninn Analytics", robots: { index: false, follow: false } };
}

function Activate() {
  return (
    <div className="max-w-2xl rounded-xl bg-white p-6 shadow space-y-4">
      <h1 className="text-2xl font-bold text-brand-900">Muninn Analytics</h1>
      <p className="text-sm text-gray-600">
        Privacy-friendly analytics for MomPuffs: visitors, sources, pages, goals, funnels, visitor flow, people, a live view,
        sales attribution and email reports.
      </p>
      <p className="text-sm text-gray-600">
        Activating creates Muninn&apos;s own tables in a separate <code>muninn</code> area of the database. Nothing else in the
        database changes. Tracking starts on public pages within about 5 minutes, and you can switch it off any time in
        Muninn&apos;s Settings.
      </p>
      <form action={activateMuninn}>
        <button className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800">
          Activate Muninn
        </button>
      </form>
    </div>
  );
}

export default async function AnalyticsPage({ params, searchParams }: Props) {
  const [key, ...rest] = params.path ?? [];
  if (!(await isInstalled())) return <Activate />;
  if (!key) redirect(`${BASE}/dashboard`);
  const load = SCREENS[key];
  if (!load) notFound();
  const Screen = (await load()).default as (props: PluginPageProps) => Promise<JSX.Element>;
  return <Screen path={rest} searchParams={searchParams} />;
}
