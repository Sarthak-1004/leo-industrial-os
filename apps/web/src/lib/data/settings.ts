import "server-only";
import { can, type Session } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type DocumentSettings = { taxDisplay: "detailed" | "summary"; units: string[]; poTerms: string | null };

const DEFAULT_UNITS = ["kg", "ltr", "nos", "MT", "KL", "drum", "bag", "box", "can", "mtr"];

/** PLAT-05: GST display, the company's units and default PO terms. */
export async function getDocumentSettings(session: Session): Promise<DocumentSettings> {
  if (session.demo) return { taxDisplay: "detailed", units: DEFAULT_UNITS, poTerms: "Delivery to our GIDC Ankleshwar works. Test certificate with every batch." };
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("tenants").select("tax_display, units, default_po_terms").eq("id", session.tenant.id).single();
  const r = (data ?? {}) as { tax_display?: string; units?: string[]; default_po_terms?: string | null };
  return {
    taxDisplay: r.tax_display === "summary" ? "summary" : "detailed",
    units: r.units?.length ? r.units : DEFAULT_UNITS,
    poTerms: r.default_po_terms ?? null,
  };
}

export const SETUP_STEPS = ["company", "tally", "team", "whatsapp", "reminder"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
export type SetupProgress = { dismissed: boolean; done: Record<SetupStep, boolean> };

/** PLAT-07: the onboarding checklist, for owners and admins (settings.view). */
export async function getSetupProgress(session: Session): Promise<SetupProgress | null> {
  if (!can(session, "settings.view")) return null;
  if (session.demo) return { dismissed: false, done: { company: true, tally: true, team: false, whatsapp: false, reminder: true } };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("onboarding_progress", { p_tenant: session.tenant.id });
  if (error || !data) return null;
  const d = data as Record<string, boolean>;
  return {
    dismissed: Boolean(d.dismissed),
    done: Object.fromEntries(SETUP_STEPS.map((s) => [s, Boolean(d[s])])) as Record<SetupStep, boolean>,
  };
}
