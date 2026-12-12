import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { AskForm } from "./ask-form";

export const metadata = { title: "Ask Leo" };

export default function AskPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const { t, m } = await getTranslator();
  return (
    <>
      <div>
        <h1 className="text-headline-lg">{t("intel.ask.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("intel.ask.subtitle")}</p>
      </div>
      <AskForm labels={m.intel.ask} />
    </>
  );
}
