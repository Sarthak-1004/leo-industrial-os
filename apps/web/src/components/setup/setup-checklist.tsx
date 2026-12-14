import Link from "next/link";
import { setSetupDismissed } from "@/app/(app)/settings/actions";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import type { Translate } from "@/i18n/config";
import { SETUP_STEPS, type SetupProgress, type SetupStep } from "@/lib/data/settings";

const LINKS: Record<SetupStep, string> = {
  company: "/settings",
  tally: "/settings/tally",
  team: "/settings/users",
  whatsapp: "/settings/whatsapp",
  reminder: "/collections",
};

/** PLAT-07: connect Tally → invite team → link WhatsApp → first reminder, each linking to its screen. */
export function SetupChecklist({ progress, canManage, t }: { progress: SetupProgress | null; canManage: boolean; t: Translate }) {
  if (!progress || progress.dismissed) return null;
  const done = SETUP_STEPS.filter((s) => progress.done[s]).length;
  if (done === SETUP_STEPS.length) return null;
  return (
    <Card className="flex flex-col gap-sm">
      <CardHeader
        title={t("setup.title")}
        action={<span className="text-label-md text-text-muted">{t("setup.progress", { done, total: SETUP_STEPS.length })}</span>}
      />
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-subtle" aria-hidden="true">
        <div className="h-full rounded-full bg-kesarix-orange" style={{ width: `${(done / SETUP_STEPS.length) * 100}%` }} />
      </div>
      <ol className="flex flex-col">
        {SETUP_STEPS.map((step) => (
          <li key={step} className="flex items-center justify-between gap-sm border-b border-border py-sm last:border-0">
            <span className="flex items-center gap-sm text-body-sm">
              <Icon
                name={progress.done[step] ? "check_circle" : "radio_button_unchecked"}
                filled={progress.done[step]}
                className={`text-[20px] ${progress.done[step] ? "text-success" : "text-text-muted"}`}
              />
              <span className={progress.done[step] ? "text-text-muted line-through" : "font-medium"}>{t(`setup.steps.${step}`)}</span>
            </span>
            {!progress.done[step] && (
              <Link href={LINKS[step]} className="text-label-md text-info hover:underline">{t("setup.open")}</Link>
            )}
          </li>
        ))}
      </ol>
      {canManage && (
        <form action={setSetupDismissed} className="flex justify-end">
          <input type="hidden" name="dismissed" value="true" />
          <button type="submit" className="text-label-md text-text-muted hover:underline">{t("setup.hide")}</button>
        </form>
      )}
    </Card>
  );
}
