import type { ReactNode } from "react";

export type Tone = "neutral" | "success" | "warning" | "danger" | "info" | "brand";

const toneClasses: Record<Tone, string> = {
  neutral: "bg-surface-subtle text-on-surface-subtle",
  success: "bg-success-tint text-success-text",
  warning: "bg-warning-tint text-warning-text",
  danger: "bg-danger-tint text-danger-text",
  info: "bg-info-tint text-info-text",
  brand: "bg-kesarix-orange-tint text-kesarix-orange-text",
};

export function Badge({
  tone = "neutral",
  children,
  className = "",
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-sm px-sm py-xs text-label-sm tabular-nums ${toneClasses[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

/** Colour for a days-overdue badge, matching the Stitch screens. */
export function overdueTone(days: number): Tone {
  if (days > 50) return "danger";
  if (days > 0) return "warning";
  return "success";
}
