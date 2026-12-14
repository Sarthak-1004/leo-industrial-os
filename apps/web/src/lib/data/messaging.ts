import "server-only";
import type { Session } from "@/lib/auth/session";
import { todayIso } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type MessagingSettings = {
  phoneNumberId: string | null;
  displayNumber: string | null;
  upiVpa: string | null;
  upiPayee: string | null;
  quietStart: string;
  quietEnd: string;
  reminderOffsets: number[];
  reminderTone: "polite" | "firm";
  remindersActive: boolean;
  reviewedAt: string | null;
  msmeTemplateEnabled: boolean;
};

export type MessageStatus = "queued" | "sending" | "sent" | "delivered" | "read" | "failed" | "blocked" | "cancelled" | "received";
export type CustomerMessage = {
  id: string;
  direction: "out" | "in";
  kind: string;
  template: string | null;
  status: MessageStatus;
  blockReason: string | null;
  toPhone: string | null;
  /** NOT-03: statements can also go by email. */
  channel: "whatsapp" | "email";
  toEmail: string | null;
  text: string | null;
  error: string | null;
  createdAt: string;
  createdBy: string | null;
};

export type Notification = { id: string; kind: string; params: Record<string, string | number>; link: string | null; createdAt: string; read: boolean };

const DEMO_SETTINGS: MessagingSettings = {
  phoneNumberId: null,
  displayNumber: null,
  upiVpa: "ankleshwarchem@hdfcbank",
  upiPayee: "Ankleshwar ChemWorks",
  quietStart: "19:00",
  quietEnd: "09:00",
  reminderOffsets: [-3, 0, 7, 15],
  reminderTone: "polite",
  remindersActive: false,
  reviewedAt: null,
  msmeTemplateEnabled: false,
};

export async function getMessagingSettings(session: Session): Promise<MessagingSettings> {
  if (session.demo) return DEMO_SETTINGS;
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("tenants")
    .select("wa_phone_number_id, wa_display_number, upi_vpa, upi_payee_name, quiet_start, quiet_end, reminder_offsets, reminder_tone, reminders_active, reminders_reviewed_at, msme_template_enabled")
    .eq("id", session.tenant.id)
    .single();
  if (error || !data) throw new Error(`Could not load messaging settings: ${error?.message}`);
  const r = data as Record<string, unknown>;
  return {
    phoneNumberId: (r.wa_phone_number_id as string | null) ?? null,
    displayNumber: (r.wa_display_number as string | null) ?? null,
    upiVpa: (r.upi_vpa as string | null) ?? null,
    upiPayee: (r.upi_payee_name as string | null) ?? null,
    quietStart: String(r.quiet_start).slice(0, 5),
    quietEnd: String(r.quiet_end).slice(0, 5),
    reminderOffsets: (r.reminder_offsets as number[]) ?? [],
    reminderTone: r.reminder_tone as MessagingSettings["reminderTone"],
    remindersActive: Boolean(r.reminders_active),
    reviewedAt: (r.reminders_reviewed_at as string | null) ?? null,
    msmeTemplateEnabled: Boolean(r.msme_template_enabled),
  };
}

export async function getCustomerMessages(session: Session, customerId: string): Promise<CustomerMessage[]> {
  if (session.demo) {
    const at = (days: number) => `${new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)}T04:45:00.000Z`;
    return customerId === "demo-c1"
      ? [{ id: "demo-m1", direction: "out", kind: "reminder", template: "payment_reminder_firm", status: "read", blockReason: null, toPhone: "919825133410", channel: "whatsapp", toEmail: null, text: null, error: null, createdAt: at(1), createdBy: "demo" },
         { id: "demo-m2", direction: "out", kind: "statement", template: null, status: "sent", blockReason: null, toPhone: null, channel: "email", toEmail: "accounts@patelchem.example", text: null, error: null, createdAt: at(6), createdBy: "demo" }]
      : [];
  }
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("messages")
    .select("id, direction, kind, template, status, block_reason, to_phone, from_phone, channel, to_email, params, error, created_at, created_by")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false })
    .limit(100);
  return ((data ?? []) as Record<string, unknown>[]).map((m) => ({
    id: String(m.id),
    direction: m.direction as CustomerMessage["direction"],
    kind: String(m.kind),
    template: (m.template as string | null) ?? null,
    status: m.status as MessageStatus,
    blockReason: (m.block_reason as string | null) ?? null,
    toPhone: (m.to_phone as string | null) ?? (m.from_phone as string | null) ?? null,
    channel: m.channel === "email" ? "email" : "whatsapp",
    toEmail: (m.to_email as string | null) ?? null,
    text: m.direction === "in" ? String((m.params as { text?: string })?.text ?? "") : null,
    error: (m.error as string | null) ?? null,
    createdAt: String(m.created_at),
    createdBy: (m.created_by as string | null) ?? null,
  }));
}

export async function getNotifications(session: Session, limit = 50): Promise<Notification[]> {
  if (session.demo) return [];
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("notifications")
    .select("id, kind, params, link, created_at, read_at")
    .eq("tenant_id", session.tenant.id)
    .order("created_at", { ascending: false })
    .limit(limit);
  return ((data ?? []) as Record<string, unknown>[]).map((n) => ({
    id: String(n.id),
    kind: String(n.kind),
    params: (n.params as Notification["params"]) ?? {},
    link: (n.link as string | null) ?? null,
    createdAt: String(n.created_at),
    read: n.read_at !== null,
  }));
}

export async function getUnreadCount(session: Session): Promise<number> {
  if (session.demo) return 0;
  const supabase = await createSupabaseServerClient();
  const { count } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", session.tenant.id)
    .is("read_at", null);
  return count ?? 0;
}

export type CadencePreviewRow = { customerId: string; customerName: string; invoices: number; amountPaise: number; blockedReason: string | null };

export async function getCadencePreview(session: Session, offsets: number[]): Promise<CadencePreviewRow[]> {
  if (session.demo) return [];
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.rpc("preview_cadence", { p_tenant: session.tenant.id, p_offsets: offsets });
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    customerId: String(r.customer_id),
    customerName: String(r.customer_name),
    invoices: Number(r.invoices),
    amountPaise: Number(r.amount_paise),
    blockedReason: (r.blocked_reason as string | null) ?? null,
  }));
}

export type MessageCosts = { sent: number; delivered: number; read: number; failed: number; blocked: number; costPaise: number };

export async function getMessageCosts(session: Session): Promise<MessageCosts> {
  if (session.demo) return { sent: 0, delivered: 0, read: 0, failed: 0, blocked: 0, costPaise: 0 };
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.rpc("message_costs", { p_tenant: session.tenant.id, p_month: todayIso(session.tenant.timezone) });
  const r = (data ?? {}) as Record<string, number>;
  return { sent: Number(r.sent ?? 0), delivered: Number(r.delivered ?? 0), read: Number(r.read ?? 0), failed: Number(r.failed ?? 0), blocked: Number(r.blocked ?? 0), costPaise: Number(r.cost_paise ?? 0) };
}

export type MyDigest = { enabled: boolean; time: string; phone: string | null };

export async function getMyDigest(session: Session): Promise<MyDigest> {
  // Same defaults as app.digest_default: everyone with a daily job gets their role's digest.
  const roleDefault = ["owner", "admin", "accounts", "sales_manager", "sales_executive", "store"].includes(session.role);
  if (session.demo) return { enabled: roleDefault, time: "08:30", phone: session.user.phone };
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("memberships")
    .select("digest_enabled, digest_time")
    .eq("tenant_id", session.tenant.id)
    .eq("user_id", session.user.id)
    .single();
  const r = (data ?? {}) as Record<string, unknown>;
  return { enabled: (r.digest_enabled as boolean | null) ?? roleDefault, time: String(r.digest_time ?? "08:30").slice(0, 5), phone: session.user.phone };
}
