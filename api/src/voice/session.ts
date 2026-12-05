import type { WebSocket, RawData } from "ws";
import { Orchestrator, type HistoryItem } from "../ai/orchestrator.js";
import { transcribeWithConsensus, type SttProvider } from "../stt/provider.js";
import type { TtsProvider } from "../tts/provider.js";

export interface VoiceDeps {
  stt: SttProvider[];
  tts: TtsProvider | null;
  orchestrator: Orchestrator;
  authenticate: (token: string) => string | null;
  sttMinConfidence: number;
  maxAudioBytes: number;       // 16 kHz PCM16 : 32 000 octets/s
  maxUtterancesPerMin: number;
}
const SAMPLE_RATE = 16_000;
const VOCAB = "CreDo, STEG, SONEDE, dinar, dinars, millimes, flousi, solde, transfert";

export function attachVoiceSession(socket: WebSocket, deps: VoiceDeps) {
  let userId: string | null = null;
  let history: HistoryItem[] = [];
  const stamps: number[] = [];
  let queue: Promise<void> = Promise.resolve();
  const send = (m: unknown) => { if (socket.readyState === 1) socket.send(JSON.stringify(m)); };

  const authTimer = setTimeout(() => { if (!userId) socket.close(4401, "auth timeout"); }, 5000);
  socket.on("close", () => clearTimeout(authTimer));

  async function speakAndReply(text: string, uiActions: unknown[] = []) {
    for (const a of uiActions) send({ type: "ui_action", action: a });
    send({ type: "assistant_text", text });
    if (deps.tts) {
      try {
        const a = await deps.tts.synthesize(text);
        send({ type: "audio", mime: a.mime, data: a.data.toString("base64") });
      } catch { /* le client retombe sur la synthèse vocale du navigateur */ }
    }
  }

  async function processTranscript(text: string, confidence: number | null, disagreement: boolean) {
    send({ type: "transcript", text, confidence });
    if (disagreement) return speakAndReply("J'ai entendu deux montants différents. Peux-tu répéter le montant ?");
    if (confidence !== null && confidence < deps.sttMinConfidence)
      return speakAndReply("Je n'ai pas bien compris. Peux-tu répéter ?");
    const r = await deps.orchestrator.handle(userId!, text, history);
    history = [...history, { role: "user" as const, content: text }, { role: "assistant" as const, content: r.text }].slice(-12);
    await speakAndReply(r.text, r.uiActions);
  }

  async function onAudio(buf: Buffer) {
    if (buf.length > deps.maxAudioBytes) return send({ type: "error", code: "audio_too_long" });
    if (buf.length < SAMPLE_RATE * 2 * 0.3) return; // < 0,3 s : bruit
    const pcm = new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length - (buf.length % 2)));
    const t = await transcribeWithConsensus(deps.stt, pcm, SAMPLE_RATE, VOCAB);
    if (!t) return speakAndReply("Je n'ai rien compris, peux-tu répéter ?");
    await processTranscript(t.text, t.confidence, t.amountDisagreement);
  }

  socket.on("message", (data: RawData, isBinary: boolean) => {
    if (!userId) {
      try {
        const m = JSON.parse(data.toString());
        const uid = m?.type === "auth" && typeof m.token === "string" ? deps.authenticate(m.token) : null;
        if (!uid) return socket.close(4401, "unauthorized");
        userId = uid; send({ type: "ready" });
      } catch { socket.close(4401, "unauthorized"); }
      return;
    }
    const now = Date.now();
    while (stamps.length && now - stamps[0]! > 60_000) stamps.shift();
    if (stamps.length >= deps.maxUtterancesPerMin) return send({ type: "error", code: "rate_limited" });
    stamps.push(now);

    queue = queue.then(async () => {
      send({ type: "state", state: "PROCESSING" });
      try {
        if (isBinary) await onAudio(Buffer.from(data as Buffer));
        else {
          const m = JSON.parse(data.toString());
          if (m?.type === "text" && typeof m.text === "string" && m.text.length <= 300)
            await processTranscript(m.text, null, false);
        }
      } catch (e) {
        console.error("voice error:", (e as Error).message);
        await speakAndReply("Désolé, un problème technique est survenu. Réessaie dans un instant.");
      } finally { send({ type: "state", state: "IDLE" }); }
    });
  });
}
