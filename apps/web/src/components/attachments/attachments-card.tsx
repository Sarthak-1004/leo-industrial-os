import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import type { Translate } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import { type AttachableType, canAttach } from "@/lib/attachments/entities";
import type { Session } from "@/lib/auth/session";
import { listAttachments } from "@/lib/data/attachments";
import { formatDate } from "@/lib/format";
import { AttachmentUploader, RemoveAttachment } from "./attachment-uploader";

function sizeLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function iconFor(mime: string): string {
  if (mime === "application/pdf") return "picture_as_pdf";
  if (mime.startsWith("image/")) return "image";
  if (mime.includes("sheet") || mime.includes("excel") || mime === "text/csv") return "table_chart";
  return "description";
}

/**
 * DATA-06: files on a record (customer PO, COA, photos), private and permission-checked.
 * `bare` renders without the card, for files inside another card (dispatch photos, ORD-06).
 */
export async function AttachmentsCard({ session, type, entityId, t, labels, title, bare = false, camera = false, hint }: {
  session: Session;
  type: AttachableType;
  entityId: string;
  t: Translate;
  labels: Messages["attachments"];
  title?: string;
  bare?: boolean;
  camera?: boolean;
  hint?: string;
}) {
  if (!canAttach(session.role, type, false)) return null;
  const files = await listAttachments(session, type, entityId);
  const canWrite = canAttach(session.role, type, true) && !session.demo;
  if (bare && files.length === 0 && !canWrite) return null;
  const Wrapper = bare ? "div" : Card;

  return (
    <Wrapper className="flex flex-col gap-sm">
      {bare ? <p className="text-label-md text-text-muted">{title ?? t("attachments.title")}</p> : <CardHeader title={title ?? t("attachments.title")} />}
      {files.length === 0 ? (
        bare ? null : <p className="text-body-sm text-text-muted">{t("attachments.empty")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {files.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-sm py-xs">
              <span className="flex min-w-0 items-center gap-sm">
                <Icon name={iconFor(f.mimeType)} className="shrink-0 text-[20px] text-text-muted" />
                <span className="min-w-0">
                  {f.url ? (
                    <a href={f.url} target="_blank" rel="noopener noreferrer" className="block truncate text-body-sm font-medium text-info hover:underline">
                      {f.fileName}
                    </a>
                  ) : (
                    <span className="block truncate text-body-sm font-medium">{f.fileName}</span>
                  )}
                  <span className="block text-label-md text-text-muted">
                    {[sizeLabel(f.sizeBytes), formatDate(new Date(f.createdAt), session.tenant.timezone), f.uploadedBy].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </span>
              {canWrite && <RemoveAttachment id={f.id} entityType={type} entityId={entityId} fileName={f.fileName} labels={labels} />}
            </li>
          ))}
        </ul>
      )}
      {canWrite && <AttachmentUploader entityType={type} entityId={entityId} labels={labels} camera={camera} hint={hint} />}
      {session.demo && !bare && <p className="text-label-md text-text-muted">{t("common.demoBanner")}</p>}
    </Wrapper>
  );
}
