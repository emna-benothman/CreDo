import Anthropic from "@anthropic-ai/sdk";
import { SYSTEM_PROMPT, CHILD_SYSTEM_PROMPT } from "./systemPrompt.js";
import { toolDefsFor, executeTool, type ToolContext, type UiAction } from "./tools.js";
import type { Repo } from "../domain/repo.js";
import { millimesToDerja, withSpokenAmounts } from "../domain/amounts.js";

export type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown };
export interface LlmParams { system: string; tools: readonly unknown[]; messages: unknown[]; signal?: AbortSignal }
export interface LlmClient {
  create(p: LlmParams): Promise<{ content: Block[]; stop_reason: string | null }>;
  createStream?(p: LlmParams, onTextDelta: (delta: string) => void): Promise<{ content: Block[]; stop_reason: string | null }>;
}
export interface HistoryItem { role: "user" | "assistant"; content: string; opEpoch?: number }

/**
 * Cache de prompt : l'ordre de rendu est tools -> system -> messages. Un point de cache sur le bloc system
 * couvre donc les outils ET le prompt système (figés tous les deux). À vérifier avec LLM_LOG_USAGE=1
 * (cache_read > 0) : sous le minimum cacheable du modèle, le cache est ignoré sans erreur.
 */
export function llmRequestParams(model: string, system: string, tools: readonly unknown[], messages: unknown[], temperature?: number) {
  return {
    model, max_tokens: 700,
    system: [{ type: "text" as const, text: system, cache_control: { type: "ephemeral" as const } }],
    tools: tools as any, messages: messages as any,
    ...(temperature !== undefined ? { temperature } : {}),
  };
}

export function anthropicLlm(apiKey: string, model: string): LlmClient {
  const client = new Anthropic({ apiKey });
  const temp = process.env.LLM_TEMPERATURE ? Number(process.env.LLM_TEMPERATURE) : undefined;
  const baseParams = (system: string, tools: readonly unknown[], messages: unknown[]) =>
    llmRequestParams(model, system, tools, messages, temp);
  const logUsage = (u: any) => {
    if (process.env.LLM_LOG_USAGE === "1" && u)
      console.log(`llm usage: in=${u.input_tokens} cache_read=${u.cache_read_input_tokens ?? 0} cache_write=${u.cache_creation_input_tokens ?? 0} out=${u.output_tokens}`);
  };
  return {
    async create({ system, tools, messages, signal }) {
      const res = await client.messages.create(baseParams(system, tools, messages), signal ? { signal } : undefined);
      logUsage(res.usage);
      return { content: res.content as unknown as Block[], stop_reason: res.stop_reason };
    },
    async createStream({ system, tools, messages, signal }, onTextDelta) {
      const stream = client.messages.stream(baseParams(system, tools, messages), signal ? { signal } : undefined);
      stream.on("text", (delta) => onTextDelta(delta));
      const res = await stream.finalMessage();
      logUsage(res.usage);
      return { content: res.content as unknown as Block[], stop_reason: res.stop_reason };
    },
  };
}

export interface OrchestratorOpts { maxVoiceTransferMillimes: number; now?: () => number }
export interface TurnResult { text: string; uiActions: UiAction[]; interrupted?: boolean }

const MAX_STEPS = 5;

export class Orchestrator {
  constructor(private llm: LlmClient, private repo: Repo, private opts: OrchestratorOpts) {}

  async currentOpEpoch(userId: string): Promise<number> {
    return (await this.repo.getOpEpoch?.(userId)) ?? 0;
  }

  /**
   * Phrase prononcée après une confirmation RÉUSSIE (vérifiée côté serveur, jamais sur la parole du client) :
   * texte fixe, sans LLM, montant écrit de façon déterministe.
   */
  async confirmationSpeech(userId: string, opId: string): Promise<string | null> {
    const op = await this.repo.getPending(userId, opId);
    if (!op || op.status !== "confirmed") return null;
    return `مبروك، العملية تعدّات! رصيدك توّا ${millimesToDerja(await this.repo.getBalance(userId))}.`;
  }

  async contactNames(userId: string): Promise<string[]> {
    return (await this.repo.listContactNames?.(userId)) ?? [];
  }

  async handle(
    userId: string,
    transcript: string,
    history: HistoryItem[] = [],
    onSentence?: (sentence: string) => void,
    signal?: AbortSignal,
  ): Promise<TurnResult> {
    const epoch = await this.currentOpEpoch(userId);
    const userTranscripts = [
      ...history.filter((h) => h.role === "user" && (h.opEpoch ?? 0) === epoch).map((h) => h.content),
      transcript,
    ].slice(-3);
    // Le rôle vient du backend, jamais du modèle ni du client.
    const accountKind = (await this.repo.getAccountKind?.(userId)) ?? "adult";
    const system = accountKind === "child" ? CHILD_SYSTEM_PROMPT : SYSTEM_PROMPT;
    const tools = toolDefsFor(accountKind);
    const ctx: ToolContext = {
      userId, accountKind, transcript, userTranscripts, repo: this.repo, maxVoiceTransferMillimes: this.opts.maxVoiceTransferMillimes,
      now: this.opts.now ?? Date.now, uiActions: [],
    };
    // L'historique ne contient que du texte (jamais de blocs d'outils) : pas d'appariement cassé.
    // Une opération confirmée/annulée depuis (epoch différent) rend périmés les soldes et montants déjà dits :
    // on le signale au modèle pour qu'il relise les données avec les outils au lieu de répondre de mémoire.
    const recent = history.slice(-10);
    const stale = recent.some((h) => (h.opEpoch ?? 0) !== epoch);
    const current = stale
      ? `${transcript}\n\n[Note système : une opération a été confirmée ou annulée depuis les messages précédents. Tout solde, montant ou état cité plus haut est PÉRIMÉ : relis-le avec les outils avant de répondre.]`
      : transcript;
    const messages: unknown[] = [...recent.map(({ role, content }) => ({ role, content })), { role: "user", content: current }];

    const spoken: string[] = [];
    const interrupted = (): TurnResult => ({
      text: spoken.join(" ").trim(), uiActions: ctx.uiActions, interrupted: true,
    });
    const emit = (sentence: string) => { spoken.push(sentence); onSentence!(sentence); };

    for (let step = 0; step < MAX_STEPS; step++) {
      if (signal?.aborted) return interrupted();
      let buf = "";
      const params = { system, tools, messages, ...(signal ? { signal } : {}) };
      let res: Awaited<ReturnType<LlmClient["create"]>>;
      try {
        res = this.llm.createStream && onSentence
          ? await this.llm.createStream(params, (delta) => {
              if (signal?.aborted) return;
              buf += delta;
              // Une phrase complète à la fois (chaque phrase = un appel de synthèse vocale : on n'émiette pas plus).
              for (;;) {
                const m = /^(.*?[.!?؟\n])(\s+|$)/.exec(buf);
                if (!m || !m[1]!.trim()) break;
                emit(m[1]!.trim());
                buf = buf.slice(m[0].length);
              }
            })
          : await this.llm.create(params);
      } catch (e) {
        if (signal?.aborted) return interrupted();
        throw e;
      }
      // Interruption pendant la génération : on n'exécute AUCUN outil demandé après coup.
      if (signal?.aborted) return interrupted();
      messages.push({ role: "assistant", content: res.content });
      const uses = res.content.filter((b): b is Extract<Block, { type: "tool_use" }> => b.type === "tool_use");
      if (res.stop_reason !== "tool_use" || uses.length === 0) {
        if (onSentence && buf.trim()) emit(buf.trim());
        const text = res.content.filter((b) => b.type === "text").map((b: any) => b.text).join(" ").trim();
        return { text: text || "سامحني، ما فهمتكش. تنجم تعاودهالي؟", uiActions: ctx.uiActions };
      }
      const results = [];
      for (const u of uses) {
        // Montants déjà écrits en derja (…_a_dire) : le modèle les recopie au lieu de convertir les chiffres lui-même.
        const out = withSpokenAmounts(await executeTool(ctx, u.name, u.input));
        results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(out) });
      }
      messages.push({ role: "user", content: results });
    }
    return { text: "سامحني، ما نجمتش نكمّل الطلب هذا. قولهالي بطريقة أخرى؟", uiActions: ctx.uiActions };
  }
}
