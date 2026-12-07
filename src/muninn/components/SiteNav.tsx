"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BASE } from "@/muninn/lib/paths";

export function SiteNav({ canEdit }: { canEdit: boolean }) {
  const pathname = usePathname();
  const tabs = [
    { href: `${BASE}/dashboard`, label: "Dashboard", active: pathname.startsWith(`${BASE}/dashboard`) },
    { href: `${BASE}/people`, label: "People", active: pathname.startsWith(`${BASE}/people`) },
    { href: `${BASE}/live`, label: "Live", active: pathname.startsWith(`${BASE}/live`) },
    { href: `${BASE}/flow`, label: "Visitor flow", active: pathname.startsWith(`${BASE}/flow`) },
    { href: `${BASE}/conversions`, label: "Conversions", active: pathname.startsWith(`${BASE}/conversions`) },
    { href: `${BASE}/goals`, label: "Goals & funnels", active: pathname.startsWith(`${BASE}/goals`) || pathname.startsWith(`${BASE}/funnels`) },
    { href: `${BASE}/settings`, label: "Settings", active: pathname.startsWith(`${BASE}/settings`) },
  ].filter((t) => canEdit || t.label !== "Settings");
  return (
    <nav className="flex flex-wrap gap-1 border-b border-border">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={`-mb-px border-b-2 px-3 py-2 text-sm ${
            t.active ? "border-accent font-medium text-ink" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
