import "server-only";

/**
 * GSTIN details from a licensed GST data provider (CRM-06). Leo does not scrape the GST portal.
 * Configure GST_LOOKUP_URL with a {gstin} placeholder, and GST_LOOKUP_KEY (sent as a Bearer token,
 * or in the header named by GST_LOOKUP_HEADER). Most providers return the GSTN taxpayer fields
 * (lgnm, tradeNam, sts, pradr), sometimes wrapped in another object; both are understood.
 */
export type GstinDetails = {
  legalName: string;
  tradeName: string | null;
  status: string | null;
  address: string | null;
  city: string | null;
  pincode: string | null;
  stateCode: string;
};

type Taxpayer = {
  lgnm?: string;
  tradeNam?: string;
  sts?: string;
  pradr?: { adr?: string; addr?: Record<string, string | undefined> };
};

function findTaxpayer(value: unknown, depth = 0): Taxpayer | null {
  if (!value || typeof value !== "object" || depth > 3) return null;
  if (typeof (value as Taxpayer).lgnm === "string") return value as Taxpayer;
  for (const v of Object.values(value)) {
    const found = findTaxpayer(v, depth + 1);
    if (found) return found;
  }
  return null;
}

export function parseGstinResponse(gstin: string, body: unknown): GstinDetails | null {
  const tp = findTaxpayer(body);
  if (!tp?.lgnm) return null;
  const a = tp.pradr?.addr ?? {};
  const parts = [a.bno, a.bnm, a.flno, a.st, a.loc].map((x) => x?.trim()).filter(Boolean);
  const clean = (s: string | undefined) => (s && s.trim() ? s.trim() : null);
  return {
    legalName: tp.lgnm.trim(),
    tradeName: clean(tp.tradeNam),
    status: clean(tp.sts),
    address: parts.length ? parts.join(", ") : clean(tp.pradr?.adr),
    city: clean(a.dst) ?? clean(a.city) ?? clean(a.loc),
    pincode: clean(a.pncd),
    stateCode: gstin.slice(0, 2),
  };
}

/** "unconfigured" when no provider is set up; null when the GSTIN is not found or the provider fails. */
export async function lookupGstin(gstin: string, env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): Promise<GstinDetails | null | "unconfigured"> {
  const url = env.GST_LOOKUP_URL;
  const key = env.GST_LOOKUP_KEY;
  if (!url || !url.includes("{gstin}") || !key) return "unconfigured";
  const header = env.GST_LOOKUP_HEADER?.trim();
  try {
    const res = await fetchImpl(url.replace("{gstin}", encodeURIComponent(gstin)), {
      headers: { accept: "application/json", ...(header ? { [header]: key } : { authorization: `Bearer ${key}` }) },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    return parseGstinResponse(gstin, await res.json());
  } catch {
    return null;
  }
}
