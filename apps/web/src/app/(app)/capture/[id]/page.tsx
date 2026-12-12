import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { getSession } from "@/lib/auth/session";
import { captureContext, getDraft, suggestCustomers } from "@/lib/data/capture";
import { formatDate } from "@/lib/format";
import { ReviewForm } from "./review-form";

export const metadata = { title: "Review draft" };

export default function DraftPage(props: PageProps<"/capture/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/capture/[id]">) {
  const [{ t, m }, session, { id }] = await Promise.all([getTranslator(), getSession(), params]);
  const draft = await getDraft(session, id);
  if (!draft) notFound();
  const ctx = await captureContext(session);
  return (
    <>
      <div className="flex flex-wrap items-center gap-sm">
        <h1 className="text-headline-lg">{t(`capture.kinds.${draft.kind}`)}</h1>
        <Badge>{t(`capture.status.${draft.status}`)}</Badge>
        {draft.confidence !== null && <Badge tone={draft.confidence >= 0.75 ? "success" : "warning"}>{t("capture.confidence", { n: Math.round(draft.confidence * 100) })}</Badge>}
      </div>
      <Card className="flex flex-col gap-xs">
        <p className="text-label-md text-text-muted">{t("capture.original")} · {t(`capture.channels.${draft.channel}`)} · {formatDate(new Date(draft.createdAt), session.tenant.timezone)}</p>
        <blockquote className="whitespace-pre-wrap border-l-4 border-border pl-md text-body-md">{draft.sourceText}</blockquote>
      </Card>
      {draft.status === "pending" ? (
        <>
          <p className="flex items-center gap-sm rounded-md bg-info-tint px-md py-sm text-label-md text-info-text">
            <Icon name="auto_awesome" className="text-[16px]" />
            {t("capture.aiNote")}
          </p>
          <ReviewForm
            draft={draft}
            customers={ctx.customers.map((c) => ({ id: c.id, name: c.city ? `${c.name}, ${c.city}` : c.name }))}
            suggested={suggestCustomers(draft, ctx)}
            labels={m.capture}
          />
        </>
      ) : (
        <Card className="text-body-sm">
          {draft.status === "confirmed" ? t("capture.confirmed") : t("capture.discarded")}{" "}
          {draft.resultType === "enquiry" && draft.resultId && <Link href={`/sales/enquiries/${draft.resultId}`} className="text-info hover:underline">{t("capture.open")}</Link>}
          {draft.resultType !== "enquiry" && draft.customerId && <Link href={`/customers/${draft.customerId}?tab=timeline`} className="text-info hover:underline">{t("capture.open")}</Link>}
        </Card>
      )}
    </>
  );
}
