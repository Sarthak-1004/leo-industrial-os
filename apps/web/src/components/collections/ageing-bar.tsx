import { BUCKETS, type Bucket } from "@/lib/data/types";
import { formatINRCompact } from "@/lib/format";

const COLORS: Record<Bucket, string> = {
  not_due: "bg-info",
  "0_30": "bg-success",
  "31_60": "bg-warning",
  "61_90": "bg-kesarix-orange",
  "90_plus": "bg-danger",
};

export function bucketLabel(bucket: Bucket, notDue: string): string {
  return { not_due: notDue, "0_30": "0–30d", "31_60": "31–60d", "61_90": "61–90d", "90_plus": "90+d" }[bucket];
}

/** Stacked ageing bar with a legend (COL-04). The legend carries the numbers; the bar is decorative. */
export function AgeingBar({ ageing, notDueLabel }: { ageing: Record<Bucket, number>; notDueLabel: string }) {
  const total = BUCKETS.reduce((s, b) => s + ageing[b], 0);
  return (
    <div className="flex flex-col gap-sm">
      <ul className="flex flex-wrap items-center gap-x-md gap-y-xs">
        {BUCKETS.map((b) => (
          <li key={b} className="inline-flex items-center gap-xs text-label-md text-text-muted tabular-nums">
            <span className={`inline-block h-2.5 w-2.5 rounded-sm ${COLORS[b]}`} aria-hidden="true" />
            {bucketLabel(b, notDueLabel)} {formatINRCompact(ageing[b])}
          </li>
        ))}
      </ul>
      <div className="flex h-3.5 w-full gap-0.5 overflow-hidden rounded-full bg-surface-subtle" aria-hidden="true">
        {total > 0 &&
          BUCKETS.filter((b) => ageing[b] > 0).map((b) => (
            <div key={b} className={`h-full ${COLORS[b]}`} style={{ width: `${(ageing[b] / total) * 100}%` }} />
          ))}
      </div>
    </div>
  );
}
