"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { BASE, sql } from "./db";
import { migrations } from "./migrations";

// Activate: creates the `muninn` schema and its tables (Muninn's migrations). Nothing else in
// the database is touched, and every statement is safe to run again. To pause tracking later,
// switch it off in Muninn → Settings (the data stays).
export async function activateMuninn() {
  // Not requireSite(): it reads Muninn's settings row, which doesn't exist until this runs.
  const user = (await getCurrentUser()) as { isAdmin?: boolean } | null;
  if (!user?.isAdmin) redirect("/login");

  for (const m of migrations) {
    for (const statement of m.statements) await sql.query(statement);
  }
  revalidatePath(BASE, "layout");
  redirect(`${BASE}/dashboard`);
}
