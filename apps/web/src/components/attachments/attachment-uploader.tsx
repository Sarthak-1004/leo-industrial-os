"use client";

import { useRouter } from "next/navigation";
import { useActionState, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import type { Messages } from "@/i18n/messages/en";
import { finishAttachmentUpload, removeAttachment, startAttachmentUpload } from "@/lib/attachments/actions";
import { ACCEPT_ATTRIBUTE, attachmentMime, MAX_ATTACHMENT_BYTES } from "@/lib/attachments/entities";
import type { FormState } from "@/lib/auth/actions";

type Labels = Messages["attachments"];

/**
 * DATA-06: pick files, upload each straight to Storage with a one-time URL, then confirm. Nothing
 * is listed until the database has checked what Storage received.
 */
export function AttachmentUploader({ entityType, entityId, labels, camera = false, hint }: {
  entityType: string;
  entityId: string;
  labels: Labels;
  /** Offer the phone camera directly (dispatch photos). */
  camera?: boolean;
  hint?: string;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();

  async function uploadOne(file: File): Promise<string | null> {
    const mime = attachmentMime(file.name, file.type);
    if (!mime) return `${file.name}: ${labels.errors.badType}`;
    if (file.size > MAX_ATTACHMENT_BYTES) return `${file.name}: ${labels.errors.tooLarge}`;
    if (file.size === 0) return `${file.name}: ${labels.errors.empty}`;

    const ticket = await startAttachmentUpload({ entityType, entityId, fileName: file.name, type: file.type, size: file.size });
    if (!ticket.ok) return `${file.name}: ${ticket.error}`;
    // Same request shape as supabase-js uploadToSignedUrl; the type Storage records comes from the part.
    const body = new FormData();
    body.append("cacheControl", "3600");
    body.append("", new File([file], file.name, { type: ticket.mime }));
    const res = await fetch(ticket.signedUrl, { method: "PUT", body, headers: { "x-upsert": "false" } }).catch(() => null);
    if (!res?.ok) return `${file.name}: ${labels.errors.failed}`;
    const done = await finishAttachmentUpload({ id: ticket.id, entityType, entityId });
    return done.ok ? null : `${file.name}: ${done.error}`;
  }

  async function onPick(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError(undefined);
    const problems: string[] = [];
    for (const file of Array.from(files).slice(0, 10)) {
      setBusy(labels.uploading.replace("{name}", file.name));
      const problem = await uploadOne(file);
      if (problem) problems.push(problem);
    }
    setBusy(null);
    if (input.current) input.current.value = "";
    if (problems.length) setError(problems.join(" "));
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-xs">
      <div className="flex flex-wrap items-center gap-sm">
        {camera && (
          <label className={`inline-flex cursor-pointer items-center gap-xs rounded-md border border-border bg-surface px-md py-sm text-label-lg hover:bg-surface-subtle ${busy ? "pointer-events-none opacity-50" : ""}`}>
            <Icon name="photo_camera" className="text-[18px]" />
            {labels.takePhoto}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              disabled={busy !== null}
              onChange={(e) => {
                void onPick(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        )}
        <label className={`inline-flex cursor-pointer items-center gap-xs rounded-md border border-border bg-surface px-md py-sm text-label-lg hover:bg-surface-subtle ${busy ? "pointer-events-none opacity-50" : ""}`}>
          <Icon name="attach_file" className="text-[18px]" />
          {labels.add}
          <input
            ref={input}
            type="file"
            multiple
            accept={ACCEPT_ATTRIBUTE}
            className="sr-only"
            disabled={busy !== null}
            onChange={(e) => onPick(e.target.files)}
          />
        </label>
        <span className="text-label-md text-text-muted" role="status">{busy ?? hint ?? labels.hint}</span>
      </div>
      <FormError message={error} />
    </div>
  );
}

export function RemoveAttachment({ id, entityType, entityId, fileName, labels }: {
  id: string;
  entityType: string;
  entityId: string;
  fileName: string;
  labels: Labels;
}) {
  const [state, action, pending] = useActionState(removeAttachment, {} as FormState);
  return (
    <form
      action={action}
      onSubmit={(e) => {
        const reason = window.prompt(labels.removeReason.replace("{name}", fileName));
        if (reason === null) return e.preventDefault();
        (e.currentTarget.elements.namedItem("reason") as HTMLInputElement).value = reason;
      }}
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="entityType" value={entityType} />
      <input type="hidden" name="entityId" value={entityId} />
      <input type="hidden" name="reason" />
      <Button type="submit" variant="ghost" icon="delete" disabled={pending} aria-label={labels.remove.replace("{name}", fileName)}>
        <span className="sr-only">{labels.remove.replace("{name}", fileName)}</span>
      </Button>
      <FormError message={state.error} />
    </form>
  );
}
