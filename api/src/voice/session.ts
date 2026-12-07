import type { WebSocket, RawData } from "ws";
import { Orchestrator, historyContent, type HistoryItem } from "../ai/orchestrator.js";
import { buildVocabularyPrompt, pcm16ToWav, transcribeWithConsensus, type AudioFile, type SttProvider } from "../stt/provider.js";
import type { TtsProvider } from "../tts/provider.js";
import { REFUSAL_CODE, type SpeakerGate } from "./speaker.js";
import { endsWithQuestion, parseWake } from "./wake.js";

export interface VoiceDeps {
  stt: SttProvider[];
  tts: TtsProvider | null;
  orchestrator: Orchestrator;
  authenticate: (token: string) => string | null;
  sttMinConfidence: number;
  maxAudioBytes: number;       // 16 kHz PCM16 : 32 000 octets/s
  maxUtterancesPerMin: number;
  authTimeoutMs?: number;
  /**
   * STT rapide pour la transcription EN DIRECT (affichage uniquement, jamais envoyé à l'IA).
   * Optionnel : chaque transcription partielle est un appel STT facturé.
   */
  partialStt?: SttProvider | null;
  maxPartialsPerMin?: number;
  /**
   * Une commande PARLÉE doit commencer par « Credo » (par défaut). Les messages tapés n'en ont pas besoin.
   * Une réponse à une question que CreDo vient de poser (« quel Ahmed ? ») n'a pas besoin de le répéter.
   */
  wake?: boolean;
  /** Synthétiser chaque phrase dès qu'elle est écrite (voix qui démarre plus tôt, plus de requêtes) ou la réponse entière en une fois. */
  streamTts?: boolean;
  /**
   * Qui parle : TOUT enregistrement (audio_file, flux PCM) est vérifié contre la voix enregistrée du compte
   * AVANT la transcription et l'IA ; un refus ou une panne arrête la requête. `null` = vérification coupée
   * explicitement (démo autonome sans comptes, voir index.ts) ; il n'y a pas de valeur par défaut.
   */
  speaker: SpeakerGate | null;
}
const FOLLOW_UP_MS = 30_000;
const SAMPLE_RATE = 16_000;
const MAX_PENDING = 3;
const MIN_PARTIAL_BYTES = SAMPLE_RATE * 2 * 0.5; // 0,5 s
const MIN_FILE_BYTES = 800;                        // en dessous : pas un vrai enregistrement
const FILE_MIMES = /^audio\/(mp4|m4a|x-m4a|aac|mpeg|wav|x-wav|webm|ogg)(;.*)?$/i;

interface Turn {
  id: number;
  ttsFailed?: boolean;
  /** "stt" : transcription en cours (non interruptible) ; "respond" : IA + synthèse vocale (interruptible). */
  phase: "stt" | "respond";
  ctrl: AbortController;
  startedAt: number;
  sttMs?: number;
  firstSentenceMs?: number;
  firstAudioMs?: number;
}

export function normalizeRawData(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

const toPcm16 = (buf: Buffer) =>
  new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length - (buf.length % 2)));

export function attachVoiceSession(socket: WebSocket, deps: VoiceDeps) {
  let userId: string | null = null;
  let closed = false;
  let history: HistoryItem[] = [];
  const stamps: number[] = [];
  const partialStamps: number[] = [];
  let partialInFlight = false;
  const pending: Array<(turn: Turn) => Promise<void>> = [];
  let running = false;
  let turnSeq = 0;
  let current: Turn | null = null;
  let askedAt = 0; // quand CreDo a posé sa dernière question
  const send = (m: unknown) => { if (!closed && socket.readyState === 1) socket.send(JSON.stringify(m)); };

  const shutdown = () => {
    closed = true;
    clearTimeout(authTimer);
    pending.length = 0;
    current?.ctrl.abort(); // ne pas continuer à payer LLM/TTS pour un client parti
  };
  const closeAuth = (reason: string) => { shutdown(); socket.close(4401, reason); };

  const authTimer = setTimeout(() => { if (!userId && !closed) closeAuth("auth timeout"); }, deps.authTimeoutMs ?? 5000);
  socket.on("close", shutdown);

  function sendAudio(turn: Turn, a: { mime: string; data: Buffer }) {
    if (closed || turn.ctrl.signal.aborted) return;
    turn.firstAudioMs ??= Date.now() - turn.startedAt;
    send({ type: "audio", turn: turn.id, mime: a.mime, data: a.data.toString("base64") });
  }

  /** Voix serveur en échec : le client lit tout de suite la réponse avec la voix du navigateur. */
  function ttsFailed(turn: Turn, e: unknown) {
    if (closed || turn.ctrl.signal.aborted || turn.ttsFailed) return;
    turn.ttsFailed = true;
    console.warn("tts:", (e as Error)?.message ?? e);
    send({ type: "tts_failed", turn: turn.id });
  }

  /** text : à prononcer (lettres arabes) ; display : à afficher (arabizi), par défaut le même texte. */
  async function speakAndReply(turn: Turn, text: string, display: string = text) {
    if (closed) return;
    send({ type: "assistant_text", turn: turn.id, text: display, spoken: text });
    if (endsWithQuestion(display) || endsWithQuestion(text)) askedAt = Date.now();
    if (tts && !closed && !turn.ctrl.signal.aborted) {
      try {
        sendAudio(turn, await tts.synthesize(text, turn.ctrl.signal));
      } catch (e) { ttsFailed(turn, e); }
    }
  }

  /** shown : ce que l'utilisateur a dit en entier (avec « Credo »), quand `text` n'est que la commande. */
  async function processTranscript(turn: Turn, text: string, confidence: number | null, disagreement: boolean, source: "voice" | "text" = "text", shown: string = text) {
    if (closed) return;
    send({ type: "transcript", turn: turn.id, text: shown, confidence });
    turn.phase = "respond";
    if (disagreement) return speakAndReply(turn, "سمعت زوز مبالغ مختلفين. تنجّم تعاودلي المبلغ بالضبط؟",
      "Sma3t zouz mbalegh mkhtalfin. Tnajjem t3awedli el mablagh bedhabt ?");
    if (confidence !== null && confidence < deps.sttMinConfidence)
      return speakAndReply(turn, "سامحني، ما فهمتش مليح. تنجّم تعاود؟", "Sma7ni, ma fhemtech mlee7. Tnajjem t3awed ?");

    const { signal } = turn.ctrl;
    const opEpoch = await deps.orchestrator.currentOpEpoch(userId!);
    let streamedTtsCount = 0;
    let sendChain: Promise<void> = Promise.resolve();
    const r = await deps.orchestrator.handle(userId!, text, history, (sentence) => {
      turn.firstSentenceMs ??= Date.now() - turn.startedAt;
      if (!tts || closed || signal.aborted || !deps.streamTts) return;
      streamedTtsCount++;
      // Synthèse lancée IMMÉDIATEMENT (en parallèle des phrases suivantes) ; seul l'envoi reste ordonné.
      const audio = tts.synthesize(sentence, signal).catch((e) => { ttsFailed(turn, e); return null; });
      sendChain = sendChain.then(async () => { const a = await audio; if (a) sendAudio(turn, a); });
    }, signal, source);
    if (closed) return;

    const assistantContent = r.interrupted ? `${r.text || "…"} [interrompu par l'utilisateur]` : historyContent(r);
    history = [...history, { role: "user" as const, content: text, opEpoch },
      { role: "assistant" as const, content: assistantContent, opEpoch }].slice(-12);
    // Les actions déjà produites (ex. opération EN ATTENTE créée) reflètent l'état réel du backend : on les envoie toujours.
    for (const a of r.uiActions) send({ type: "ui_action", turn: turn.id, action: a });
    if (r.interrupted) return send({ type: "interrupted", turn: turn.id });

    if (streamedTtsCount > 0) {
      if (endsWithQuestion(r.display ?? r.text) || endsWithQuestion(r.text)) askedAt = Date.now();
      send({ type: "assistant_text", turn: turn.id, text: r.display ?? r.text, spoken: r.text });
      await sendChain;
    } else {
      await speakAndReply(turn, r.text, r.display ?? r.text);
    }
  }

  /** Est-ce la voix du propriétaire du compte ? Sinon la requête s'arrête ICI : ni transcription, ni IA, ni voix, ni action. */
  async function speakerAllowed(turn: Turn, buf: Buffer | AudioFile): Promise<boolean> {
    if (deps.speaker === null) return true; // coupé en connaissance de cause (démo autonome)
    let verdict: Awaited<ReturnType<SpeakerGate["verify"]>> | undefined;
    try {
      const recording = Buffer.isBuffer(buf)
        ? { data: pcm16ToWav(toPcm16(buf), SAMPLE_RATE), mime: "audio/wav" }
        : { data: buf.data, mime: buf.mime };
      // Le compte vient de l'authentification de la connexion ; un champ du message ne peut pas le remplacer.
      verdict = await deps.speaker.verify(userId!, recording);
    } catch { verdict = undefined; } // `deps.speaker` absent aussi : sans portail, rien ne passe
    if (verdict?.ok === true) return true;
    const refused = verdict?.ok === false ? verdict : { ok: false as const, reason: "unavailable" as const };
    turn.phase = "respond";
    console.warn(`voice refused (${refused.reason}) for ${userId}`); // jamais d'audio ni d'empreinte dans les journaux
    send({ type: "error", code: REFUSAL_CODE[refused.reason] ?? "voice_unavailable",
      ...(refused.reason === "poor_audio" && refused.detail ? { reason: refused.detail } : {}),
      ...("retryAfterSeconds" in refused && refused.retryAfterSeconds ? { retryAfterSeconds: refused.retryAfterSeconds } : {}) });
    return false;
  }

  async function onAudio(turn: Turn, buf: Buffer | AudioFile) {
    if (!(await speakerAllowed(turn, buf))) return;
    const contacts = await deps.orchestrator.contactNames(userId!);
    const vocab = buildVocabularyPrompt(contacts);
    const input = Buffer.isBuffer(buf) ? toPcm16(buf) : buf;
    const t = await transcribeWithConsensus(deps.stt, input, SAMPLE_RATE, vocab, contacts);
    turn.sttMs = Date.now() - turn.startedAt;
    if (closed) return;
    if (!t) { turn.phase = "respond"; return speakAndReply(turn, "ما سمعتكش مليح. تنجّم تعاود؟",
      "Ma sma3tekch mlee7. Tnajjem t3awed ?"); }
    if (deps.wake === false) return processTranscript(turn, t.text, t.confidence, t.amountDisagreement, "voice");

    // Une commande parlée commence par « Credo ». Sans lui (et sans question en attente), on ne fait rien : ni IA, ni voix.
    const wake = parseWake(t.text);
    const answering = Date.now() - askedAt < FOLLOW_UP_MS;
    // A recording the user started by pressing the microphone is an explicit command: no wake word needed.
    // (Only the raw PCM stream, which can pick up background talk, is gated by « Credo ».)
    const pushToTalk = !Buffer.isBuffer(buf);
    if (!wake.heard && !answering && !pushToTalk) {
      turn.phase = "respond";
      send({ type: "transcript", turn: turn.id, text: t.text, confidence: t.confidence });
      send({ type: "wake_missing", turn: turn.id, text: t.text });
      return;
    }
    if (wake.heard && !wake.command) {
      turn.phase = "respond";
      send({ type: "transcript", turn: turn.id, text: t.text, confidence: t.confidence });
      return speakAndReply(turn, "إيه، نسمعك. شنوّة تحب؟", "Eh, nesma3ek. Chnowa t7eb ?");
    }
    await processTranscript(turn, wake.heard ? wake.command : t.text, t.confidence, t.amountDisagreement, "voice", t.text);
  }

  async function onPartialAudio(seq: number, buf: Buffer) {
    partialInFlight = true;
    try {
      const contacts = await deps.orchestrator.contactNames(userId!);
      const r = await deps.partialStt!.transcribe(toPcm16(buf), SAMPLE_RATE, buildVocabularyPrompt(contacts));
      if (r.text) send({ type: "partial_transcript", seq, text: r.text });
    } catch { /* une transcription partielle ratée n'a aucune conséquence */ }
    finally { partialInFlight = false; }
  }

  async function drain() {
    running = true;
    try {
      while (!closed && pending.length > 0) {
        const task = pending.shift()!;
        const turn: Turn = { id: ++turnSeq, phase: "stt", ctrl: new AbortController(), startedAt: Date.now() };
        current = turn;
        send({ type: "state", state: "PROCESSING", turn: turn.id });
        try {
          await task(turn);
        } catch (e) {
          if (!turn.ctrl.signal.aborted) {
            console.error("voice error:", (e as Error).message);
            await speakAndReply(turn, "سامحني، صارت مشكلة تقنية. عاود بعد شوية.",
              "Sma7ni, sarit mochkla te9nia. 3awed ba3d chwaya.");
          }
        } finally {
          current = null;
          send({ type: "timing", turn: turn.id, sttMs: turn.sttMs ?? null, firstSentenceMs: turn.firstSentenceMs ?? null,
            firstAudioMs: turn.firstAudioMs ?? null, totalMs: Date.now() - turn.startedAt, interrupted: turn.ctrl.signal.aborted });
          send({ type: "state", state: "IDLE", turn: turn.id });
        }
      }
    } finally {
      running = false;
    }
  }

  // La transcription en direct enverrait de l'audio à un service externe avant toute vérification de la voix.
  const partialsAllowed = !!deps.partialStt && deps.speaker === null;
  const announced = new Set<string>();
  let tts: VoiceDeps["tts"] = deps.tts; // voix utilisée pour CETTE connexion (voir l'authentification)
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
        // Le navigateur a une voix arabe TUNISIENNE (ex. Edge « Hedi » ar-TN) : elle a le bon accent, on la préfère
        // à la voix serveur (plus lente, quota). Sinon, voix serveur.
        tts = m.voice === "ar-TN" ? null : deps.tts;
        send({ type: "ready", ...(partialsAllowed ? { partials: true } : {}), ...(tts ? { serverTts: true } : {}) });
      } catch { closeAuth("unauthorized"); }
      return;
    }

    let task: (turn: Turn) => Promise<void>;
    if (isBinary) {
      const buf = normalizeRawData(data);
      if (buf.length > deps.maxAudioBytes) return send({ type: "error", code: "audio_too_long" });
      if (buf.length < SAMPLE_RATE * 2 * 0.3) return; // < 0,3 s : bruit
      task = (turn) => onAudio(turn, buf);
    } else {
      let m: any;
      try { m = JSON.parse(normalizeRawData(data).toString("utf8")); }
      catch { return send({ type: "error", code: "invalid_message" }); }

      // Interruption (barge-in) : l'utilisateur parle pendant que CreDo répond.
      // N'interrompt que la phase de réponse : une transcription en cours n'est jamais jetée.
      if (m?.type === "interrupt") {
        // Si le client précise le tour, on n'interrompt que celui-là (jamais un tour plus récent).
        const sameTurn = m.turn === undefined || m.turn === current?.id;
        if (current && sameTurn && current.phase === "respond" && !current.ctrl.signal.aborted) current.ctrl.abort();
        return;
      }

      // Enregistrement encodé (téléphone : m4a). Même traitement qu'un PCM : STT, puis IA, puis voix.
      if (m?.type === "audio_file") {
        if (typeof m.data !== "string" || typeof m.mime !== "string" || !FILE_MIMES.test(m.mime)) return send({ type: "error", code: "invalid_message" });
        if (m.data.length > Math.ceil(deps.maxAudioBytes / 3) * 4) return send({ type: "error", code: "audio_too_long" });
        const data = Buffer.from(m.data, "base64");
        if (data.length < MIN_FILE_BYTES) return send({ type: "error", code: "audio_too_short" });
        const file: AudioFile = { data, mime: m.mime.split(";")[0]!.toLowerCase() };
        task = (turn) => onAudio(turn, file);
        const now = Date.now();
        while (stamps.length && now - stamps[0]! > 60_000) stamps.shift();
        if (stamps.length >= deps.maxUtterancesPerMin) return send({ type: "error", code: "rate_limited" });
        if (pending.length >= MAX_PENDING) return send({ type: "error", code: "busy" });
        stamps.push(now);
        pending.push(task);
        if (!running) void drain();
        return;
      }

      if (m?.type === "partial_audio") {
        if (!partialsAllowed) return; // sans vérification de la voix, l'audio ne part vers aucun service externe
        if (typeof m.pcm !== "string" || !Number.isSafeInteger(m.seq)) return send({ type: "error", code: "invalid_message" });
        if (m.pcm.length > Math.ceil(deps.maxAudioBytes / 3) * 4) return send({ type: "error", code: "audio_too_long" });
        if (partialInFlight) return; // on saute : la prochaine partielle contiendra plus d'audio
        const now = Date.now();
        while (partialStamps.length && now - partialStamps[0]! > 60_000) partialStamps.shift();
        if (partialStamps.length >= (deps.maxPartialsPerMin ?? 60)) return;
        const buf = Buffer.from(m.pcm, "base64");
        if (buf.length < MIN_PARTIAL_BYTES) return;
        partialStamps.push(now);
        void onPartialAudio(m.seq, buf);
        return;
      }

      // Annonce vocale d'une confirmation : le serveur vérifie lui-même que l'opération est bien confirmée.
      if (m?.type === "announce_confirmed") {
        if (typeof m.id !== "string" || m.id.length > 100) return send({ type: "error", code: "invalid_message" });
        const opId = m.id;
        if (announced.has(opId)) return; // une seule annonce par opération
        announced.add(opId);
        task = async (turn) => {
          turn.phase = "respond";
          const t = await deps.orchestrator.confirmationSpeech(userId!, opId);
          if (t) await speakAndReply(turn, t.text, t.display);
        };
        if (pending.length >= MAX_PENDING) return send({ type: "error", code: "busy" });
        pending.push(task);
        if (!running) void drain();
        return;
      }

      if (m?.type !== "text" || typeof m.text !== "string") return send({ type: "error", code: "invalid_message" });
      const trimmed = m.text.trim();
      if (trimmed.length === 0 || m.text.length > 300) return send({ type: "error", code: "invalid_text" });
      task = (turn) => processTranscript(turn, trimmed, null, false);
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
