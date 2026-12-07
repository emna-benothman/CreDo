import { describe, it, expect } from "vitest";
import { EventEmitter } from "node:events";
import { MemoryRepo } from "../src/domain/memoryRepo.js";
import { Orchestrator, type LlmClient } from "../src/ai/orchestrator.js";
import { attachVoiceSession, type VoiceDeps } from "../src/voice/session.js";
import { DjangoSpeakerGate, NoSpeakerService, type SpeakerGate, type SpeakerVerdict } from "../src/voice/speaker.js";
import type { TtsProvider } from "../src/tts/provider.js";

const SECRET = "s".repeat(40);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (cond: () => boolean, ms = 2000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error("timeout"); await sleep(5); } };

// --- le portail seul : tout ce qui n'est pas « match » est un refus -----------------------------------------------
function backend(answer: () => Promise<Response> | Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return answer(); }) as unknown as typeof fetch;
  return { gate: new DjangoSpeakerGate("http://127.0.0.1:8000/", SECRET, fetchImpl, 200), calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const clip = { data: Buffer.from("RIFFfake-audio"), mime: "audio/mp4" };

describe("DjangoSpeakerGate : échoue toujours fermé", () => {
  it("laisse passer uniquement une réponse « match » cohérente, avec le secret partagé et le compte authentifié", async () => {
    const { gate, calls } = backend(() => json({ decision: "match", match: true, score: 0.83 }));
    expect(await gate.verify("user-1", clip)).toEqual({ ok: true, score: 0.83 });
    expect(calls[0]!.url).toBe("http://127.0.0.1:8000/api/v1/internal/voice/id/verify");
    expect((calls[0]!.init.headers as Record<string, string>)["x-voice-secret"]).toBe(SECRET);
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body.user_id).toBe("user-1");
    expect(Buffer.from(body.audio, "base64")).toEqual(clip.data);
  });

  it.each([
    ["autre voix", { decision: "mismatch", match: false, score: 0.1 }, "mismatch"],
    ["doute", { decision: "uncertain", match: false, score: 0.5 }, "uncertain"],
    ["pas d'empreinte", { decision: "no_profile", match: false, score: null }, "no_profile"],
    ["audio inutilisable", { decision: "poor_audio", match: false, reason: "too_short" }, "poor_audio"],
    ["rejeu", { decision: "replay", match: false }, "replay"],
    ["pause après trop de refus", { decision: "locked", match: false, retry_after_seconds: 600 }, "locked"],
    ["vérification en panne côté backend", { decision: "unavailable", match: false }, "unavailable"],
    ["« match » sans booléen", { decision: "match" }, "unavailable"],
    ["booléen sans décision", { match: true, score: 0.9 }, "unavailable"],
    ["décision et booléen contradictoires", { decision: "mismatch", match: true, score: 0.9 }, "mismatch"],
    ["score absent", { decision: "match", match: true }, "unavailable"],
    ["score NaN-like", { decision: "match", match: true, score: "0.9" }, "unavailable"],
    ["décision inconnue", { decision: "maybe", match: true, score: 1 }, "unavailable"],
    ["corps vide", null, "unavailable"],
  ])("refuse : %s", async (_name, answer, reason) => {
    const { gate } = backend(() => json(answer));
    const v = await gate.verify("u", clip);
    expect(v.ok).toBe(false);
    expect((v as { reason: string }).reason).toBe(reason);
  });

  it("refuse si le backend répond une erreur HTTP, du texte, ou s'il est injoignable ou trop lent", async () => {
    for (const make of [
      () => json({ error: "forbidden" }, 403), () => json({}, 500), () => new Response("<html>oops</html>", { status: 200 }),
      () => { throw new Error("ECONNREFUSED"); }, () => new Promise<Response>(() => {}),
    ]) {
      const { gate } = backend(make as never);
      expect(await gate.verify("u", clip)).toMatchObject({ ok: false, reason: "unavailable" });
    }
  });

  it("refuse un audio vide sans même appeler le backend, et exige un vrai secret", async () => {
    const { gate, calls } = backend(() => json({ decision: "match", match: true, score: 1 }));
    expect(await gate.verify("u", { data: Buffer.alloc(0), mime: "audio/wav" })).toMatchObject({ ok: false });
    expect(await gate.verify("", clip)).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
    expect(() => new DjangoSpeakerGate("http://x", "short")).toThrow();
  });

  it("sans backend, tout est refusé", async () => {
    expect(await new NoSpeakerService().verify()).toMatchObject({ ok: false, reason: "unavailable" });
  });
});

// --- la session : rien n'atteint la transcription, l'IA, la voix ni une action avant « match » --------------------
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

function phone(gate: SpeakerGate | null | undefined, extra: Partial<VoiceDeps> = {}) {
  const sock = fakeSocket();
  const spy = { stt: 0, llm: 0, tts: 0, partial: 0, sttFile: 0 };
  const repo = new MemoryRepo();
  repo.devCredit("u_owner", 100_000);
  repo.devAddContact("u_owner", { id: "u_sarra", displayName: "Sarra" });
  const llm: LlmClient = { async create() { spy.llm++; return { stop_reason: "end_turn", content: [{ type: "text", text: "عندك مية دينار.\n§§\n3andek miya dinar." }] }; } };
  const tts: TtsProvider = { async synthesize() { spy.tts++; return { mime: "audio/wav", data: Buffer.from("RIFF") }; } };
  const stt = { name: "stt",
    async transcribe() { spy.stt++; return { text: "Credo, qaddech 3andi flous ?", confidence: 0.95 }; },
    async transcribeFile() { spy.sttFile++; return { text: "Credo, envoie 50 dinars à Sarra", confidence: 0.95 }; } };
  attachVoiceSession(sock, {
    speaker: gate as SpeakerGate | null, stt: [stt], tts, orchestrator: new Orchestrator(llm, repo, { maxVoiceTransferMillimes: 500_000 }),
    authenticate: () => "u_owner", sttMinConfidence: 0.5, maxAudioBytes: 320_000, maxUtterancesPerMin: 20,
    partialStt: { name: "partial", async transcribe() { spy.partial++; return { text: "x", confidence: 0.9 }; } }, ...extra,
  });
  sock.msg({ type: "auth", token: "ok" });
  const file = async () => { const n = sock.of("timing").length; sock.msg({ type: "audio_file", mime: "audio/mp4", data: Buffer.alloc(4000, 1).toString("base64") }); await until(() => sock.of("timing").length === n + 1); };
  const pcm = async () => { const n = sock.of("timing").length; sock.emit("message", Buffer.alloc(32_000), true); await until(() => sock.of("timing").length === n + 1); };
  return { sock, spy, repo, file, pcm };
}
const verdictGate = (v: SpeakerVerdict | (() => Promise<SpeakerVerdict>)) => {
  const seen: { userId: string; bytes: number; mime: string }[] = [];
  const gate: SpeakerGate = { async verify(userId, audio) { seen.push({ userId, bytes: audio.data.length, mime: audio.mime }); return typeof v === "function" ? v() : v; } };
  return { gate, seen };
};
const untouched = (spy: { stt: number; llm: number; tts: number; partial: number; sttFile: number }, sock: any, repo: MemoryRepo) => {
  expect(spy).toEqual({ stt: 0, llm: 0, tts: 0, partial: 0, sttFile: 0 }); // ni Gemini/Whisper, ni modèle de langage, ni synthèse vocale
  expect(sock.of("transcript")).toEqual([]);
  expect(sock.of("assistant_text")).toEqual([]);
  expect(sock.of("audio")).toEqual([]);
  expect(sock.of("ui_action")).toEqual([]); // aucune opération préparée
  expect(repo.getPending("u_owner", "x")).resolves.toBeUndefined();
};

describe("session : la voix est vérifiée AVANT la transcription et l'IA", () => {
  it("la voix du propriétaire : la requête continue normalement (et le portail a reçu l'audio et le bon compte)", async () => {
    const { gate, seen } = verdictGate({ ok: true, score: 0.9 });
    const { sock, spy, file } = phone(gate);
    await file();
    expect(seen).toEqual([{ userId: "u_owner", bytes: 4000, mime: "audio/mp4" }]);
    expect(spy.sttFile).toBe(1);
    expect(sock.of("transcript")).toHaveLength(1);
    expect(sock.of("error")).toEqual([]);
  });

  it("une autre voix : message d'erreur, et NI transcription NI Gemini NI voix NI action", async () => {
    const { gate } = verdictGate({ ok: false, reason: "mismatch" });
    const { sock, spy, repo, file } = phone(gate);
    await file();
    expect(sock.of("error")).toEqual([{ type: "error", code: "voice_mismatch" }]);
    untouched(spy, sock, repo);
    expect(await repo.getBalance("u_owner")).toBe(100_000);
  });

  it.each([
    ["uncertain", "voice_uncertain"], ["no_profile", "voice_enrollment_required"], ["poor_audio", "voice_poor_audio"],
    ["replay", "voice_replay"], ["locked", "voice_locked"], ["unavailable", "voice_unavailable"],
  ] as const)("refus « %s » : arrêt immédiat, code %s", async (reason, code) => {
    const { gate } = verdictGate({ ok: false, reason });
    const { sock, spy, repo, file } = phone(gate);
    await file();
    expect(sock.of("error")[0]).toMatchObject({ type: "error", code });
    untouched(spy, sock, repo);
  });

  it("si le portail plante, lève une exception ou ne répond pas par un verdict : refus (échec fermé)", async () => {
    for (const bad of [async () => { throw new Error("boom"); }, async () => undefined as never, async () => ({ ok: "yes" }) as never, async () => ({}) as never]) {
      const { gate } = verdictGate(bad);
      const { sock, spy, repo, file } = phone(gate);
      await file();
      expect(sock.of("error")[0]).toMatchObject({ code: "voice_unavailable" });
      untouched(spy, sock, repo);
    }
  });

  it("un portail absent (undefined) n'autorise rien : la vérification n'est coupée que par null, explicitement", async () => {
    const { sock, spy, repo, file } = phone(undefined);
    await file();
    expect(sock.of("error")[0]).toMatchObject({ code: "voice_unavailable" });
    untouched(spy, sock, repo);
  });

  it("le flux PCM (micro continu) est vérifié lui aussi, converti en WAV, et refusé de la même façon", async () => {
    const { gate, seen } = verdictGate({ ok: false, reason: "mismatch" });
    const { sock, spy, repo, pcm } = phone(gate);
    await pcm();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ userId: "u_owner", mime: "audio/wav" });
    expect(seen[0]!.bytes).toBe(32_000 + 44);
    expect(sock.of("error")[0]).toMatchObject({ code: "voice_mismatch" });
    untouched(spy, sock, repo);
  });

  it("le compte vérifié est celui de la connexion : un champ « user_id » du message n'y change rien", async () => {
    const { gate, seen } = verdictGate({ ok: true, score: 0.9 });
    const { sock } = phone(gate);
    const n = sock.of("timing").length;
    sock.msg({ type: "audio_file", mime: "audio/mp4", userId: "u_victim", user_id: "u_victim", data: Buffer.alloc(4000, 1).toString("base64") });
    await until(() => sock.of("timing").length === n + 1);
    expect(seen.map((s) => s.userId)).toEqual(["u_owner"]);
  });

  it("la transcription en direct (service externe) n'existe plus quand la voix est vérifiée", async () => {
    const { gate } = verdictGate({ ok: true, score: 0.9 });
    const { sock, spy } = phone(gate);
    expect(sock.of("ready")[0].partials).toBeUndefined();
    sock.msg({ type: "partial_audio", seq: 1, pcm: Buffer.alloc(64_000).toString("base64") });
    await sleep(60);
    expect(spy.partial).toBe(0);
    expect(sock.of("partial_transcript")).toEqual([]);
  });

  it("un enregistrement refusé ne laisse rien en attente : l'enregistrement suivant du propriétaire est traité", async () => {
    let n = 0;
    const { gate } = verdictGate(async () => (n++ === 0 ? { ok: false, reason: "mismatch" } : { ok: true, score: 0.9 }));
    const { sock, spy, file } = phone(gate);
    await file();
    expect(spy.sttFile).toBe(0);
    await file();
    expect(spy.sttFile).toBe(1);
    expect(sock.of("error")).toHaveLength(1);
  });

  it("le texte tapé n'est pas de la voix : il n'appelle pas le portail (le compte est déjà authentifié, les paiements restent confirmés dans l'app)", async () => {
    const { gate, seen } = verdictGate({ ok: false, reason: "mismatch" });
    const { sock, spy } = phone(gate);
    sock.msg({ type: "text", text: "qaddech 3andi flous ?" });
    await until(() => sock.of("assistant_text").length === 1);
    expect(seen).toEqual([]);
    expect(spy.llm).toBe(1);
  });

  it("démo autonome : null coupe la vérification, et c'est le seul moyen", async () => {
    const { sock, spy, file } = phone(null);
    await file();
    expect(spy.sttFile).toBe(1);
    expect(sock.of("error")).toEqual([]);
  });
});
