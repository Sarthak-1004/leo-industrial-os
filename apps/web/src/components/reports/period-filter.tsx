import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import type { Translate } from "@/i18n/config";
import type { Member } from "@/lib/data/types";

/**
 * DASH-03: period and salesperson filters as a plain GET form, so a filtered view is a link that
 * can be bookmarked or shared, and works without JavaScript.
 */
export function PeriodFilter({ action, from, to, person, members, max, t, branch = null, branches = [] }: {
  action: string;
  from: string;
  to: string;
  person: string | null;
  /** Null hides the person filter (reports where it does not apply). */
  members: Member[] | null;
  max: string;
  t: Translate;
  /** PLAT-08: shown when the company has branches. */
  branch?: string | null;
  branches?: { id: string; name: string }[];
}) {
  return (
    <form action={action} method="get" className="flex flex-wrap items-end gap-sm print:hidden">
      <label className="flex flex-col gap-xs">
        <span className="text-label-md text-text-muted">{t("reports.from")}</span>
        <input type="date" name="from" defaultValue={from} max={max} className={inputClass} />
      </label>
      <label className="flex flex-col gap-xs">
        <span className="text-label-md text-text-muted">{t("reports.to")}</span>
        <input type="date" name="to" defaultValue={to} max={max} className={inputClass} />
      </label>
      {members && (
        <label className="flex flex-col gap-xs">
          <span className="text-label-md text-text-muted">{t("reports.person")}</span>
          <select name="person" defaultValue={person ?? ""} className={inputClass}>
            <option value="">{t("reports.everyone")}</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>{m.name}</option>
            ))}
          </select>
        </label>
      )}
      {branches.length > 0 && (
        <label className="flex flex-col gap-xs">
          <span className="text-label-md text-text-muted">{t("admin.branches.label")}</span>
          <select name="branch" defaultValue={branch ?? ""} className={inputClass}>
            <option value="">{t("admin.branches.all")}</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      )}
      <Button type="submit" variant="primary" className="min-h-11">{t("reports.apply")}</Button>
    </form>
  );
}
