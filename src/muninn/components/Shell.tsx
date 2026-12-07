import type { ReactNode } from "react";
import type { Site } from "@/muninn/lib/db";
import { SiteNav } from "./SiteNav";
import "../apollo.css";

/** Every Muninn screen: the site's name, the tabs, then the page. */
export function Shell({ site, canEdit, children }: { site: Site; canEdit: boolean; children: ReactNode }) {
  return (
    <div className="apollo space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Muninn</h1>
        <p className="text-sm text-muted">
          {site.name} · {site.domain}
          {!site.enabled && (
            <span className="ml-2 rounded-full bg-down-soft px-2 py-0.5 text-xs text-down">Tracking is switched off in Settings</span>
          )}
        </p>
      </div>
      <SiteNav canEdit={canEdit} />
      {children}
    </div>
  );
}
