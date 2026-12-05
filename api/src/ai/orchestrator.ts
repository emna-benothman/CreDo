import Anthropic from "@anthropic-ai/sdk";
import { SYSTEM_PROMPT } from "./systemPrompt.js";
import { TOOL_DEFS, executeTool, type ToolContext, type UiAction } from "./tools.js";
import type { Repo } from "../domain/repo.js";

export type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown };
export interface LlmClient {
  create(p: { system: string; tools: readonly unknown[]; messages: unknown[] }): Promise<{ content: Block[]; stop_reason: string | null }>;
}
export interface HistoryItem { role: "user" | "assistant"; content: string; opEpoch?: number }

export function anthropicLlm(apiKey: string, model: string): LlmClient {
  const client = new Anthropic({ apiKey });
  const temp = process.env.LLM_TEMPERATURE ? Number(process.env.LLM_TEMPERATURE) : undefined;
  return {
    async create({ system, tools, messages }) {
      const res = await client.messages.create({
        model, max_tokens: 700, system, tools: tools as any, messages: messages as any,
        ...(temp !== undefined ? { temperature: temp } : {}),
      });
      return { content: res.content as unknown as Block[], stop_reason: res.stop_reason };
    },
  };
}

export interface OrchestratorOpts { maxVoiceTransferMillimes: number; now?: () => number }
export interface TurnResult { text: string; uiActions: UiAction[] }

const MAX_STEPS = 5;

export class Orchestrator {
  constructor(private llm: LlmClient, private repo: Repo, private opts: OrchestratorOpts) {}

  async currentOpEpoch(userId: string): Promise<number> {
    return (await this.repo.getOpEpoch?.(userId)) ?? 0;
  }

  async contactNames(userId: string): Promise<string[]> {
    return (await this.repo.listContactNames?.(userId)) ?? [];
  }

  async handle(userId: string, transcript: string, history: HistoryItem[] = []): Promise<TurnResult> {
    const epoch = await this.currentOpEpoch(userId);
    const userTranscripts = [
      ...history.filter((h) => h.role === "user" && (h.opEpoch ?? 0) === epoch).map((h) => h.content),
      transcript,
    ].slice(-3);
    const ctx: ToolContext = {
      userId, transcript, userTranscripts, repo: this.repo, maxVoiceTransferMillimes: this.opts.maxVoiceTransferMillimes,
      now: this.opts.now ?? Date.now, uiActions: [],
    };
    // L'historique ne contient que du texte (jamais de blocs d'outils) : pas d'appariement cassé.
    const messages: unknown[] = [...history.slice(-10).map(({ role, content }) => ({ role, content })), { role: "user", content: transcript }];

    for (let step = 0; step < MAX_STEPS; step++) {
      const res = await this.llm.create({ system: SYSTEM_PROMPT, tools: TOOL_DEFS, messages });
      messages.push({ role: "assistant", content: res.content });
      const uses = res.content.filter((b): b is Extract<Block, { type: "tool_use" }> => b.type === "tool_use");
      if (res.stop_reason !== "tool_use" || uses.length === 0) {
        const text = res.content.filter((b) => b.type === "text").map((b: any) => b.text).join(" ").trim();
        return { text: text || "Désolé, je n'ai pas compris. Peux-tu répéter ?", uiActions: ctx.uiActions };
      }
      const results = [];
      for (const u of uses) {
        const out = await executeTool(ctx, u.name, u.input);
        results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(out) });
      }
      messages.push({ role: "user", content: results });
    }
    return { text: "Désolé, je n'arrive pas à terminer cette demande. Peux-tu reformuler ?", uiActions: ctx.uiActions };
  }
}
