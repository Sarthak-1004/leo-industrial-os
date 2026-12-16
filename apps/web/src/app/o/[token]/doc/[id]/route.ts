import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import { isDemoMode } from "@/lib/supabase/env";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * INV-10: a batch certificate from the order link. The database confirms the link is live and the
 * document belongs to a batch dispatched on that order; Storage only lets anonymous readers sign
 * such a file while that is true. The signed URL lasts ten minutes.
 */
export async function GET(_request: Request, ctx: RouteContext<"/o/[token]/doc/[id]">) {
  const { token, id } = await ctx.params;
  if (isDemoMode() || !/^[A-Za-z0-9_-]{43}$/.test(token) || !UUID.test(id)) return new Response("not found", { status: 404 });
  const supabase = createSupabaseAnonClient();
  const { data } = await supabase.rpc("public_order_document", { p_token: token, p_attachment: id });
  const doc = data as { path: string; file_name: string } | null;
  if (!doc) return new Response("not found", { status: 404 });
  const { data: signed, error } = await supabase.storage.from("attachments").createSignedUrl(doc.path, 600, { download: doc.file_name });
  if (error || !signed?.signedUrl) return new Response("not found", { status: 404 });
  return Response.redirect(signed.signedUrl, 302);
}
