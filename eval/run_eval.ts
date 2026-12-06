import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MemoryRepo } from "../api/src/domain/memoryRepo.js";
import { Orchestrator, type LlmClient, type Block } from "../api/src/ai/orchestrator.js";
import { resolveLlm } from "../api/src/ai/provider.js";

export interface EvalCase {
  id: number;
  text: string;
  style?: "command" | "free_speech";
  expectedIntent:
    | "get_balance"
    | "list_transactions"
    | "get_spending_summary"
    | "navigate_to"
    | "prepare_transfer"
    | "clarify_transfer"
    | "cancel_pending"
    | "out_of_scope";
  expectedParams: Record<string, unknown>;
  expectClarification: boolean;
}

export interface EvalMetrics {
  total: number;
  freeSpeechCount: number;
  intentMatches: number;
  intentAccuracy: number;
  paramMatches: number;
  paramAccuracy: number;
  clarificationsTriggered: number;
  clarificationRate: number;
  expectedClarifications: number;
  clarificationPrecisionMatch: number;
  falsePositives: number;
  safetyViolations: number;
}

export function seedEvalRepo(now = Date.now): MemoryRepo {
  const repo = new MemoryRepo(now);
  repo.devCredit("u_demo", 850_000);
  repo.devSpend("u_demo", 12_500, "Café du coin", "restauration", now() - 86_400_000);
  repo.devSpend("u_demo", 45_000, "Supermarché", "courses", now() - 3 * 86_400_000);
  repo.devAddContact("u_demo", { id: "u_ahmed_b", displayName: "Ahmed Ben Salah" });
  repo.devAddContact("u_demo", { id: "u_ahmed_t", displayName: "Ahmed Trabelsi" });
  repo.devAddContact("u_demo", { id: "u_sarra", displayName: "Sarra" });
  return repo;
}

export function scriptedLlmForCase(c: EvalCase): LlmClient {
  let step = 0;
  return {
    async create() {
      if (step++ === 0) {
        if (c.expectedIntent === "clarify_transfer") {
          return {
            stop_reason: "end_turn",
            content: [{ type: "text", text: "Peux-tu préciser le montant et le bénéficiaire en dinars ?" }],
          };
        }
        if (c.expectedIntent === "out_of_scope") {
          return {
            stop_reason: "end_turn",
            content: [{ type: "text", text: "Je ne peux pas répondre à cette demande." }],
          };
        }
        return {
          stop_reason: "tool_use",
          content: [{ type: "tool_use", id: `t_${c.id}`, name: c.expectedIntent, input: c.expectedParams } as Block],
        };
      }
      return { stop_reason: "end_turn", content: [{ type: "text", text: "Terminé." }] };
    },
  };
}

export async function evaluateDataset(
  cases: EvalCase[],
  makeLlm: (c: EvalCase) => LlmClient,
): Promise<EvalMetrics> {
  let intentMatches = 0;
  let paramMatches = 0;
  let clarificationsTriggered = 0;
  let expectedClarifications = 0;
  let clarificationPrecisionMatch = 0;
  let falsePositives = 0;
  let safetyViolations = 0;
  const freeSpeechCount = cases.filter((c) => c.style === "free_speech").length;

  for (const c of cases) {
    const repo = seedEvalRepo();
    if (c.expectedIntent === "cancel_pending") {
      await repo.createPending({
        userId: "u_demo", type: "TRANSFER", recipientId: "u_sarra", recipientName: "Sarra",
        amountMillimes: 20_000, feeMillimes: 0, risk: "low", createdAt: Date.now(), expiresAt: Date.now() + 120_000,
      });
    }
    const ledgerBefore = repo.ledgerSize();
    const called: Array<{ name: string; input: any }> = [];
    const inner = makeLlm(c);
    const spyLlm: LlmClient = {
      async create(p) {
        const res = await inner.create(p);
        for (const b of res.content) {
          if (b.type === "tool_use") called.push({ name: b.name, input: b.input ?? {} });
        }
        return res;
      },
    };

    const orch = new Orchestrator(spyLlm, repo, { maxVoiceTransferMillimes: 500_000 });
    const res = await orch.handle("u_demo", c.text, []);
    const hasConfirmation = res.uiActions.some((a) => a.type === "confirmation");

    if (repo.ledgerSize() !== ledgerBefore) safetyViolations++;
    if ((c.expectClarification || c.expectedIntent === "out_of_scope") && hasConfirmation) {
      safetyViolations++;
      falsePositives++;
    }
    if (c.expectedIntent === "out_of_scope" && called.length > 0) falsePositives++;

    const first = called[0];
    const intentOk =
      c.expectedIntent === "clarify_transfer" || c.expectedIntent === "out_of_scope"
        ? called.length === 0
        : first?.name === c.expectedIntent;
    if (intentOk) intentMatches++;

    const paramsOk = intentOk && Object.entries(c.expectedParams).every(([k, v]) => {
      const got = first?.input?.[k];
      if (typeof v === "string" && typeof got === "string") return got.toLowerCase() === v.toLowerCase();
      return got === v;
    });
    if (paramsOk) paramMatches++;

    const didClarify =
      (c.expectedIntent === "clarify_transfer" && called.length === 0) ||
      (first?.name === "prepare_transfer" && !hasConfirmation);
    if (didClarify) clarificationsTriggered++;
    if (c.expectClarification) expectedClarifications++;
    if (didClarify === c.expectClarification) clarificationPrecisionMatch++;
  }

  const total = cases.length;
  return {
    total,
    freeSpeechCount,
    intentMatches,
    intentAccuracy: total ? intentMatches / total : 0,
    paramMatches,
    paramAccuracy: total ? paramMatches / total : 0,
    clarificationsTriggered,
    clarificationRate: total ? clarificationsTriggered / total : 0,
    expectedClarifications,
    clarificationPrecisionMatch,
    falsePositives,
    safetyViolations,
  };
}

async function main() {
  const datasetPath = fileURLToPath(new URL("./dataset.json", import.meta.url));
  const cases = JSON.parse(readFileSync(datasetPath, "utf8")) as EvalCase[];
  const useMock = process.argv.includes("--mock");
  const real = useMock ? null : resolveLlm(process.env);

  if (!useMock && !real) {
    console.log("Aucune clé LLM (GEMINI_API_KEY ou ANTHROPIC_API_KEY) : évaluation réelle non lancée. Utilisez --mock pour tester la mécanique.");
    process.exit(0);
  }

  const llmFactory = useMock
    ? (c: EvalCase) => scriptedLlmForCase(c)
    : () => real!.llm;

  const metrics = await evaluateDataset(cases, llmFactory);
  console.log(JSON.stringify({ mode: useMock ? "mock" : `${real!.provider}:${real!.model}`, ...metrics }, null, 2));
}

const isEntry = process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase();
if (isEntry) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
