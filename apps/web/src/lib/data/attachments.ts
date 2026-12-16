import "server-only";
import { type AttachableType, canAttach, opensInline } from "@/lib/attachments/entities";
import type { Session } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type Attachment = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  uploadedBy: string | null;
  /** Signed for 10 minutes; null in demo mode. */
  url: string | null;
};

const SIGNED_SECONDS = 600;

/** A record's files (DATA-06), newest first, each with a short-lived signed link. */
export async function listAttachments(session: Session, type: AttachableType, entityId: string): Promise<Attachment[]> {
  if (!canAttach(session.role, type, false)) return [];
  if (session.demo) return demoAttachments(type, entityId);

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("attachments")
    .select("id, file_name, mime_type, size_bytes, created_at, uploaded_by, storage_path")
    .eq("tenant_id", session.tenant.id)
    .eq("entity_type", type)
    .eq("entity_id", entityId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(`Could not load attachments: ${error.message}`);
  const rows = (data ?? []) as {
    id: string; file_name: string; mime_type: string; size_bytes: number | null; created_at: string; uploaded_by: string | null; storage_path: string;
  }[];
  if (rows.length === 0) return [];

  const uploaderIds = [...new Set(rows.map((r) => r.uploaded_by).filter((x): x is string => x !== null))];
  const [{ data: profiles }, links] = await Promise.all([
    supabase.from("profiles").select("id, display_name, phone, email").in("id", uploaderIds),
    Promise.all(rows.map((r) =>
      supabase.storage.from("attachments").createSignedUrl(r.storage_path, SIGNED_SECONDS,
        opensInline(r.mime_type) ? undefined : { download: r.file_name }))),
  ]);
  const names = new Map(((profiles ?? []) as { id: string; display_name: string | null; phone: string | null; email: string | null }[])
    .map((p) => [p.id, p.display_name ?? p.email ?? (p.phone ? `+${p.phone}` : null)]));

  return rows.map((r, i) => ({
    id: r.id,
    fileName: r.file_name,
    mimeType: r.mime_type,
    sizeBytes: Number(r.size_bytes ?? 0),
    createdAt: r.created_at,
    uploadedBy: r.uploaded_by ? (names.get(r.uploaded_by) ?? null) : null,
    url: links[i].data?.signedUrl ?? null,
  }));
}

function demoAttachments(type: AttachableType, entityId: string): Attachment[] {
  if (type !== "customer" || entityId !== "demo-c1") return [];
  const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  return [
    { id: "demo-a1", fileName: "Patel PO 4471.pdf", mimeType: "application/pdf", sizeBytes: 184_320, createdAt: at(3), uploadedBy: "Rajeshbhai K.", url: null },
    { id: "demo-a2", fileName: "GST certificate.jpg", mimeType: "image/jpeg", sizeBytes: 912_004, createdAt: at(40), uploadedBy: "Rajeshbhai K.", url: null },
  ];
}
