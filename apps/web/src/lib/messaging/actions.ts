"use server";

import { revalidatePath } from "next/cache";
import type { MessageKey } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import type { FormState } from "@/lib/auth/actions";
import { dbErrorKey } from "@/lib/auth/db-errors";
import type { Permission } from "@/lib/auth/permissions";
import { can, getSession, type Session } from "@/lib/auth/session";
import { newInviteToken } from "@/lib/auth/tokens";
import { keepSubmitted } from "@/lib/form-values";
import { zonedLocalToUtc } from "@/lib/format";
import { appOrigin } from "@/lib/origin";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { sendQueuedSoon } from "@/lib/worker/send-soon";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function fail(key: MessageKey): Promise<FormState> {
  const { t } = await getTranslator();
  return { error: t(key) };
}

async function guard(permission: Permission | null): Promise<FormState | Session> {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (permission && !can(session, permission)) return fail("common.noAccess");
  return session;
}
const failed = (v: FormState | Session): v is FormState => !("tenant" in v);

export type ReminderState = FormState & { status?: string; blockReason?: string };

/** COL-06: queue a reminder through the company's WhatsApp number. */
export async function queueReminder(_prev: ReminderState, formData: FormData): Promise<ReminderState> {
  const session = await guard("reminders.send");
  if (failed(session)) return session;
  const customerId = String(formData.get("customerId") ?? "");
  const contactId = String(formData.get("contactId") ?? "");
  const tone = String(formData.get("tone") ?? "polite");
  const language = String(formData.get("language") ?? "");
  const invoices = formData.getAll("invoice").map(String).filter((id) => UUID.test(id));
  const when = String(formData.get("sendAt") ?? "");
  if (!UUID.test(customerId) || !UUID.test(contactId) || !["polite", "firm", "msme"].includes(tone) || !["en", "gu", "hi"].includes(language)) {
    return fail("common.unexpectedError");
  }
  // The picker shows the company's local time; read it in the tenant timezone, not the server's.
  const sendAt = when ? zonedLocalToUtc(when, session.tenant.timezone) : null;
  if (when && !sendAt) return fail("forms.errors.invalidDate");

  const supabase = await createSupabaseServerClient();
  const { data: id, error } = await supabase.rpc("queue_reminder", {
    p_customer: customerId,
    p_contact: contactId,
    p_tone: tone,
    p_language: language,
    p_receivables: invoices,
    p_send_at: sendAt?.toISOString() ?? null,
  });
  if (error || typeof id !== "string") return fail(dbErrorKey(error?.message));
  const { data: m } = await supabase.from("messages").select("status, block_reason").eq("id", id).single();
  revalidatePath(`/customers/${customerId}`);
  const row = (m ?? {}) as { status?: string; block_reason?: string };
  if (row.status === "queued") sendQueuedSoon();
  return { ok: row.status !== "blocked", status: row.status, blockReason: row.block_reason ?? undefined };
}

export type ShareState = FormState & { url?: string };

/** COL-08: a statement/pay link to send manually. The token is shown here once and never stored. */
export async function createStatementLink(_prev: ShareState, formData: FormData): Promise<ShareState> {
  const session = await guard("receivables.view");
  if (failed(session)) return session;
  const customerId = String(formData.get("customerId") ?? "");
  if (!UUID.test(customerId)) return fail("common.unexpectedError");
  const { token, hash } = newInviteToken();
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_statement_link", { p_customer: customerId, p_token_hash: hash, p_days: 30 });
  if (error) return fail(dbErrorKey(error.message));

  // Sent from someone's own WhatsApp: note it on the customer timeline.
  if (formData.get("logReminder") === "yes" && can(session, "receivables.edit")) {
    const { t } = await getTranslator();
    await supabase.rpc("log_activity", {
      p_customer: customerId,
      p_kind: "whatsapp",
      p_outcome: null,
      p_note: t("reminders.sentFromMyPhone"),
      p_next_action_on: null,
    });
    revalidatePath(`/customers/${customerId}`);
  }
  return { ok: true, url: `${await appOrigin()}/s/${token}` };
}

function emailErrorKey(message: string): MessageKey {
  if (message.includes("no email address")) return "emailing.errors.noEmail";
  if (message.includes("too many emails")) return "emailing.errors.tooMany";
  return dbErrorKey(message);
}

/** NOT-03: email the customer their statement; the worker adds a fresh statement link and sends it. */
export async function emailStatement(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("reminders.send");
  if (failed(session)) return session;
  const customerId = String(formData.get("customerId") ?? "");
  if (!UUID.test(customerId)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("queue_statement_email", { p_customer: customerId, p_contact: null });
  if (error) return fail(emailErrorKey(error.message));
  sendQueuedSoon();
  revalidatePath(`/customers/${customerId}`);
  const { t } = await getTranslator();
  return { ok: true, message: t("emailing.statementQueued") };
}

/** NOT-03: email an invitation that was made for an email address (again, if asked). */
export async function emailInvitation(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("users.manage");
  if (failed(session)) return session;
  const id = String(formData.get("invitationId") ?? "");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("queue_invite_email", { p_invitation: id });
  if (error) return fail(emailErrorKey(error.message));
  sendQueuedSoon();
  revalidatePath("/settings/users");
  const { t } = await getTranslator();
  return { ok: true, message: t("emailing.inviteQueued") };
}

export async function setRemindersPaused(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("customers.edit");
  if (failed(session)) return session;
  const customerId = String(formData.get("customerId") ?? "");
  if (!UUID.test(customerId)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_reminders_paused", { p_customer: customerId, p_paused: formData.get("paused") === "true" });
  if (error) return fail(dbErrorKey(error.message));
  revalidatePath(`/customers/${customerId}`);
  return { ok: true };
}

export async function cancelMessage(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("reminders.send");
  if (failed(session)) return session;
  const id = String(formData.get("messageId") ?? "");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("cancel_message", { p_message: id });
  if (error) return fail(dbErrorKey(error.message));
  revalidatePath(`/customers/${String(formData.get("customerId") ?? "")}`);
  return { ok: true };
}

/** Bulk reminders from the collections list. */
export async function queueBulkReminders(customerIds: string[]): Promise<FormState & { queued?: number; blocked?: number }> {
  const session = await guard("reminders.send");
  if (failed(session)) return session;
  const ids = customerIds.filter((id) => UUID.test(id)).slice(0, 500);
  if (ids.length === 0) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("queue_bulk_reminders", { p_tenant: session.tenant.id, p_customers: ids, p_tone: "polite" });
  if (error) return fail(dbErrorKey(error.message));
  const r = data as { queued: number; blocked: Record<string, number> };
  if (r.queued > 0) sendQueuedSoon();
  revalidatePath("/collections");
  return { ok: true, queued: r.queued, blocked: Object.values(r.blocked ?? {}).reduce((s, n) => s + n, 0) };
}

/** Settings → WhatsApp: number, UPI ID, quiet hours. */
export async function saveMessagingSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("settings.manage");
  if (failed(session)) return session;
  const { t } = await getTranslator();
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const upi = get("upiVpa");
  const phoneId = get("phoneNumberId");
  const display = get("displayNumber").replace(/\D/g, "");
  const errors: Record<string, string> = {};
  if (upi && !/^[A-Za-z0-9._-]{2,200}@[A-Za-z][A-Za-z0-9.]{1,63}$/.test(upi)) errors.upiVpa = t("whatsapp.errors.invalidUpi");
  if (phoneId && !/^\d{5,30}$/.test(phoneId)) errors.phoneNumberId = t("whatsapp.errors.invalidPhoneId");
  if (display && !/^\d{10,15}$/.test(display)) errors.displayNumber = t("whatsapp.errors.invalidDisplay");
  if (Object.keys(errors).length) return keepSubmitted(formData, { fieldErrors: errors });

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("update_messaging_settings", {
    p_tenant: session.tenant.id,
    p: {
      upi_vpa: upi,
      upi_payee_name: get("upiPayee").slice(0, 100),
      wa_phone_number_id: phoneId,
      wa_display_number: display,
      quiet_start: /^\d{2}:\d{2}$/.test(get("quietStart")) ? get("quietStart") : null,
      quiet_end: /^\d{2}:\d{2}$/.test(get("quietEnd")) ? get("quietEnd") : null,
      msme_template_enabled: formData.get("msmeTemplateEnabled") === "on",
    },
  });
  if (error) return keepSubmitted(formData, await fail(dbErrorKey(error.message)));
  revalidatePath("/settings/whatsapp");
  return { ok: true, message: t("whatsapp.saved") };
}

/** COL-07: reminder days and on/off. Turning on needs the reviewer's confirmation. */
export async function saveReminderRules(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("settings.manage");
  if (failed(session)) return session;
  const { t } = await getTranslator();
  const offsets = String(formData.get("offsets") ?? "")
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number);
  if (offsets.length === 0 || offsets.length > 8 || offsets.some((n) => !Number.isInteger(n) || n < -30 || n > 120)) {
    return keepSubmitted(formData, { fieldErrors: { offsets: t("whatsapp.errors.invalidOffsets") } });
  }
  const intent = String(formData.get("intent") ?? "save");
  const reviewed = formData.get("reviewed") === "on";
  if (intent === "on" && !reviewed) return { error: t("whatsapp.errors.reviewFirst") };

  const supabase = await createSupabaseServerClient();
  const { data: current } = await supabase.from("tenants").select("reminders_active").eq("id", session.tenant.id).single();
  const active = intent === "on" ? true : intent === "off" ? false : Boolean((current as { reminders_active?: boolean } | null)?.reminders_active);
  const { error } = await supabase.rpc("save_reminder_rules", {
    p_tenant: session.tenant.id,
    p_offsets: offsets,
    p_tone: formData.get("tone") === "firm" ? "firm" : "polite",
    p_active: active,
    p_reviewed: active ? reviewed || intent !== "on" : false,
  });
  if (error) {
    if (error.message.includes("review")) return { error: t("whatsapp.errors.reviewFirst") };
    if (error.message.includes("WhatsApp number")) return { error: t("whatsapp.errors.connectFirst") };
    return fail(dbErrorKey(error.message));
  }
  revalidatePath("/settings/whatsapp");
  return { ok: true, message: t("whatsapp.saved") };
}

export async function updateMyDigest(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard(null);
  if (failed(session)) return session;
  const time = String(formData.get("time") ?? "");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("update_my_digest", {
    p_tenant: session.tenant.id,
    p_enabled: formData.get("enabled") === "on",
    p_time: /^\d{2}:\d{2}$/.test(time) ? time : null,
  });
  if (error) return fail(dbErrorKey(error.message));
  const { t } = await getTranslator();
  return { ok: true, message: t("whatsapp.saved") };
}

export async function markAllNotificationsRead(): Promise<void> {
  if (isDemoMode()) return;
  const session = await getSession();
  const supabase = await createSupabaseServerClient();
  await supabase.rpc("mark_notifications_read", { p_tenant: session.tenant.id, p_ids: null });
  revalidatePath("/", "layout");
}
