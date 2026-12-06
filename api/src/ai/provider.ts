import { anthropicLlm, type LlmClient } from "./orchestrator.js";
import { geminiLlm } from "./gemini.js";

export type LlmProvider = "gemini" | "anthropic";

export interface LlmEnv {
  LLM_PROVIDER?: string;
  GEMINI_API_KEY?: string; GEMINI_MODEL?: string;
  ANTHROPIC_API_KEY?: string; ANTHROPIC_MODEL?: string;
}

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";

/**
 * Choix du fournisseur : LLM_PROVIDER s'il est renseigné, sinon Gemini dès que GEMINI_API_KEY est présente,
 * sinon Anthropic. Renvoie null si aucune clé n'est disponible (l'appelant décide quoi faire).
 */
export function resolveLlm(env: LlmEnv): { provider: LlmProvider; model: string; llm: LlmClient } | null {
  const forced = (env.LLM_PROVIDER ?? "").trim().toLowerCase();
  if (forced && forced !== "gemini" && forced !== "anthropic")
    throw new Error(`LLM_PROVIDER inconnu : « ${forced} » (attendu : gemini | anthropic)`);
  const provider: LlmProvider | "" = (forced as LlmProvider) || (env.GEMINI_API_KEY ? "gemini" : env.ANTHROPIC_API_KEY ? "anthropic" : "");
  if (!provider) return null;
  if (provider === "gemini") {
    if (!env.GEMINI_API_KEY) throw new Error("LLM_PROVIDER=gemini mais GEMINI_API_KEY est vide");
    const model = env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
    return { provider, model, llm: geminiLlm(env.GEMINI_API_KEY, model) };
  }
  if (!env.ANTHROPIC_API_KEY) throw new Error("LLM_PROVIDER=anthropic mais ANTHROPIC_API_KEY est vide");
  const model = env.ANTHROPIC_MODEL || DEFAULT_ANTHROPIC_MODEL;
  return { provider, model, llm: anthropicLlm(env.ANTHROPIC_API_KEY, model) };
}
