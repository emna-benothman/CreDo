/**
 * Client LLM Google Gemini (API REST generativelanguage, sans dépendance) derrière l'interface LlmClient.
 *
 * L'orchestrateur parle le format « Anthropic » (blocs text / tool_use / tool_result) ; ce module traduit
 * aller-retour vers le format Gemini (parts text / functionCall / functionResponse). Toute la logique métier
 * et les garde-fous (préparation seulement, confirmation humaine, vérification des montants, rôle enfant)
 * restent dans l'orchestrateur et les outils : le fournisseur de LLM ne change rien à la sécurité.
 *
 * Les « thought signatures » que Gemini attache aux appels de fonction doivent lui être renvoyées telles
 * quelles au tour suivant : chaque bloc conserve donc la part Gemini d'origine dans `_geminiPart`.
 */
import type { Block, LlmClient, LlmParams } from "./orchestrator.js";

const API_BASE = "https://generativelanguage.googleapis.com/v1beta";

type GeminiPart = Record<string, any>;
interface GeminiContent { role: "user" | "model"; parts: GeminiPart[] }
type AnyBlock = Block & { _geminiPart?: GeminiPart };

interface ToolDef { name: string; description?: string; input_schema?: unknown }

export function toGeminiTools(tools: readonly unknown[]) {
  const decls = (tools as ToolDef[]).map((t) => ({
    name: t.name,
    description: t.description ?? "",
    // JSON Schema complet (types multiples, enum sans type…) : pas le sous-ensemble OpenAPI de `parameters`.
    parametersJsonSchema: t.input_schema ?? { type: "object", properties: {} },
  }));
  return decls.length ? [{ functionDeclarations: decls }] : undefined;
}

/** Messages au format orchestrateur -> contents Gemini. */
export function toGeminiContents(messages: unknown[]): GeminiContent[] {
  const toolNames = new Map<string, string>(); // tool_use_id -> nom (Gemini répond par nom, pas par id)
  const out: GeminiContent[] = [];
  for (const raw of messages as { role: string; content: unknown }[]) {
    const role = raw.role === "assistant" ? "model" : "user";
    const parts: GeminiPart[] = [];
    if (typeof raw.content === "string") {
      if (raw.content) parts.push({ text: raw.content });
    } else {
      for (const b of raw.content as any[]) {
        if (b.type === "text") parts.push(b._geminiPart ?? { text: b.text });
        else if (b.type === "tool_use") {
          toolNames.set(b.id, b.name);
          parts.push(b._geminiPart ?? { functionCall: { name: b.name, args: b.input ?? {} } });
        } else if (b.type === "tool_result") {
          let response: unknown;
          try { response = JSON.parse(b.content); } catch { response = b.content; }
          parts.push({
            functionResponse: {
              name: toolNames.get(b.tool_use_id) ?? "unknown_tool",
              response: response !== null && typeof response === "object" && !Array.isArray(response) ? response : { result: response },
            },
          });
        }
      }
    }
    if (!parts.length) continue;
    // Gemini refuse deux contenus consécutifs du même rôle : on fusionne.
    const last = out[out.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else out.push({ role, parts });
  }
  return out;
}

/** Parts Gemini -> blocs orchestrateur. */
export function fromGeminiParts(parts: GeminiPart[], idPrefix: string): AnyBlock[] {
  const blocks: AnyBlock[] = [];
  let n = 0;
  for (const p of parts) {
    if (p.thought) continue; // résumé de raisonnement éventuel : jamais prononcé
    if (p.functionCall) {
      blocks.push({ type: "tool_use", id: `${idPrefix}_${n++}`, name: p.functionCall.name, input: p.functionCall.args ?? {}, _geminiPart: p });
    } else if (typeof p.text === "string" && p.text) {
      blocks.push({ type: "text", text: p.text, _geminiPart: p });
    }
  }
  return blocks;
}

function stopReason(blocks: AnyBlock[], finishReason: string | undefined): string {
  if (blocks.some((b) => b.type === "tool_use")) return "tool_use";
  if (finishReason === "MAX_TOKENS") return "max_tokens";
  return "end_turn";
}

let callSeq = 0;

export function geminiLlm(apiKey: string, model: string, fetchImpl: typeof fetch = fetch): LlmClient {
  const temp = process.env.LLM_TEMPERATURE ? Number(process.env.LLM_TEMPERATURE) : undefined;
  const maxOutputTokens = Number(process.env.GEMINI_MAX_OUTPUT_TOKENS || 2048); // inclut le raisonnement des modèles « thinking »
  // Un modèle surchargé peut ne jamais répondre : on coupe pour que l'utilisateur ait un message d'erreur.
  const timeoutMs = Number(process.env.GEMINI_TIMEOUT_MS || 20_000);
  const body = ({ system, tools, messages }: LlmParams) => ({
    systemInstruction: { parts: [{ text: system }] },
    contents: toGeminiContents(messages),
    tools: toGeminiTools(tools),
    toolConfig: { functionCallingConfig: { mode: "AUTO" } },
    generationConfig: { maxOutputTokens, ...(temp !== undefined ? { temperature: temp } : {}) },
  });
  const request = async (method: string, p: LlmParams) => {
    const res = await fetchImpl(`${API_BASE}/models/${encodeURIComponent(model)}:${method}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body(p)),
      signal: p.signal ? AbortSignal.any([p.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      let detail = "";
      try { detail = ((await res.json()) as any)?.error?.message ?? ""; } catch { /* corps non JSON */ }
      throw new Error(`Gemini ${res.status}${detail ? ` : ${detail}` : ""}`);
    }
    return res;
  };
  const logUsage = (u: any) => {
    if (process.env.LLM_LOG_USAGE === "1" && u)
      console.log(`llm usage (gemini): in=${u.promptTokenCount} cached=${u.cachedContentTokenCount ?? 0} out=${u.candidatesTokenCount ?? 0} thoughts=${u.thoughtsTokenCount ?? 0}`);
  };

  return {
    async create(p) {
      const json = (await (await request("generateContent", p)).json()) as any;
      logUsage(json.usageMetadata);
      const cand = json.candidates?.[0];
      const blocks = fromGeminiParts(cand?.content?.parts ?? [], `gm${++callSeq}`);
      return { content: blocks, stop_reason: stopReason(blocks, cand?.finishReason) };
    },

    async createStream(p, onTextDelta) {
      const res = await request("streamGenerateContent?alt=sse", p);
      const parts: GeminiPart[] = [];
      let finishReason: string | undefined;
      let usage: unknown;
      const handle = (data: string) => {
        if (!data.trim()) return;
        const chunk = JSON.parse(data);
        if (chunk.usageMetadata) usage = chunk.usageMetadata;
        const cand = chunk.candidates?.[0];
        if (cand?.finishReason) finishReason = cand.finishReason;
        for (const part of cand?.content?.parts ?? []) {
          if (typeof part.text === "string" && !part.thought && !part.functionCall) {
            onTextDelta(part.text);
            // Fusionne les morceaux de texte consécutifs (en gardant une éventuelle signature).
            const prev = parts[parts.length - 1];
            if (prev && typeof prev.text === "string" && !prev.thought && !prev.functionCall) {
              prev.text += part.text;
              if (part.thoughtSignature) prev.thoughtSignature = part.thoughtSignature;
              continue;
            }
          }
          parts.push({ ...part });
        }
      };
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
        let i: number;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const event = buf.slice(0, i);
          buf = buf.slice(i + 2);
          handle(event.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n"));
        }
      }
      if (buf.trim()) handle(buf.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n"));
      logUsage(usage);
      const blocks = fromGeminiParts(parts, `gm${++callSeq}`);
      return { content: blocks, stop_reason: stopReason(blocks, finishReason) };
    },
  };
}
