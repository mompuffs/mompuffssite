import { siteAccess } from "@/muninn/lib/auth";
import { sql } from "@/muninn/lib/db";
import { IMPORT_STEPS, deleteImportedData, latestImport, runImportStep, startImport } from "@/muninn/lib/importer";

// Driven by the Import panel in site Settings: "start" once, then "step" repeatedly
// until done. "resume" continues a failed/interrupted run; "delete" removes imported data.
export async function POST(req: Request) {
  const access = await siteAccess(undefined, "editor");
  if (!access) return Response.json({ error: "not found" }, { status: 404 });
  const { site } = access;

  const body = (await req.json().catch(() => ({}))) as { action?: string; propertyId?: string; startDate?: string };
  try {
    switch (body.action) {
      case "start": {
        const propertyId = String(body.propertyId ?? "").trim().replace(/^properties\//, "");
        if (!/^\d{5,15}$/.test(propertyId)) return Response.json({ error: "The GA4 property ID is a number, like 412345678." }, { status: 400 });
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.startDate))) return Response.json({ error: "Pick a start date." }, { status: 400 });
        await startImport(site, propertyId, String(body.startDate));
        return Response.json({ ok: true, total: IMPORT_STEPS.length });
      }
      case "resume": {
        const run = await latestImport(site.id);
        if (!run) return Response.json({ error: "No import to resume." }, { status: 400 });
        await sql`UPDATE muninn.apollo_imports SET status = 'running', error = NULL, finished_at = NULL WHERE id = ${run.id}`;
        return Response.json({ ok: true, total: IMPORT_STEPS.length });
      }
      case "step": {
        const run = await latestImport(site.id);
        if (!run || run.status !== "running") return Response.json({ done: true });
        const result = await runImportStep(run, site.ga_service_account);
        return Response.json({ ...result, progress: Number(run.progress ?? 0) + 1, total: IMPORT_STEPS.length });
      }
      case "delete":
        await deleteImportedData(site.id);
        return Response.json({ ok: true });
      default:
        return Response.json({ error: "unknown action" }, { status: 400 });
    }
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
