"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "@/components/ui/icon";
import { isActive } from "./navigation";

export type ResolvedNavItem = { href: string; icon: string; label: string };

export function SidebarNav({ items, ariaLabel }: { items: ResolvedNavItem[]; ariaLabel: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={ariaLabel} className="flex flex-1 flex-col gap-xs px-sm py-md">
      {items.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-sm rounded-md px-sm py-sm text-label-lg transition-colors duration-100 ${
              active ? "bg-navy-hover text-on-navy" : "text-navy-muted hover:bg-navy-hover/60 hover:text-on-navy"
            }`}
          >
            <span
              className={`h-5 w-1 shrink-0 rounded-full ${active ? "bg-kesarix-orange" : ""}`}
              aria-hidden="true"
            />
            <Icon name={item.icon} className="text-[18px]" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function BottomNav({ items, ariaLabel }: { items: ResolvedNavItem[]; ariaLabel: string }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label={ariaLabel}
      className="fixed inset-x-0 bottom-0 z-10 grid h-16 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden"
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
    >
      {items.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`flex flex-col items-center justify-center gap-xs text-label-sm ${
              active ? "font-semibold text-kesarix-orange-text" : "text-text-muted"
            }`}
          >
            <Icon name={item.icon} filled={active} className="text-[22px]" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
