import { Shell } from "@/muninn/components/Shell";
import { BASE } from "@/muninn/lib/db";
import Link from "next/link";
import { FunnelForm, GoalForm, SuggestionLists } from "@/muninn/components/GoalForms";
import { requireSite } from "@/muninn/lib/auth";
import { describeStep, getFunnels, getGoals, getSuggestions } from "@/muninn/lib/goals";
import { formatMoney } from "@/muninn/lib/money";
import { getFunnel as runFunnel, getGoalStats, resolveRange } from "@/muninn/lib/stats";
import { createFunnel, createGoal, deleteFunnel, deleteGoal } from "./goal-actions";

export const title = "Goals & funnels · Muninn";

export default async function GoalsPage() {
  const { site, role } = await requireSite();
  const canEdit = role !== "viewer";

  const range = resolveRange(site.timezone, "30d");
  const [goals, funnels, suggestions] = await Promise.all([
    getGoals(site.id),
    getFunnels(site.id),
    getSuggestions(site.id),
  ]);
  const [goalStats, funnelStats] = await Promise.all([
    getGoalStats(site, range, {}, goals),
    Promise.all(funnels.map((f) => runFunnel(site, range, {}, f.steps))),
  ]);

  return (
    <Shell site={site} canEdit={role === "admin"}>
    <div className="space-y-10">
      <SuggestionLists suggestions={suggestions} />

      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Goals</h2>
          <p className="text-sm text-muted">
            A conversion is counted whenever a visitor fires the event or views the page. Numbers are for the last 30 days.
          </p>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="card divide-y divide-border">
            {goals.length === 0 && <p className="p-5 text-sm text-muted">No goals yet.</p>}
            {goals.map((g, i) => (
              <div key={g.id} className="flex items-center gap-4 p-4">
                <div className="min-w-0 flex-1">
                  <Link href={`${BASE}/dashboard?f_goal=${g.id}`} className="font-medium hover:underline">{g.name}</Link>
                  <div className="truncate font-mono text-xs text-muted">
                    {describeStep(g)}
                    {g.value_cents != null && <span className="font-sans"> · worth {formatMoney(Number(g.value_cents), site.currency)} each</span>}
                  </div>
                </div>
                <div className="text-right text-sm">
                  <div className="font-semibold tabular-nums">{(goalStats[i].rate * 100).toFixed(1)}%</div>
                  <div className="text-xs text-muted">{goalStats[i].visitors.toLocaleString()} visitors</div>
                </div>
                {canEdit && (
                  <form action={deleteGoal}>
                    <input type="hidden" name="site_id" value={site.id} />
                    <input type="hidden" name="id" value={g.id} />
                    <button className="px-2 text-muted hover:text-down" aria-label={`Delete goal ${g.name}`}>✕</button>
                  </form>
                )}
              </div>
            ))}
          </div>
          {canEdit && <GoalForm siteId={site.id} action={createGoal} suggestions={suggestions} />}
        </div>
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Funnels</h2>
          <p className="text-sm text-muted">
            Steps must happen in order within the same visit. Numbers are for the last 30 days.
          </p>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="card divide-y divide-border">
            {funnels.length === 0 && <p className="p-5 text-sm text-muted">No funnels yet.</p>}
            {funnels.map((f, i) => {
              const stats = funnelStats[i];
              const first = stats[0]?.visits ?? 0;
              const last = stats[stats.length - 1]?.visits ?? 0;
              return (
                <div key={f.id} className="flex items-center gap-4 p-4">
                  <div className="min-w-0 flex-1">
                    <Link href={`${BASE}/funnels/${f.id}`} className="font-medium hover:underline">{f.name}</Link>
                    <div className="truncate text-xs text-muted">{f.steps.length} steps · {f.steps.map((s) => s.match).join(" → ")}</div>
                  </div>
                  <div className="text-right text-sm">
                    <div className="font-semibold tabular-nums">{first ? ((last / first) * 100).toFixed(1) : "0.0"}%</div>
                    <div className="text-xs text-muted">{last.toLocaleString()} of {first.toLocaleString()} visits</div>
                  </div>
                  {canEdit && (
                    <form action={deleteFunnel}>
                      <input type="hidden" name="site_id" value={site.id} />
                      <input type="hidden" name="id" value={f.id} />
                      <button className="px-2 text-muted hover:text-down" aria-label={`Delete funnel ${f.name}`}>✕</button>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
          {canEdit && <FunnelForm siteId={site.id} action={createFunnel} />}
        </div>
      </section>
    </div>
    </Shell>
  );
}
