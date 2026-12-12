import { Suspense } from "react";
import { ActionList } from "@/components/intel/action-list";
import { Card } from "@/components/ui/card";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { getSession } from "@/lib/auth/session";
import { getNextActions } from "@/lib/data/intelligence";

export const metadata = { title: "Next actions" };

/** AI-07: next-best actions with their evidence and how sure Leo is. */
export default function InsightsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  const actions = await getNextActions(session, 30);
  return (
    <>
      <div>
        <h1 className="text-headline-lg">{t("intel.insights.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("intel.insights.subtitle")}</p>
      </div>
      <Card>
        {actions.length === 0 ? <p className="py-lg text-center text-body-sm text-text-muted">{t("intel.insights.empty")}</p> : <ActionList actions={actions} t={t} />}
      </Card>
    </>
  );
}
