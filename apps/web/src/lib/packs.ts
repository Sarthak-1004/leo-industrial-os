import type { Locale } from "@/i18n/config";

/**
 * Vertical packs: settings bundles that make Leo speak an industry's language (PRD 5.2, 12.2).
 * Configuration only; no customer-specific code. Chemicals is the first vertical; industrial
 * distribution is the second.
 */
export const PACKS = ["general", "chemicals", "distribution"] as const;
export type Pack = (typeof PACKS)[number];

export type PackDefinition = {
  /** Units suggested on items (packing units with conversions are set per item). */
  units: string[];
  /** Item categories suggested when adding items. */
  categories: string[];
  /** New items track batches (lot, mfg and expiry dates, COA per batch). */
  batchesByDefault: boolean;
  /** Default quotation terms, filled in only when the company has none. */
  terms: Record<Locale, string> | null;
};

export const PACK_DEFINITIONS: Record<Pack, PackDefinition> = {
  general: { units: ["kg", "nos", "litre", "metre"], categories: [], batchesByDefault: false, terms: null },
  chemicals: {
    units: ["kg", "MT", "litre", "KL", "drum", "bag", "carboy", "IBC", "tanker"],
    categories: ["Acids", "Alkalis", "Solvents", "Intermediates", "Dyes & pigments", "Specialty chemicals"],
    batchesByDefault: true,
    terms: {
      en: "Prices ex-works, GST extra. Payment 30 days from LR date. Freight: to pay. Packing in HDPE drums unless stated. COA supplied with every batch. Validity as shown above.",
      gu: "ભાવ એક્સ-વર્ક્સ, GST અલગ. LR તારીખથી 30 દિવસમાં ચુકવણી. ભાડું: ટુ પે. અન્યથા જણાવ્યા સિવાય HDPE ડ્રમમાં પેકિંગ. દરેક બેચ સાથે COA. માન્યતા ઉપર જણાવ્યા મુજબ.",
      hi: "भाव एक्स-वर्क्स, GST अलग. LR तिथि से 30 दिन में भुगतान. भाड़ा: टू पे. अन्यथा न बताया हो तो HDPE ड्रम में पैकिंग. हर बैच के साथ COA. वैधता ऊपर बताए अनुसार.",
    },
  },
  distribution: {
    units: ["nos", "box", "carton", "pack", "dozen", "set", "kg", "litre", "metre"],
    categories: ["Fast moving", "Slow moving", "Consumables", "Spares", "Tools"],
    batchesByDefault: false,
    terms: {
      en: "Prices include delivery within city limits, GST extra. Payment 30 days from invoice. Goods once sold are taken back only if unopened, within 7 days. Validity as shown above.",
      gu: "શહેરની હદમાં ડિલિવરી સાથે ભાવ, GST અલગ. બિલ તારીખથી 30 દિવસમાં ચુકવણી. વેચાયેલ માલ ફક્ત ન ખોલેલો હોય તો 7 દિવસમાં પાછો લેવાશે. માન્યતા ઉપર જણાવ્યા મુજબ.",
      hi: "शहर की सीमा में डिलीवरी सहित भाव, GST अलग. बिल तिथि से 30 दिन में भुगतान. बेचा गया माल केवल न खुला हो तो 7 दिन में वापस लिया जाएगा. वैधता ऊपर बताए अनुसार.",
    },
  },
};

export function isPack(value: unknown): value is Pack {
  return typeof value === "string" && (PACKS as readonly string[]).includes(value);
}

/** The company's units first, then the pack's, without duplicates (case-insensitive). */
export function suggestedUnits(companyUnits: string[], pack: Pack): string[] {
  const seen = new Set<string>();
  return [...companyUnits, ...PACK_DEFINITIONS[pack].units].filter((u) => {
    const k = u.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
