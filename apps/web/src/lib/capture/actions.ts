"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { aiLog, planCapture } from "@/lib/ai/capture";
import { getExtractor } from "@/lib/ai/extractor";
import { MAX_AUDIO_BYTES, sttConfigured, transcribe } from "@/lib/ai/stt";
import type { MessageKey } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import type { FormState } from "@/lib/auth/actions";
import { dbErrorKey } from "@/lib/auth/db-errors";
import { can, getSession } from "@/lib/auth/session";
import { captureContext } from "@/lib/data/capture";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { normalizeContactPhone, parseRupeesToPaise } from "@/lib/validation";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

async function fail(key: MessageKey): Promise<FormState> {
  const { t } = await getTranslator();
  return { error: t(key) };
}

function captureErrorKey(message: string | undefined): MessageKey {
  const m = message ?? "";
  if (m.includes("choose the customer")) return "capture.errors.chooseCustomer";
  if (m.includes("choose what this is")) return "capture.errors.chooseKind";
  if (m.includes("enquiries_check")) return "sales.errors.followUpRequired";
  return dbErrorKey(m);
}

/** Text (pasted or transcribed) → AI draft → review screen. Nothing else is saved (AI-01). */
async function draftFromText(text: string, channel: "web" | "voice"): Promise<FormState> {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (!can(session, "enquiries.create") && !can(session, "receivables.edit")) return fail("common.noAccess");
  const plan = await planCapture(text, await captureContext(session), getExtractor());
  const supabase = await createSupabaseServerClient();
  const { data: id, error } = await supabase.rpc("create_capture_draft", {
    p_tenant: session.tenant.id,
    p_channel: channel,
    p_text: text,
    p_kind: plan.kind,
    p_extracted: plan.extracted,
    p_customer: plan.customerId,
    p_confidence: plan.confidence,
  });
  if (error || typeof id !== "string") return fail(captureErrorKey(error?.message));
  await supabase.rpc("log_ai_request", { p_tenant: session.tenant.id, p: { ...aiLog(plan.ai), draft_id: id } });
  revalidatePath("/capture");
  redirect(`/capture/${id}`);
}

export async function captureFromText(_prev: FormState, f: FormData): Promise<FormState> {
  const text = str(f, "text").slice(0, 6000);
  if (text.length < 3) return fail("capture.errors.empty");
  return draftFromText(text, "web");
}

/** VOICE-01: a recorded note (≤ about 2 minutes) is transcribed and discarded. */
export async function captureFromVoice(_prev: FormState, f: FormData): Promise<FormState> {
  const audio = f.get("audio");
  if (!(audio instanceof Blob) || audio.size === 0) return fail("capture.errors.empty");
  if (audio.size > MAX_AUDIO_BYTES) return fail("capture.errors.failed");
  if (!sttConfigured()) return fail("capture.voiceOff");
  try {
    const { text } = await transcribe(audio, "voice.webm");
    return draftFromText(text, "voice");
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error; // let redirect() through
    return fail("capture.errors.failed");
  }
}

/** Confirm a draft with the reviewer's edits; runs the normal permission-checked functions. */
export async function confirmDraft(_prev: FormState, f: FormData): Promise<FormState> {
  if (isDemoMode()) return fail("common.demoBanner");
  await getSession();
  const id = str(f, "draftId");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const kind = str(f, "kind");
  const customer = str(f, "customerId");
  const lines = String(f.get("items") ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 30)
    .map((description) => ({ description }));
  let original: unknown[] = [];
  try {
    const parsed: unknown = JSON.parse(str(f, "originalLines") || "[]");
    if (Array.isArray(parsed)) original = parsed.slice(0, 30);
  } catch {
    // A damaged hidden field only loses the extracted lines; the typed items below still apply.
  }
  const keepLines = str(f, "items") === str(f, "originalItems");
  const amount = str(f, "promiseAmount");
  const phone = str(f, "prospectPhone");
  const overrides: Record<string, unknown> = {
    kind,
    customer_id: UUID.test(customer) ? customer : null,
    prospect_name: str(f, "prospectName") || null,
    customer_phone: phone ? normalizeContactPhone(phone) : null,
    requirement: str(f, "requirement") || null,
    lines: keepLines ? original : lines,
    follow_up_date: /^\d{4}-\d{2}-\d{2}$/.test(str(f, "followUp")) ? str(f, "followUp") : null,
    promise_date: /^\d{4}-\d{2}-\d{2}$/.test(str(f, "promiseDate")) ? str(f, "promiseDate") : null,
    promise_amount_paise: amount ? parseRupeesToPaise(amount) : null,
    note: str(f, "note") || null,
  };
  if ((kind === "promise" || kind === "note") && !overrides.customer_id) return fail("capture.errors.chooseCustomer");
  if (!["enquiry", "promise", "note"].includes(kind)) return fail("capture.errors.chooseKind");
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("confirm_capture", { p_draft: id, p: overrides });
  if (error) return fail(captureErrorKey(error.message));
  revalidatePath("/capture");
  const result = data as { type: string; id: string };
  redirect(
    result.type === "enquiry" ? `/sales/enquiries/${result.id}`
    : UUID.test(String(overrides.customer_id)) ? `/customers/${overrides.customer_id}?tab=timeline`
    : "/capture",
  );
}

export async function discardDraft(_prev: FormState, f: FormData): Promise<FormState> {
  if (isDemoMode()) return fail("common.demoBanner");
  await getSession();
  const id = str(f, "draftId");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  await supabase.rpc("discard_capture", { p_draft: id });
  revalidatePath("/capture");
  redirect("/capture");
}

/** AI-08: thumbs up/down on a draft, stored with the AI request log. */
export async function rateDraft(_prev: FormState, f: FormData): Promise<FormState> {
  if (isDemoMode()) return fail("common.demoBanner");
  await getSession();
  const id = str(f, "draftId");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  await supabase.rpc("rate_ai_request", { p_draft: id, p_feedback: f.get("rating") === "up" ? 1 : -1 });
  const { t } = await getTranslator();
  return { ok: true, message: t("capture.thanks") };
}
