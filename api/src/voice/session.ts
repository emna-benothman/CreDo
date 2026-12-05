import type { WebSocket, RawData } from "ws";
import { Orchestrator, type HistoryItem } from "../ai/orchestrator.js";
import { buildVocabularyPrompt, transcribeWithConsensus, type SttProvider } from "../stt/provider.js";
import type { TtsProvider } from "../tts/provider.js";

export interface VoiceDeps {
  stt: SttProvider[];
  tts: TtsProvider | null;
  orchestrator: Orchestrator;
  authenticate: (token: string) => string | null;
  sttMinConfidence: number;
  maxAudioBytes: number;       // 16 kHz PCM16 : 32 000 octets/s
  maxUtterancesPerMin: number;
  authTimeoutMs?: number;
}
const SAMPLE_RATE = 16_000;
const MAX_PENDING = 3;

export function normalizeRawData(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

export function attachVoiceSession(socket: WebSocket, deps: VoiceDeps) {
  let userId: string | null = null;
  let closed = false;
  let history: HistoryItem[] = [];
  const stamps: number[] = [];
  const pending: Array<() => Promise<void>> = [];
  let running = false;
  const send = (m: unknown) => { if (!closed && socket.readyState === 1) socket.send(JSON.stringify(m)); };

  const closeAuth = (reason: string) => {
    closed = true;
    clearTimeout(authTimer);
    pending.length = 0;
    socket.close(4401, reason);
  };

  const authTimer = setTimeout(() => { if (!userId && !closed) closeAuth("auth timeout"); }, deps.authTimeoutMs ?? 5000);
  socket.on("close", () => { closed = true; clearTimeout(authTimer); pending.length = 0; });

  async function speakAndReply(text: string, uiActions: unknown[] = []) {
    if (closed) return;
    for (const a of uiActions) send({ type: "ui_action", action: a });
    send({ type: "assistant_text", text });
    if (deps.tts && !closed) {
      try {
        const a = await deps.tts.synthesize(text);
        send({ type: "audio", mime: a.mime, data: a.data.toString("base64") });
      } catch { /* le client retombe sur la synthèse vocale du navigateur */ }
    }
  }

  async function processTranscript(text: string, confidence: number | null, disagreement: boolean) {
    if (closed) return;
    send({ type: "transcript", text, confidence });
    if (disagreement) return speakAndReply("J'ai entendu deux montants différents. Peux-tu répéter le montant ?");
    if (confidence !== null && confidence < deps.sttMinConfidence)
      return speakAndReply("Je n'ai pas bien compris. Peux-tu répéter ?");
    const opEpoch = await deps.orchestrator.currentOpEpoch(userId!);
    let streamedTtsCount = 0;
    let ttsChain: Promise<void> = Promise.resolve();
    const r = await deps.orchestrator.handle(userId!, text, history, (sentence) => {
      if (!deps.tts || closed) return;
      streamedTtsCount++;
      ttsChain = ttsChain.then(async () => {
        try {
          const a = await deps.tts!.synthesize(sentence);
          send({ type: "audio", mime: a.mime, data: a.data.toString("base64") });
        } catch {}
      });
    });
    if (closed) return;
    history = [...history, { role: "user" as const, content: text, opEpoch }, { role: "assistant" as const, content: r.text, opEpoch }].slice(-12);
    if (streamedTtsCount > 0) {
      for (const a of r.uiActions) send({ type: "ui_action", action: a });
      send({ type: "assistant_text", text: r.text });
      await ttsChain;
    } else {
      await speakAndReply(r.text, r.uiActions);
    }
  }

  async function onAudio(buf: Buffer) {
    const pcm = new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length - (buf.length % 2)));
    const contacts = await deps.orchestrator.contactNames(userId!);
    const vocab = buildVocabularyPrompt(contacts);
    const t = await transcribeWithConsensus(deps.stt, pcm, SAMPLE_RATE, vocab, contacts);
    if (closed) return;
    if (!t) return speakAndReply("Je n'ai rien compris, peux-tu répéter ?");
    await processTranscript(t.text, t.confidence, t.amountDisagreement);
  }

  async function drain() {
    running = true;
    try {
      while (!closed && pending.length > 0) {
        const task = pending.shift()!;
        send({ type: "state", state: "PROCESSING" });
        try {
          await task();
        } catch (e) {
          console.error("voice error:", (e as Error).message);
          await speakAndReply("Désolé, un problème technique est survenu. Réessaie dans un instant.");
        } finally {
          send({ type: "state", state: "IDLE" });
        }
      }
    } finally {
      running = false;
    }
  }

  socket.on("message", (data: RawData, isBinary: boolean) => {
    if (closed) return;
    if (!userId) {
      if (isBinary) return closeAuth("unauthorized");
      try {
        const m = JSON.parse(normalizeRawData(data).toString("utf8"));
        const uid = m?.type === "auth" && typeof m.token === "string" ? deps.authenticate(m.token) : null;
        if (!uid) return closeAuth("unauthorized");
        userId = uid;
        clearTimeout(authTimer);
        send({ type: "ready" });
      } catch { closeAuth("unauthorized"); }
      return;
    }

    let task: () => Promise<void>;
    if (isBinary) {
      const buf = normalizeRawData(data);
      if (buf.length > deps.maxAudioBytes) return send({ type: "error", code: "audio_too_long" });
      if (buf.length < SAMPLE_RATE * 2 * 0.3) return; // < 0,3 s : bruit
      task = () => onAudio(buf);
    } else {
      let m: any;
      try { m = JSON.parse(normalizeRawData(data).toString("utf8")); }
      catch { return send({ type: "error", code: "invalid_message" }); }
      if (m?.type !== "text" || typeof m.text !== "string") return send({ type: "error", code: "invalid_message" });
      const trimmed = m.text.trim();
      if (trimmed.length === 0 || m.text.length > 300) return send({ type: "error", code: "invalid_text" });
      task = () => processTranscript(trimmed, null, false);
    }

    const now = Date.now();
    while (stamps.length && now - stamps[0]! > 60_000) stamps.shift();
    if (stamps.length >= deps.maxUtterancesPerMin) return send({ type: "error", code: "rate_limited" });
    if (pending.length >= MAX_PENDING) return send({ type: "error", code: "busy" });
    stamps.push(now);

    pending.push(task);
    if (!running) void drain();
  });
}
