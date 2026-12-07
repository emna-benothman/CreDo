import { describe, it, expect } from "vitest";
import { EventEmitter } from "node:events";
import { MemoryRepo } from "../src/domain/memoryRepo.js";
import { Orchestrator, type LlmClient } from "../src/ai/orchestrator.js";
import { attachVoiceSession, type VoiceDeps } from "../src/voice/session.js";
import type { TtsProvider } from "../src/tts/provider.js";

const U = "u_wake";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
const until = async (cond: () => boolean, ms = 2000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error("timeout"); await sleep(5); } };

/** Un téléphone qui « entend » successivement les phrases données. */
function listener(heard: string[], reply = "عندك مية دينار.\n§§\n3andek miya dinar.", extra: Partial<VoiceDeps> = {}) {
  const sock = fakeSocket();
  const seen: string[] = []; // ce que le modèle de langage a reçu
  const llm: LlmClient = { async create(p: any) { seen.push(String(p.messages.at(-1).content)); return { stop_reason: "end_turn", content: [{ type: "text", text: reply }] }; } };
  let n = 0;
  const spoken: string[] = [];
  const tts: TtsProvider = { async synthesize(text) { spoken.push(text); return { mime: "audio/wav", data: Buffer.from("RIFF") }; } };
  attachVoiceSession(sock, {
    speaker: null,
    stt: [{ name: "stt", async transcribe() { return { text: heard[Math.min(n++, heard.length - 1)]!, confidence: 0.95 }; }, async transcribeFile() { return { text: heard[Math.min(n++, heard.length - 1)]!, confidence: null }; } }],
    tts, orchestrator: new Orchestrator(llm, new MemoryRepo(), { maxVoiceTransferMillimes: 500_000 }),
    authenticate: () => U, sttMinConfidence: 0.5, maxAudioBytes: 320_000, maxUtterancesPerMin: 20, ...extra,
  });
  sock.msg({ type: "auth", token: "ok" });
  const speak = async () => { const before = sock.of("timing").length; sock.emit("message", Buffer.alloc(32_000), true); await until(() => sock.of("timing").length === before + 1); };
  return { sock, seen, spoken, speak };
}

describe("mot déclencheur « Credo » sur les commandes parlées", () => {
  it("sans Credo en premier : ni IA, ni voix, et l'app est prévenue", async () => {
    const { sock, seen, spoken, speak } = listener(["qaddech 3andi flous"]);
    await speak();
    expect(seen).toEqual([]);
    expect(spoken).toEqual([]);
    expect(sock.of("audio")).toEqual([]);
    expect(sock.of("assistant_text")).toEqual([]);
    expect(sock.of("wake_missing")).toEqual([{ type: "wake_missing", turn: 1, text: "qaddech 3andi flous" }]);
    expect(sock.of("transcript")[0]).toMatchObject({ text: "qaddech 3andi flous" });
  });

  it("avec Credo : le mot est retiré, la commande part à l'IA, la réponse est parlée en derja", async () => {
    const { sock, seen, spoken, speak } = listener(["Credo, qaddech 3andi flous ?"]);
    await speak();
    expect(seen).toEqual(["qaddech 3andi flous ?"]);
    expect(sock.of("transcript")[0].text).toBe("Credo, qaddech 3andi flous ?"); // l'écran montre ce qui a été dit
    expect(sock.of("wake_missing")).toEqual([]);
    expect(spoken).toEqual(["عندك مية دينار."]); // la version voix, en lettres arabes
    expect(sock.of("audio")).toHaveLength(1);
    expect(sock.of("assistant_text")[0]).toMatchObject({ text: "3andek miya dinar.", spoken: "عندك مية دينار." });
  });

  it("reconnaît Credo écrit en arabe", async () => {
    const { seen, speak } = listener(["كريدو قداش عندي فلوس"]);
    await speak();
    expect(seen).toEqual(["قداش عندي فلوس"]);
  });

  it("« Credo » seul : CreDo répond qu'il écoute, sans interroger l'IA", async () => {
    const { sock, seen, spoken, speak } = listener(["Credo"]);
    await speak();
    expect(seen).toEqual([]);
    expect(sock.of("assistant_text")[0].text).toBe("Eh, nesma3ek. Chnowa t7eb ?");
    expect(spoken).toHaveLength(1);
  });

  it("après une question de CreDo, la réponse parlée n'a pas besoin de Credo", async () => {
    const { seen, speak } = listener(["Credo ab3ath 20 dinar l Ahmed", "l Ahmed Ben Salah"], "آنهي أحمد؟\n§§\nAnehi Ahmed ?");
    await speak();
    await speak();
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe("l Ahmed Ben Salah");
  });

  it("sans question en attente, une phrase sans Credo est ignorée même après une réponse", async () => {
    const { sock, seen, speak } = listener(["Credo solde", "merci beaucoup"]);
    await speak();
    await speak();
    expect(seen).toEqual(["solde"]);
    expect(sock.of("wake_missing")).toHaveLength(1);
  });

  it("un enregistrement lancé par le bouton micro n'a pas besoin de Credo", async () => {
    const { sock, seen, speak } = listener(["Combien il me reste dans mon portefeuille ?"]);
    const before = sock.of("timing").length;
    sock.emit("message", Buffer.from(JSON.stringify({ type: "audio_file", mime: "audio/mp4", data: Buffer.alloc(2000).toString("base64") })), false);
    await until(() => sock.of("timing").length === before + 1);
    expect(sock.of("wake_missing")).toEqual([]);
    expect(seen).toEqual(["Combien il me reste dans mon portefeuille ?"]);
    expect(sock.of("assistant_text")).toHaveLength(1);
    void speak;
  });

  it("un message tapé n'a pas besoin de Credo", async () => {
    const { sock, seen } = listener(["peu importe"]);
    sock.msg({ type: "text", text: "Qaddech 3andi flous ?" });
    await until(() => sock.of("assistant_text").length === 1);
    expect(seen).toEqual(["Qaddech 3andi flous ?"]);
  });

  it("peut être désactivé", async () => {
    const { seen, speak } = listener(["qaddech 3andi flous"], undefined, { wake: false });
    await speak();
    expect(seen).toEqual(["qaddech 3andi flous"]);
  });

  it("une seule synthèse par réponse (le quota gratuit de la voix est limité)", async () => {
    const { spoken, speak } = listener(["Credo solde"], "عندك مية دينار. الفلوس تطير.\n§§\n3andek miya. El flous tetayer.");
    await speak();
    expect(spoken).toHaveLength(1);
  });
});
