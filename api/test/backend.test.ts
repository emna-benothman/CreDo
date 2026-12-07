import { describe, it, expect } from "vitest";
import { DjangoRepo } from "../src/domain/djangoRepo.js";
import { Orchestrator, type LlmClient, type Block, type LlmParams } from "../src/ai/orchestrator.js";
import { buildApp } from "../src/server.js";
import { signToken } from "../src/auth/token.js";
import type { SttProvider, AudioFile } from "../src/stt/provider.js";

const SECRET = "k".repeat(40);
const USER = "11111111-1111-4111-8111-111111111111";
const TEEN = "22222222-2222-4222-8222-222222222222";

/** Faux backend : enregistre chaque question et répond comme le ferait Django. */
function backend(answers: Record<string, (args: any) => any>) {
  const calls: { op: string; user_id: string; args: any; secret: string | null }[] = [];
  const fetchImpl = (async (url: string, init: any) => {
    expect(String(url)).toBe("http://backend.test/api/v1/internal/voice/repo");
    const body = JSON.parse(init.body);
    calls.push({ op: body.op, user_id: body.user_id, args: body.args, secret: init.headers["x-voice-secret"] ?? null });
    const answer = answers[body.op];
    if (!answer) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify(answer(body.args)), { status: 200 });
  }) as unknown as typeof fetch;
  return { repo: new DjangoRepo("http://backend.test/", SECRET, fetchImpl), calls };
}

function scripted(calls: { name: string; input: unknown }[], seen: LlmParams[] = []): LlmClient {
  let n = 0;
  return { async create(p) {
    seen.push(p);
    if (n++ === 0) return { stop_reason: "tool_use", content: calls.map((c, i) => ({ type: "tool_use", id: `t${i}`, name: c.name, input: c.input }) as Block) };
    return { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] };
  } };
}

const PROPOSAL = { id: "op1", kind: "transfer", rows: [["Destinataire", "Adam"]], requires_retype: true, stepup: { action: "transfer.send", params: {} } };

describe("DjangoRepo", () => {
  it("refuse un secret trop court", () => {
    expect(() => new DjangoRepo("http://x", "court")).toThrow();
  });

  it("envoie le secret partagé et l'utilisateur authentifié à chaque question", async () => {
    const { repo, calls } = backend({ balance: () => ({ millimes: 70_000 }) });
    expect(await repo.getBalance(USER)).toBe(70_000);
    expect(calls).toEqual([{ op: "balance", user_id: USER, args: {}, secret: SECRET }]);
  });

  it("n'exécute jamais : la confirmation se fait dans l'application", async () => {
    const { repo, calls } = backend({});
    expect(await repo.confirmPending()).toEqual({ ok: false, reason: "confirm_in_app" });
    expect(calls).toHaveLength(0);
  });

  it("un virement vocal devient une carte du backend, marquée « voice », sans rien exécuter", async () => {
    const { repo, calls } = backend({
      balance: () => ({ millimes: 100_000 }), contacts: () => ({ items: [{ id: TEEN, displayName: "Adam" }] }),
      paid_before: () => ({ value: true }), op_epoch: () => ({ value: 0 }), account_kind: () => ({ value: "adult" }),
      create_pending: () => ({ id: "op1", expiresAt: 123, proposal: PROPOSAL, amountMillimes: 10_000 }),
    });
    const o = new Orchestrator(scripted([{ name: "prepare_transfer", input: { recipient_query: "Adam", amount_millimes: 10_000 } }]), repo,
      { maxVoiceTransferMillimes: 500_000 });
    const r = await o.handle(USER, "envoie dix dinars à Adam", [], undefined, undefined, "voice");
    const create = calls.find((c) => c.op === "create_pending")!;
    expect(create.args).toMatchObject({ type: "TRANSFER", recipientId: TEEN, amountMillimes: 10_000, source: "voice" });
    expect(calls.map((c) => c.op)).not.toContain("confirm");
    const card = r.uiActions.find((a) => a.type === "confirmation") as any;
    expect(card.operation.id).toBe("op1");
    expect(card.operation.proposal).toEqual(PROPOSAL);
  });

  it("un refus du backend arrive au modèle comme une raison, pas comme une erreur", async () => {
    const { repo } = backend({
      balance: () => ({ millimes: 100_000 }), children: () => ({ items: [{ id: TEEN, parentId: USER, displayName: "Adam", relation: "son", frozen: true,
        limits: { dailyMillimes: 1, weeklyMillimes: null, monthlyMillimes: null, perTransactionMillimes: 1 } }] }),
      op_epoch: () => ({ value: 0 }), account_kind: () => ({ value: "adult" }),
      create_pending: () => ({ refused: "unfreeze_only_in_the_app" }),
    });
    const seen: LlmParams[] = [];
    const o = new Orchestrator(scripted([{ name: "prepare_child_freeze", input: { child_query: "Adam", frozen: false } }], seen), repo,
      { maxVoiceTransferMillimes: 500_000 });
    const r = await o.handle(USER, "dégèle Adam", []);
    expect(r.uiActions).toHaveLength(0);
    const toolMessage = (seen[1]!.messages as any[]).find((m) => Array.isArray(m.content) && m.content[0]?.type === "tool_result");
    const result = JSON.parse(toolMessage.content[0].content);
    expect(result).toMatchObject({ status: "refused", reason: "unfreeze_only_in_the_app" });
  });

  it("un QR à recevoir devient une carte de confirmation, pas un QR affiché d'office", async () => {
    const { repo } = backend({
      op_epoch: () => ({ value: 0 }), account_kind: () => ({ value: "adult" }),
      create_pending: (a) => ({ id: "op2", expiresAt: 5, proposal: { ...PROPOSAL, id: "op2", kind: "payment_request" }, amountMillimes: a.amountMillimes }),
    });
    const o = new Orchestrator(scripted([{ name: "prepare_qr_request", input: { amount_millimes: 20_000 } }]), repo, { maxVoiceTransferMillimes: 500_000 });
    const r = await o.handle(USER, "fais un QR de vingt dinars", []);
    expect(r.uiActions.map((a) => a.type)).toEqual(["confirmation"]);
  });
});

describe("enregistrement encodé (m4a du téléphone)", () => {
  it("passe tel quel au STT, qui le décode, puis l'IA répond", async () => {
    const seen: AudioFile[] = [];
    const stt: SttProvider = { name: "fake", transcribe: async () => { throw new Error("pcm attendu"); },
      transcribeFile: async (f) => { seen.push(f); return { text: "Credo 9adeh 3andi", confidence: 0.9 }; } };
    const { repo } = backend({ op_epoch: () => ({ value: 0 }), account_kind: () => ({ value: "adult" }), contact_names: () => ({ items: [] }) });
    const llm: LlmClient = { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "3andek 70 DT" }] }) };
    const app = await buildApp({ repo, sessionSecret: SECRET, deviceAuth: { verify: async () => false },
      voice: { speaker: null, stt: [stt], tts: null, orchestrator: new Orchestrator(llm, repo, { maxVoiceTransferMillimes: 500_000 }),
        sttMinConfidence: 0.5, maxAudioBytes: 960_000, maxUtterancesPerMin: 20 } as any });
    const url = (await app.listen({ port: 0, host: "127.0.0.1" })).replace(/^http/, "ws") + "/voice";
    const ws = new WebSocket(url);
    const messages: any[] = [];
    ws.addEventListener("message", (e) => messages.push(JSON.parse(String(e.data))));
    await new Promise((r) => ws.addEventListener("open", r, { once: true }));
    ws.send(JSON.stringify({ type: "auth", token: signToken(USER, SECRET) }));
    const waitFor = async (type: string) => { for (let i = 0; i < 100; i++) { const m = messages.find((x) => x.type === type); if (m) return m; await new Promise((r) => setTimeout(r, 30)); } throw new Error("timeout " + type); };
    await waitFor("ready");
    ws.send(JSON.stringify({ type: "audio_file", mime: "audio/mp4", data: Buffer.alloc(2000, 1).toString("base64") }));
    expect((await waitFor("transcript")).text).toBe("Credo 9adeh 3andi");
    expect((await waitFor("assistant_text")).text).toBe("3andek 70 DT");
    expect(seen[0]).toMatchObject({ mime: "audio/mp4" });
    ws.send(JSON.stringify({ type: "audio_file", mime: "text/html", data: "AAAA" }));
    expect((await waitFor("error")).code).toBe("invalid_message");
    ws.close(); await app.close();
  });
});
