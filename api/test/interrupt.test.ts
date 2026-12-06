import { describe, it, expect } from "vitest";
import { EventEmitter } from "node:events";
import { MemoryRepo } from "../src/domain/memoryRepo.js";
import { Orchestrator, llmRequestParams, type LlmClient, type Block } from "../src/ai/orchestrator.js";
import { attachVoiceSession, type VoiceDeps } from "../src/voice/session.js";
import type { SttProvider } from "../src/stt/provider.js";
import type { TtsProvider } from "../src/tts/provider.js";

const U = "u_barge";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const waitAbort = (signal?: AbortSignal) =>
  new Promise<void>((resolve) => { if (!signal || signal.aborted) return resolve(); signal.addEventListener("abort", () => resolve(), { once: true }); });

function fakeSocket() {
  const sock = new EventEmitter() as any;
  sock.readyState = 1;
  sock.sent = [] as any[];
  sock.send = (s: string) => sock.sent.push(JSON.parse(s));
  sock.close = () => { sock.readyState = 3; sock.emit("close"); };
  sock.msg = (m: unknown) => sock.emit("message", Buffer.from(JSON.stringify(m)), false);
  sock.of = (type: string) => sock.sent.filter((m: any) => m.type === type);
  return sock;
}

async function until(cond: () => boolean, timeoutMs = 2000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error("timeout");
    await sleep(5);
  }
}

function session(llm: LlmClient, extra: Partial<VoiceDeps> = {}, repo = new MemoryRepo()) {
  const sock = fakeSocket();
  attachVoiceSession(sock, {
    stt: [{ name: "stt", async transcribe() { return { text: "Credo bonjour", confidence: 0.95 }; } }],
    tts: null,
    streamTts: true,
    orchestrator: new Orchestrator(llm, repo, { maxVoiceTransferMillimes: 500_000 }),
    authenticate: () => U,
    sttMinConfidence: 0.5,
    maxAudioBytes: 32_000 * 10,
    maxUtterancesPerMin: 20,
    ...extra,
  });
  sock.msg({ type: "auth", token: "ok" });
  return sock;
}

describe("Étape 1 — prompt caching", () => {
  it("le prompt système porte un point de cache (qui couvre aussi les outils)", () => {
    const p = llmRequestParams("m", "SYS", [{ name: "t" }], []);
    expect(p.system).toEqual([{ type: "text", text: "SYS", cache_control: { type: "ephemeral" } }]);
    expect(p.tools).toEqual([{ name: "t" }]);
    expect("temperature" in p).toBe(false);
  });
});

describe("Étape 1 — interruption côté orchestrateur", () => {
  it("le signal est transmis au LLM ; une interruption pendant la génération n'exécute AUCUN outil", async () => {
    const repo = new MemoryRepo();
    repo.devCredit(U, 100_000);
    repo.devAddContact(U, { id: "u_sarra", displayName: "Sarra" });
    const ctrl = new AbortController();
    let gotSignal: AbortSignal | undefined;
    const llm: LlmClient = {
      async create(p) {
        gotSignal = p.signal;
        ctrl.abort(); // l'utilisateur coupe la parole pendant la génération
        return { stop_reason: "tool_use", content: [
          { type: "tool_use", id: "t1", name: "prepare_transfer", input: { recipient_query: "Sarra", amount_millimes: 20_000 } } as Block] };
      },
    };
    const r = await new Orchestrator(llm, repo, { maxVoiceTransferMillimes: 500_000 })
      .handle(U, "envoie 20 dinars à Sarra", [], undefined, ctrl.signal);
    expect(gotSignal).toBe(ctrl.signal);
    expect(r.interrupted).toBe(true);
    expect(r.uiActions).toEqual([]);
    expect(await repo.cancelPending(U)).toBe(0); // aucune opération en attente n'a été créée
  });

  it("une erreur d'abandon du LLM devient un tour interrompu (pas une erreur technique)", async () => {
    const ctrl = new AbortController();
    const llm: LlmClient = {
      async create() { throw new Error("should stream"); },
      async createStream(p, onDelta) {
        onDelta("Ton solde est de cent dinars. ");
        ctrl.abort();
        await waitAbort(p.signal);
        throw new Error("Request was aborted.");
      },
    };
    const sentences: string[] = [];
    const r = await new Orchestrator(llm, new MemoryRepo(), { maxVoiceTransferMillimes: 500_000 })
      .handle(U, "combien", [], (s) => sentences.push(s), ctrl.signal);
    expect(r).toMatchObject({ interrupted: true, text: "Ton solde est de cent dinars." });
    expect(sentences).toEqual(["Ton solde est de cent dinars."]);
  });
});

describe("Étape 1 — session vocale : barge-in, TTS parallèle, timings", () => {
  it("interrupt pendant la réponse : arrêt du LLM et du TTS, message interrupted, historique marqué", async () => {
    let llmCalls = 0;
    let lastMessages: any[] = [];
    const llm: LlmClient = {
      async create(p) { llmCalls++; lastMessages = p.messages as any[]; return { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] }; },
      async createStream(p, onDelta) {
        llmCalls++;
        lastMessages = p.messages as any[];
        if (llmCalls === 1) {
          onDelta("Première phrase. ");
          await waitAbort(p.signal); // reste « en génération » jusqu'à l'interruption
          throw new Error("aborted");
        }
        onDelta("Deuxième tour.");
        return { stop_reason: "end_turn", content: [{ type: "text", text: "Deuxième tour." }] };
      },
    };
    const tts: TtsProvider = {
      async synthesize(text) {
        await sleep(5);
        return { mime: "audio/mpeg", data: Buffer.from(text) };
      },
    };
    const sock = session(llm, { tts });
    sock.msg({ type: "text", text: "raconte" });
    await until(() => sock.of("audio").length === 1);
    sock.msg({ type: "interrupt", turn: 99 }); // mauvais tour : ignoré
    await sleep(20);
    expect(sock.of("interrupted")).toEqual([]);
    sock.msg({ type: "interrupt", turn: 1 });
    await until(() => sock.of("interrupted").length === 1);
    await until(() => sock.of("timing").length === 1);
    expect(sock.of("timing")[0]).toMatchObject({ turn: 1, interrupted: true });
    expect(sock.of("assistant_text").filter((m: any) => m.turn === 1)).toEqual([]);

    // Le tour suivant voit l'interruption dans l'historique
    sock.msg({ type: "text", text: "et alors" });
    await until(() => sock.of("assistant_text").length === 1);
    expect(sock.of("assistant_text")[0]).toMatchObject({ turn: 2, text: "Deuxième tour." });
    expect(lastMessages[1]).toEqual({ role: "assistant", content: "Première phrase. [interrompu par l'utilisateur]" });
  });

  it("interrupt pendant la transcription est ignoré : la phrase de l'utilisateur n'est jamais perdue", async () => {
    const slowStt: SttProvider = { name: "slow", async transcribe() { await sleep(60); return { text: "Credo combien il me reste", confidence: 0.9 }; } };
    const llm: LlmClient = { async create() { return { stop_reason: "end_turn", content: [{ type: "text", text: "Cent dinars." }] }; } };
    const sock = session(llm, { stt: [slowStt] });
    sock.emit("message", Buffer.alloc(32_000), true); // 1 s d'audio
    await sleep(10);
    sock.msg({ type: "interrupt" });
    await until(() => sock.of("timing").length === 1);
    expect(sock.of("interrupted")).toEqual([]);
    expect(sock.sent.some((m: any) => m.type === "assistant_text")).toBe(true);
    expect(sock.of("timing")[0].sttMs).toBeGreaterThanOrEqual(50);
  });

  it("synthèse des phrases lancée en parallèle, audio envoyé dans l'ordre", async () => {
    const llm: LlmClient = {
      async create() { throw new Error("should stream"); },
      async createStream(_p, onDelta) {
        onDelta("Phrase lente. ");
        onDelta("Phrase rapide.");
        return { stop_reason: "end_turn", content: [{ type: "text", text: "Phrase lente. Phrase rapide." }] };
      },
    };
    const started: string[] = [];
    const tts: TtsProvider = {
      async synthesize(text) {
        started.push(text);
        await sleep(text.includes("lente") ? 80 : 5);
        return { mime: "audio/mpeg", data: Buffer.from(text) };
      },
    };
    const sock = session(llm, { tts });
    sock.msg({ type: "text", text: "salut" });
    await sleep(20);
    expect(started).toEqual(["Phrase lente.", "Phrase rapide."]); // les deux ont démarré avant la fin de la première
    await until(() => sock.of("audio").length === 2);
    expect(sock.of("audio").map((a: any) => Buffer.from(a.data, "base64").toString())).toEqual(["Phrase lente.", "Phrase rapide."]);
    await until(() => sock.of("timing").length === 1);
    expect(sock.of("timing")[0].firstAudioMs).toBeGreaterThanOrEqual(70);
  });
});

describe("Étape 1 — transcription en direct (partielles)", () => {
  const pcmB64 = (seconds: number) => Buffer.alloc(32_000 * seconds).toString("base64");

  it("désactivée par défaut : ready sans partials, partial_audio ignoré", async () => {
    const llm: LlmClient = { async create() { throw new Error("jamais"); } };
    const sock = session(llm);
    expect(sock.sent[0]).toEqual({ type: "ready" });
    sock.msg({ type: "partial_audio", seq: 1, pcm: pcmB64(1) });
    await sleep(20);
    expect(sock.sent.length).toBe(1);
  });

  it("activée : renvoie partial_transcript avec seq, n'appelle jamais l'IA, saute si une partielle est en cours", async () => {
    let llmCalls = 0;
    const llm: LlmClient = { async create() { llmCalls++; return { stop_reason: "end_turn", content: [] }; } };
    let sttCalls = 0;
    const partialStt: SttProvider = {
      name: "partial", async transcribe() { sttCalls++; await sleep(30); return { text: "envoie vingt", confidence: 0.8 }; },
    };
    const sock = session(llm, { partialStt });
    expect(sock.sent[0]).toEqual({ type: "ready", partials: true });
    sock.msg({ type: "partial_audio", seq: 1, pcm: pcmB64(1) });
    sock.msg({ type: "partial_audio", seq: 2, pcm: pcmB64(1) }); // en vol : sautée
    await until(() => sock.of("partial_transcript").length === 1);
    expect(sock.of("partial_transcript")[0]).toEqual({ type: "partial_transcript", seq: 1, text: "envoie vingt" });
    expect(sttCalls).toBe(1);
    expect(llmCalls).toBe(0);
    expect(sock.of("state")).toEqual([]); // aucune file / aucun tour
  });

  it("partial_audio invalide ou trop long -> erreur, trop court -> ignoré", async () => {
    const llm: LlmClient = { async create() { throw new Error("jamais"); } };
    const partialStt: SttProvider = { name: "p", async transcribe() { return { text: "x", confidence: 1 }; } };
    const sock = session(llm, { partialStt, maxAudioBytes: 32_000 * 2 });
    sock.msg({ type: "partial_audio", seq: "x", pcm: pcmB64(1) });
    sock.msg({ type: "partial_audio", seq: 1, pcm: pcmB64(3) });
    sock.msg({ type: "partial_audio", seq: 2, pcm: Buffer.alloc(1000).toString("base64") });
    await sleep(20);
    expect(sock.of("error").map((e: any) => e.code)).toEqual(["invalid_message", "audio_too_long"]);
    expect(sock.of("partial_transcript")).toEqual([]);
  });
});

describe("Annonce vocale après confirmation", () => {
  it("ne parle que pour une opération VRAIMENT confirmée côté serveur, une seule fois, montant exact", async () => {
    const repo = new MemoryRepo();
    repo.devCredit(U, 100_000);
    repo.devAddContact(U, { id: "u_s", displayName: "Sarra" });
    const llm: LlmClient = { async create() { return { content: [{ type: "text", text: "x" }], stop_reason: "end_turn" }; } };
    const sock = session(llm, {}, repo);
    await until(() => sock.of("ready").length === 1);
    const now = Date.now();
    const op = await repo.createPending({ userId: U, type: "TRANSFER", recipientId: "u_s", recipientName: "Sarra",
      amountMillimes: 20_000, feeMillimes: 0, risk: "low", createdAt: now, expiresAt: now + 60_000 });

    sock.msg({ type: "announce_confirmed", id: op.id }); // encore EN ATTENTE : silence
    await until(() => sock.of("state").filter((m: any) => m.state === "IDLE").length === 1);
    expect(sock.of("assistant_text")).toHaveLength(0);

    const other = await repo.createPending({ userId: U, type: "TRANSFER", recipientId: "u_s", recipientName: "Sarra",
      amountMillimes: 20_000, feeMillimes: 0, risk: "low", createdAt: now, expiresAt: now + 60_000 });
    expect(await repo.confirmPending(U, other.id, "key-announce-01")).toMatchObject({ ok: true });
    sock.msg({ type: "announce_confirmed", id: other.id });
    sock.msg({ type: "announce_confirmed", id: other.id }); // doublon ignoré
    await until(() => sock.of("assistant_text").length === 1);
    await sleep(50);
    expect(sock.of("assistant_text")).toHaveLength(1);
    expect(sock.of("assistant_text")[0].spoken).toContain("ثمانين دينار"); // voix : 80 DT, écrits par le serveur
    expect(sock.of("assistant_text")[0].text).toContain("80,000 DT"); // écran : arabizi + chiffres
  });
});

describe("Choix de la voix par connexion", () => {
  it("navigateur avec voix tunisienne (ar-TN) : pas d'audio serveur ; sinon voix serveur", async () => {
    const llm: LlmClient = { async create() { return { content: [{ type: "text", text: "باهي.\n§§\nBehi." }], stop_reason: "end_turn" }; } };
    let calls = 0;
    const tts: TtsProvider = { async synthesize() { calls++; return { mime: "audio/wav", data: Buffer.from("RIFF") }; } };
    const mk = (voice?: string) => {
      const sock = fakeSocket();
      attachVoiceSession(sock, { stt: [], tts, orchestrator: new Orchestrator(llm, new MemoryRepo(), { maxVoiceTransferMillimes: 500_000 }),
        authenticate: () => U, sttMinConfidence: 0.5, maxAudioBytes: 320_000, maxUtterancesPerMin: 20 });
      sock.msg({ type: "auth", token: "ok", ...(voice ? { voice } : {}) });
      return sock;
    };
    const edge = mk("ar-TN");
    expect(edge.of("ready")[0]).toEqual({ type: "ready" });
    edge.msg({ type: "text", text: "slm" });
    await until(() => edge.of("assistant_text").length === 1);
    expect(edge.of("assistant_text")[0]).toMatchObject({ text: "Behi.", spoken: "باهي." });
    expect(calls).toBe(0);

    const chrome = mk();
    expect(chrome.of("ready")[0]).toEqual({ type: "ready", serverTts: true });
    chrome.msg({ type: "text", text: "slm" });
    await until(() => chrome.of("audio").length === 1);
    expect(calls).toBe(1);
  });
});
