import Link from "next/link";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { sttConfigured } from "@/lib/ai/stt";
import { can, getSession } from "@/lib/auth/session";
import { listDrafts } from "@/lib/data/capture";
import { formatDate } from "@/lib/format";
import { PasteCapture, VoiceCapture } from "./capture-input";

export const metadata = { title: "Capture" };

export default function CapturePage(props: PageProps<"/capture">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ searchParams }: PageProps<"/capture">) {
  const [{ t, m }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  if (!can(session, "enquiries.create") && !can(session, "receivables.edit")) return <NoAccess message={t("common.noAccess")} />;
  const drafts = await listDrafts(session);
  return (
    <>
      <div>
        <h1 className="text-headline-lg">{t("capture.title")}</h1>
        <p className="max-w-3xl text-body-sm text-text-muted">{t("capture.subtitle")}</p>
      </div>
      <div className="grid gap-md lg:grid-cols-[1fr_320px]">
        <Card><PasteCapture labels={m.capture} /></Card>
        <Card className="flex flex-col gap-sm">
          <CardHeader title={t("capture.record")} />
          <VoiceCapture labels={m.capture} enabled={sttConfigured()} autoStart={params.voice === "1"} />
        </Card>
      </div>
      <Card className="flex flex-col gap-sm">
        <CardHeader title={t("capture.inbox")} />
        {drafts.length === 0 ? <p className="text-body-sm text-text-muted">{t("capture.empty")}</p> : (
          <ul className="divide-y divide-border">
            {drafts.map((d) => (
              <li key={d.id}>
                <Link href={`/capture/${d.id}`} className="flex items-start gap-md py-sm hover:bg-surface-subtle">
                  <Icon name={d.channel === "voice" ? "mic" : d.channel === "whatsapp" ? "chat" : "content_paste"} className="mt-0.5 text-[20px] text-text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-sm text-body-sm font-medium">
                      {t(`capture.kinds.${d.kind}`)}
                      {d.confidence !== null && <Badge tone={d.confidence >= 0.75 ? "success" : "warning"}>{t("capture.confidence", { n: Math.round(d.confidence * 100) })}</Badge>}
                    </span>
                    <span className="block truncate text-body-sm text-text-muted">{d.sourceText}</span>
                    <span className="text-label-md text-text-muted">{t(`capture.channels.${d.channel}`)} · {formatDate(new Date(d.createdAt), session.tenant.timezone)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
