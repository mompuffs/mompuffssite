import { Shell } from "@/muninn/components/Shell";
import { LiveFeed } from "@/muninn/components/LiveFeed";
import { requireSite } from "@/muninn/lib/auth";

export const title = "Live · Muninn";

export default async function LivePage() {
  const { site, role } = await requireSite();
  return (
    <Shell site={site} canEdit={role === "admin"}>
      <LiveFeed siteId={site.id} />
    </Shell>
  );
}
