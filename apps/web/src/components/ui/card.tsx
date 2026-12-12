import type { ReactNode } from "react";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-card border border-border bg-surface p-md ${className}`}>{children}</section>
  );
}

export function CardHeader({ title, action }: { title: ReactNode; action?: ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-sm border-b border-border pb-sm">
      <h2 className="text-title-md text-on-surface">{title}</h2>
      {action}
    </header>
  );
}
