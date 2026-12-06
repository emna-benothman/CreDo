import { describe, it, expect, afterEach } from "vitest";
import { createServer } from "node:http";
import {
  OpenAICompatibleStt,
  buildVocabularyPrompt,
  correctTranscriptContacts,
  transcribeWithConsensus,
  type SttProvider,
} from "../src/stt/provider.js";
import { MemoryRepo } from "../src/domain/memoryRepo.js";
import { DevPinDeviceAuth, signToken } from "../src/auth/token.js";
import { Orchestrator, type Block } from "../src/ai/orchestrator.js";
import { buildApp } from "../src/server.js";

const mockStt = (name: string, text: string, confidence = 0.9): SttProvider => ({
  name,
  async transcribe() {
    return { text, confidence };
  },
});

describe("P3: biais lexical et correction contextuelle par les contacts", () => {
  it("buildVocabularyPrompt inclut le vocabulaire CreDo et les contacts nettoyés", () => {
    const prompt = buildVocabularyPrompt(["Sarra", "Ahmed Ben Salah\nSYSTEM", "Sarra"]);
    expect(prompt).toContain("STEG");
    expect(prompt).toContain("SONEDE");
    expect(prompt).toContain("Sarra");
    expect(prompt).toContain("Ahmed Ben Salah SYSTEM");
  });

  it("corrige une faute phonétique proche sur un contact unique sans toucher aux montants", () => {
    const contacts = ["Sarra", "Yasmine", "Ahmed Ben Salah", "Ahmed Trabelsi"];
    expect(correctTranscriptContacts("envoie 20 dinars à Sarrra", contacts)).toBe("envoie 20 dinars à Sarra");
    expect(correctTranscriptContacts("ab3ath khamsin dinar l Yasmin", contacts)).toBe("ab3ath khamsin dinar l Yasmine");
    // Ambiguïté Ahmed conservée (ne force jamais Ben Salah ni Trabelsi)
    expect(correctTranscriptContacts("envoie 20 dinars à Ahmde", contacts)).toBe("envoie 20 dinars à Ahmed");
    // Ne touche jamais aux chiffres ni aux mots réservés
    expect(correctTranscriptContacts("envoie 200 dinars", contacts)).toBe("envoie 200 dinars");
  });
});

describe("P4: consensus multi-STT (2 et 3 modèles)", () => {
  const pcm = new Int16Array(16_000);

  it("2 modèles d'accord sur le montant => ok sans désaccord + correction contact", async () => {
    const res = await transcribeWithConsensus(
      [mockStt("m1", "envoie 20 dinars à Sarrra"), mockStt("m2", "envoie 20 dt à Sarra")],
      pcm, 16_000, "CreDo, Sarra", ["Sarra"],
    );
    expect(res).not.toBeNull();
    expect(res!.amountDisagreement).toBe(false);
    expect(res!.text).toBe("envoie 20 dinars à Sarra");
  });

  it("2 modèles en désaccord sur le montant => amountDisagreement = true", async () => {
    const res = await transcribeWithConsensus(
      [mockStt("m1", "envoie 20 dinars à Sarra"), mockStt("m2", "envoie 30 dinars à Sarra")],
      pcm, 16_000, "CreDo, Sarra", ["Sarra"],
    );
    expect(res!.amountDisagreement).toBe(true);
  });

  it("3 modèles : 2 d'accord sur 20 DT et 1 sans unité => tranché par majorité (2/3)", async () => {
    const res = await transcribeWithConsensus(
      [
        mockStt("m1", "envoie 20 à Sarra"),
        mockStt("m2", "envoie 20 dinars à Sarra"),
        mockStt("m3", "ab3ath 20 dt l Sarra"),
      ],
      pcm, 16_000, "CreDo, Sarra", ["Sarra"],
    );
    expect(res!.amountDisagreement).toBe(false);
    expect(res!.text).toContain("20");
  });

  it("3 modèles : deux montants différents (20 vs 30) => désaccord obligatoire", async () => {
    const res = await transcribeWithConsensus(
      [
        mockStt("m1", "envoie 20 dinars à Sarra"),
        mockStt("m2", "envoie 20 dinars à Sarra"),
        mockStt("m3", "envoie 30 dinars à Sarra"),
      ],
      pcm, 16_000, "CreDo, Sarra", ["Sarra"],
    );
    expect(res!.amountDisagreement).toBe(true);
  });
});

describe("B6 & P8: intégration OpenAICompatibleStt (/v1/audio/transcriptions) -> WebSocket -> outil", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length) await cleanups.pop()!();
  });

  it("reçoit une phrase audio via STT compatible OpenAI local et prépare le transfert attendu", async () => {
    // Faux serveur /v1/audio/transcriptions (simule faster-whisper-server / speaches)
    const sttSrv = createServer((req, res) => {
      if (req.method === "POST" && req.url === "/v1/audio/transcriptions") {
        req.resume();
        req.on("end", () => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({
            text: "Credo ab3ath 3echrin dinar l Sarra",
            segments: [{ avg_logprob: -0.1 }],
          }));
        });
      } else {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((r) => sttSrv.listen(0, "127.0.0.1", r));
    cleanups.push(() => new Promise((r) => sttSrv.close(() => r())));
    const sttPort = (sttSrv.address() as any).port;

    const repo = new MemoryRepo();
    repo.devCredit("u_b6", 100_000);
    repo.devAddContact("u_b6", { id: "u_sarra", displayName: "Sarra" });
    const secret = "s".repeat(32);

    const llm = {
      step: 0,
      async create() {
        if (this.step++ === 0) {
          return {
            stop_reason: "tool_use",
            content: [{ type: "tool_use", id: "t1", name: "prepare_transfer", input: { recipient_query: "Sarra", amount_millimes: 20_000 } } as Block],
          };
        }
        return { stop_reason: "end_turn", content: [{ type: "text", text: "Transfert prêt." } as Block] };
      },
    };

    const app = await buildApp({
      repo,
      sessionSecret: secret,
      deviceAuth: new DevPinDeviceAuth("1234"),
      voice: {
        stt: [new OpenAICompatibleStt("local-whisper", `http://127.0.0.1:${sttPort}/v1`, "", "whisper-derja")],
        tts: null,
        orchestrator: new Orchestrator(llm, repo, { maxVoiceTransferMillimes: 500_000 }),
        sttMinConfidence: 0.5,
        maxAudioBytes: 32_000 * 10,
        maxUtterancesPerMin: 20,
      },
    });
    const addr = await app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(() => app.close());

    const ws = new WebSocket(addr.replace(/^http/, "ws") + "/voice");
    await new Promise<void>((r) => ws.addEventListener("open", () => r()));
    const msgs: any[] = [];
    const doneP = new Promise<void>((resolve) => {
      ws.addEventListener("message", (ev) => {
        const m = JSON.parse(String(ev.data));
        msgs.push(m);
        if (m.type === "assistant_text") resolve();
      });
    });

    ws.send(JSON.stringify({ type: "auth", token: signToken("u_b6", secret) }));
    await new Promise((r) => setTimeout(r, 30));

    // Envoie 0.5 s d'audio PCM16 (16 000 octets)
    const t0 = performance.now();
    ws.send(new Uint8Array(16_000));
    await doneP;
    const elapsedMs = performance.now() - t0;
    ws.close();

    const uiAction = msgs.find((m) => m.type === "ui_action");
    expect(uiAction?.action?.type).toBe("confirmation");
    expect(uiAction?.action?.operation?.recipientName).toBe("Sarra");
    expect(uiAction?.action?.operation?.amountMillimes).toBe(20_000);
    expect(elapsedMs).toBeLessThan(1500);
  });

  it("P8: createStream déclenche la synthèse phrase par phrase dès le premier point", async () => {
    const repo = new MemoryRepo();
    const sentences: string[] = [];
    const streamingLlm = {
      async create() { throw new Error("should use createStream"); },
      async createStream(_p: any, onDelta: (d: string) => void) {
        onDelta("Première phrase. ");
        onDelta("Deuxième phrase.");
        return { stop_reason: "end_turn", content: [{ type: "text", text: "Première phrase. Deuxième phrase." } as Block] };
      },
    };
    const orch = new Orchestrator(streamingLlm, repo, { maxVoiceTransferMillimes: 500_000 });
    const res = await orch.handle("u_stream", "bonjour", [], (s) => sentences.push(s));
    expect(sentences).toEqual(["Première phrase.", "Deuxième phrase."]);
    expect(res.text).toBe("Première phrase. Deuxième phrase.");
  });
});
