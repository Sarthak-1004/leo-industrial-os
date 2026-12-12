import type { ReactNode } from "react";
import { Card } from "./card";

/** Headline figure card used on the dashboard, collections and customer pages. */
export function Kpi({ label, value, valueClass = "", aside, footer }: {
  label: string;
  value: string;
  valueClass?: string;
  aside?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Card className="flex flex-col justify-between gap-sm">
      <div className="flex items-center justify-between gap-sm">
        <span className="text-label-md text-text-muted">{label}</span>
        {aside}
      </div>
      <p className={`text-headline-lg tabular-nums lg:text-display-md ${valueClass}`}>{value}</p>
      {footer && <span className="text-label-md text-text-muted tabular-nums">{footer}</span>}
    </Card>
  );
}
