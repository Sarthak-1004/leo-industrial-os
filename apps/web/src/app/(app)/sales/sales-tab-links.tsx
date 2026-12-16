"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function SalesTabLinks({ tabs, ariaLabel }: { tabs: { href: string; label: string }[]; ariaLabel: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={ariaLabel} className="flex gap-lg overflow-x-auto border-b border-border print:hidden">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={pathname.startsWith(tab.href) ? "page" : undefined}
          className="-mb-px whitespace-nowrap border-b-2 border-transparent pb-sm text-label-lg text-text-muted hover:text-on-surface aria-[current=page]:border-kesarix-orange aria-[current=page]:font-semibold aria-[current=page]:text-on-surface"
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
