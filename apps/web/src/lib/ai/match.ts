/** Matching extracted names to existing customers/items with a confidence score (VOICE-03). */

const STOP = new Set(["m/s", "ms", "messrs", "pvt", "private", "ltd", "limited", "llp", "co", "company", "and", "the", "&", "industries"]);

export function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t && !STOP.has(t));
}

/** 0–1 similarity: token overlap, with full containment ("Patel Chem" in "Patel Chem Ankleshwar") scoring high. */
export function nameScore(a: string, b: string): number {
  const ta = new Set(nameTokens(a));
  const tb = new Set(nameTokens(b));
  if (!ta.size || !tb.size) return 0;
  const inter = [...ta].filter((t) => tb.has(t) || [...tb].some((u) => u.length >= 4 && t.length >= 4 && (u.startsWith(t) || t.startsWith(u)))).length;
  const jaccard = inter / new Set([...ta, ...tb]).size;
  const contained = inter / Math.min(ta.size, tb.size);
  return Math.max(jaccard, contained === 1 ? 0.85 + 0.15 * jaccard : contained * 0.7);
}

export type Candidate<T> = { value: T; score: number };

/**
 * Best candidates for a name. `match` is set only when the top candidate is clearly ahead;
 * otherwise the person must choose (no silent wrong-customer assignment).
 */
export function matchName<T>(name: string | null, options: T[], label: (t: T) => string, phoneOf?: (t: T) => string[], phone?: string | null) {
  if (phone && phoneOf) {
    const digits = phone.replace(/\D/g, "").slice(-10);
    const byPhone = options.filter((o) => phoneOf(o).some((p) => p.endsWith(digits)));
    if (digits.length === 10 && byPhone.length === 1) return { match: byPhone[0], score: 1, candidates: [{ value: byPhone[0], score: 1 }] };
  }
  if (!name) return { match: null, score: 0, candidates: [] as Candidate<T>[] };
  const candidates = options
    .map((value) => ({ value, score: nameScore(name, label(value)) }))
    .filter((c) => c.score >= 0.34)
    .sort((x, y) => y.score - x.score)
    .slice(0, 3);
  const [top, second] = candidates;
  const clear = top && top.score >= 0.75 && (!second || top.score - second.score >= 0.15);
  return { match: clear ? top.value : null, score: top?.score ?? 0, candidates };
}
