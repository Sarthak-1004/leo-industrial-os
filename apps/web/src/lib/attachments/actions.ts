"use server";

import { revalidatePath } from "next/cache";
import type { MessageKey } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import type { FormState } from "@/lib/auth/actions";
import { getSession } from "@/lib/auth/session";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { attachmentMime, canAttach, isAttachable, MAX_ATTACHMENT_BYTES, recordPath } from "./entities";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type UploadTicket = { ok: true; id: string; signedUrl: string; mime: string } | { ok: false; error: string };

function attachmentErrorKey(message: string): MessageKey {
  if (message.includes("file too large")) return "attachments.errors.tooLarge";
  if (message.includes("file type not allowed")) return "attachments.errors.badType";
  if (message.includes("too many uploads")) return "attachments.errors.tooMany";
  if (message.includes("file not uploaded")) return "attachments.errors.notUploaded";
  if (message.includes("permission denied")) return "common.noAccess";
  return "attachments.errors.failed";
}

async function failure(key: MessageKey): Promise<{ ok: false; error: string }> {
  const { t } = await getTranslator();
  return { ok: false, error: t(key) };
}

/**
 * Step 1 (DATA-06): reserve the file in the database and get a one-time upload URL. The browser
 * uploads straight to Storage, so large files never pass through the app server.
 */
export async function startAttachmentUpload(input: {
  entityType: string;
  entityId: string;
  fileName: string;
  type: string;
  size: number;
}): Promise<UploadTicket> {
  if (isDemoMode()) return failure("common.demoBanner");
  const session = await getSession();
  if (!isAttachable(input.entityType) || !UUID.test(input.entityId)) return failure("common.unexpectedError");
  if (!canAttach(session.role, input.entityType, true)) return failure("common.noAccess");
  const mime = attachmentMime(input.fileName, input.type);
  if (!mime) return failure("attachments.errors.badType");
  if (!Number.isInteger(input.size) || input.size < 1 || input.size > MAX_ATTACHMENT_BYTES) return failure("attachments.errors.tooLarge");

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("begin_attachment", {
    p_tenant: session.tenant.id,
    p_entity_type: input.entityType,
    p_entity_id: input.entityId,
    p_file_name: input.fileName.slice(0, 200),
    p_mime: mime,
    p_size: input.size,
  });
  if (error) return failure(attachmentErrorKey(error.message));
  const { id, path } = data as { id: string; path: string };
  const upload = await supabase.storage.from("attachments").createSignedUploadUrl(path);
  if (upload.error || !upload.data) {
    console.error(`attachment upload URL failed: ${upload.error?.message ?? "no data"}`.slice(0, 300));
    return failure("attachments.errors.failed");
  }
  return { ok: true, id, signedUrl: upload.data.signedUrl, mime };
}

/** Step 2: the file is in Storage; the database checks what Storage recorded and lists it. */
export async function finishAttachmentUpload(input: { id: string; entityType: string; entityId: string }): Promise<{ ok: boolean; error?: string }> {
  if (isDemoMode()) return failure("common.demoBanner");
  if (!UUID.test(input.id) || !isAttachable(input.entityType) || !UUID.test(input.entityId)) return failure("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("finish_attachment", { p_attachment: input.id });
  if (error) return failure(attachmentErrorKey(error.message));
  const page = recordPath(input.entityType, input.entityId);
  revalidatePath(page.path, page.type);
  return { ok: true };
}

/** Hides a file from the record. The database keeps who removed it and why. */
export async function removeAttachment(_prev: FormState, formData: FormData): Promise<FormState> {
  if (isDemoMode()) return { error: (await getTranslator()).t("common.demoBanner") };
  const id = String(formData.get("id") ?? "");
  const entityType = String(formData.get("entityType") ?? "");
  const entityId = String(formData.get("entityId") ?? "");
  if (!UUID.test(id) || !isAttachable(entityType) || !UUID.test(entityId)) return { error: (await failure("common.unexpectedError")).error };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("remove_attachment", { p_attachment: id, p_reason: String(formData.get("reason") ?? "").slice(0, 300) || null });
  if (error) return { error: (await failure(attachmentErrorKey(error.message))).error };
  const page = recordPath(entityType, entityId);
  revalidatePath(page.path, page.type);
  return { ok: true };
}
