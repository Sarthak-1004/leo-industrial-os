import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { getTranslator } from "@/i18n/server";
import { SIDEBAR_ITEMS } from "./navigation";

/** Empty state for modules scheduled in later build phases. */
export async function ModulePlaceholder({ href }: { href: string }) {
  const { t } = await getTranslator();
  const item = SIDEBAR_ITEMS.find((i) => i.href === href);
  if (!item) throw new Error(`Unknown module ${href}`);

  return (
    <>
      <h1 className="text-headline-lg">{t(item.labelKey)}</h1>
      <Card className="flex flex-col items-center gap-sm py-2xl text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-kesarix-orange-tint text-kesarix-orange-text">
          <Icon name={item.icon} className="text-[24px]" />
        </span>
        <p className="text-title-md">{t("placeholder.comingIn", { phase: item.phase })}</p>
        <p className="max-w-md text-body-sm text-text-muted">{t("placeholder.body")}</p>
      </Card>
    </>
  );
}
