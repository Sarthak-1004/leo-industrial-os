"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export type SettingsTab = { href: string; label: string } | { label: string; comingIn: string };

/** Side tabs from the Stitch settings screen; later-phase sections are shown disabled. */
export function SettingsTabs({ tabs, ariaLabel }: { tabs: SettingsTab[]; ariaLabel: string }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label={ariaLabel}
      className="flex shrink-0 gap-xs overflow-x-auto rounded-card border border-border bg-surface p-sm lg:w-56 lg:flex-col"
    >
      {tabs.map((tab) =>
        "href" in tab ? (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={pathname === tab.href ? "page" : undefined}
            className="whitespace-nowrap rounded-md px-md py-sm text-label-lg text-text-muted hover:bg-surface-subtle hover:text-on-surface aria-[current=page]:bg-kesarix-orange-tint aria-[current=page]:font-semibold aria-[current=page]:text-kesarix-orange-text"
          >
            {tab.label}
          </Link>
        ) : (
          <span
            key={tab.label}
            aria-disabled="true"
            title={tab.comingIn}
            className="flex flex-col whitespace-nowrap rounded-md px-md py-sm text-label-lg text-text-muted opacity-60"
          >
            {tab.label}
            <span className="text-label-sm font-normal">{tab.comingIn}</span>
          </span>
        ),
      )}
    </nav>
  );
}
