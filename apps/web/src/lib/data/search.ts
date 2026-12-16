import "server-only";
import type { Session } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { customerBalances } from "@/lib/data/demo";

export const SEARCH_TYPES = [
  "customer",
  "invoice",
  "supplier",
  "enquiry",
  "quotation",
  "order",
  "purchase_order",
  "item",
  "job_work",
] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];
export type SearchHit = {
  type: SearchType;
  id: string;
  title: string;
  subtitle: string | null;
};

/** Where each kind of hit opens. Invoices open their customer's page. */
export function hitHref(hit: SearchHit): string {
  switch (hit.type) {
    case "customer":
    case "invoice":
      return `/customers/${hit.id}`;
    case "supplier":
      return `/purchasing/suppliers/${hit.id}`;
    case "enquiry":
      return `/sales/enquiries/${hit.id}`;
    case "quotation":
      return `/sales/quotations/${hit.id}`;
    case "order":
      return `/sales/orders/${hit.id}`;
    case "purchase_order":
      return `/purchasing/orders/${hit.id}`;
    case "item":
      return `/inventory/${hit.id}`;
    case "job_work":
      return `/job-work/${hit.id}`;
  }
}

/**
 * DATA-05: one search across the company's records. The database function runs with the
 * caller's rights, so each role only finds what it can already open.
 */
export async function globalSearch(session: Session, q: string): Promise<SearchHit[]> {
  const query = q.trim().slice(0, 80);
  if (query.length < 2) return [];
  if (session.demo) {
    const needle = query.toLowerCase();
    return customerBalances(session.tenant.timezone)
      .filter((c) => [c.name, c.code, c.city, c.gstin].some((v) => v?.toLowerCase().includes(needle)))
      .slice(0, 5)
      .map((c) => ({
        type: "customer" as const,
        id: c.id,
        title: c.name,
        subtitle: [c.code, c.city, c.gstin].filter(Boolean).join(" · ") || null,
      }));
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("global_search", {
    p_tenant: session.tenant.id,
    p_q: query,
    p_limit: 5,
  });
  if (error) throw new Error(`Search failed: ${error.message}`);
  const known = new Set<string>(SEARCH_TYPES);
  return (
    (data ?? []) as {
      type: string;
      id: string;
      title: string | null;
      subtitle: string | null;
    }[]
  )
    .filter((h) => known.has(h.type))
    .map((h) => ({
      type: h.type as SearchType,
      id: h.id,
      title: h.title ?? "—",
      subtitle: h.subtitle || null,
    }));
}
