import "server-only";
import { AnthropicExtractor } from "./anthropic";
import { HeuristicExtractor } from "./heuristic";
import type { Extractor } from "./types";

/** AI_PROVIDER=anthropic (default when ANTHROPIC_API_KEY is set) or heuristic (offline, low confidence). */
export function getExtractor(env: NodeJS.ProcessEnv = process.env): Extractor {
  const choice = env.AI_PROVIDER ?? (env.ANTHROPIC_API_KEY ? "anthropic" : "heuristic");
  return choice === "anthropic" ? new AnthropicExtractor() : new HeuristicExtractor();
}
