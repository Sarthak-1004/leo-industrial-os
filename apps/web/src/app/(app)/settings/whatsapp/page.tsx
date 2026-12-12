import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getCadencePreview, getMessageCosts, getMessagingSettings } from "@/lib/data/messaging";
import { formatDate, formatINR } from "@/lib/format";
import { metaTemplateName, TEMPLATES, type TemplateKey } from "@/lib/whatsapp/templates";
import { MessagingSettingsForm, ReminderRulesForm } from "./whatsapp-forms";

export const metadata = { title: "WhatsApp" };

export default function WhatsAppSettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <WhatsAppSettings />
    </Suspense>
  );
}

async function WhatsAppSettings() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "settings.manage")) return <NoAccess message={t("common.noAccess")} />;
  const settings = await getMessagingSettings(session);
  const [preview, costs] = await Promise.all([getCadencePreview(session, settings.reminderOffsets), getMessageCosts(session)]);
  const msmeTenant = session.tenant.msme_category === "micro" || session.tenant.msme_category === "small";
  const templates = (Object.keys(TEMPLATES) as TemplateKey[]).filter((k) => k !== "payment_reminder_msme" || msmeTenant);

  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("whatsapp.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("whatsapp.subtitle")}</p>
      </header>

      <Card>
        <MessagingSettingsForm settings={settings} msmeTenant={msmeTenant} labels={m.whatsapp} />
      </Card>

      <Card className="flex flex-col gap-md">
        <CardHeader
          title={t("whatsapp.sectionAuto")}
          action={<Badge tone={settings.remindersActive ? "success" : "neutral"}>{settings.remindersActive ? "ON" : "OFF"}</Badge>}
        />
        <p className="text-body-sm">
          {settings.remindersActive && settings.reviewedAt
            ? t("whatsapp.on", { date: formatDate(new Date(settings.reviewedAt), session.tenant.timezone) })
            : t("whatsapp.off")}
        </p>
        <ReminderRulesForm settings={settings} offsetsText={settings.reminderOffsets.join(", ")} labels={m.whatsapp} tones={m.reminders.tones} />
        <div className="flex flex-col gap-sm">
          <h3 className="text-label-lg">{t("whatsapp.previewTitle")}</h3>
          {preview.length === 0 ? (
            <p className="text-body-sm text-text-muted">{t("whatsapp.previewEmpty")}</p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {preview.map((p) => (
                <li key={p.customerId} className="flex flex-wrap items-center justify-between gap-sm px-md py-sm text-body-sm">
                  <span>
                    {p.customerName} <span className="text-text-muted">· {p.invoices}</span>
                  </span>
                  <span className="flex items-center gap-sm">
                    {p.blockedReason && <Badge tone="warning">{t(`reminders.blocked.${p.blockedReason as "no_consent"}`)}</Badge>}
                    <span className="tabular-nums">{formatINR(p.amountPaise)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>

      <Card className="flex flex-col gap-md">
        <CardHeader title={t("whatsapp.sectionCosts")} />
        <dl className="grid grid-cols-2 gap-md text-body-sm sm:grid-cols-3 lg:grid-cols-6">
          {(["sent", "delivered", "read", "failed", "blocked"] as const).map((k) => (
            <div key={k}>
              <dt className="text-label-md text-text-muted">{t(`whatsapp.costs.${k}`)}</dt>
              <dd className="text-title-md tabular-nums">{costs[k]}</dd>
            </div>
          ))}
          <div>
            <dt className="text-label-md text-text-muted">{t("whatsapp.costs.cost")}</dt>
            <dd className="text-title-md tabular-nums">{formatINR(Math.round(costs.costPaise))}</dd>
          </div>
        </dl>
      </Card>

      <Card className="flex flex-col gap-md">
        <CardHeader title={t("whatsapp.sectionTemplates")} />
        <p className="text-body-sm text-text-muted">{t("whatsapp.templatesHint")}</p>
        {templates.map((k) => (
          <details key={k} className="rounded-md border border-border p-sm">
            <summary className="cursor-pointer font-mono text-mono-sm">{metaTemplateName(k)}</summary>
            <dl className="mt-sm flex flex-col gap-sm text-body-sm">
              {(["en", "gu", "hi"] as const).map((lang) => (
                <div key={lang}>
                  <dt className="text-label-md text-text-muted">{lang}</dt>
                  <dd className="whitespace-pre-wrap">{TEMPLATES[k].body[lang]}</dd>
                </div>
              ))}
            </dl>
          </details>
        ))}
      </Card>
    </>
  );
}
