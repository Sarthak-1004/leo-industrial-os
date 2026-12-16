import "server-only";
import type { Session } from "@/lib/auth/session";
import { can } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** TALLY-04: credit notes synced from Tally, for the customer's history (balances already include them). */
export type CreditNote = { id: string; number: string | null; noteDate: string; amount: number; narration: string | null; cancelled: boolean };

export async function listCreditNotes(session: Session, customerId: string): Promise<CreditNote[]> {
  if (!can(session, "receivables.view")) return [];
  if (session.demo) {
    if (customerId !== "demo-c1") return [];
    const day = new Date(Date.now() - 9 * 86_400_000).toISOString().slice(0, 10);
    return [{ id: "demo-cn1", number: "CN-5", noteDate: day, amount: 5_900_00, narration: "Rate difference on INV-2207", cancelled: false }];
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("credit_notes")
    .select("id, number, note_date, amount_paise, narration, status")
    .eq("customer_id", customerId)
    .order("note_date", { ascending: false })
    .limit(100);
  if (error) throw new Error(`Could not load credit notes: ${error.message}`);
  return ((data ?? []) as { id: string; number: string | null; note_date: string; amount_paise: number; narration: string | null; status: string }[]).map((n) => ({
    id: n.id,
    number: n.number,
    noteDate: n.note_date,
    amount: Number(n.amount_paise),
    narration: n.narration,
    cancelled: n.status === "cancelled",
  }));
}
