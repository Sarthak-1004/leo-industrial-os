import Link from "next/link";

/** Server-rendered tabs: each tab is a link, so the URL is shareable and back works. */
export function TabLinks({ tabs, active, ariaLabel }: {
  tabs: { key: string; label: string; href: string }[];
  active: string;
  ariaLabel: string;
}) {
  return (
    <nav aria-label={ariaLabel} className="flex gap-lg overflow-x-auto border-b border-border">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          scroll={false}
          aria-current={tab.key === active ? "page" : undefined}
          className="-mb-px whitespace-nowrap border-b-2 border-transparent pb-sm text-label-lg text-text-muted hover:text-on-surface aria-[current=page]:border-kesarix-orange aria-[current=page]:font-semibold aria-[current=page]:text-on-surface"
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
