import { pcm16ToWav } from "../stt/provider.js";

export interface TtsProvider {
  synthesize(text: string, signal?: AbortSignal): Promise<{ mime: string; data: Buffer }>;
}

export class ElevenLabsTts implements TtsProvider {
  /** modelId : « eleven_flash_v2_5 » vise la latence la plus basse ; « eleven_multilingual_v2 » la qualité. */
  constructor(private apiKey: string, private voiceId: string, private modelId = "eleven_multilingual_v2") {}
  async synthesize(text: string, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(15_000);
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(this.voiceId)}?output_format=mp3_44100_128`,
      { method: "POST", headers: { "xi-api-key": this.apiKey, "content-type": "application/json" },
        body: JSON.stringify({ text, model_id: this.modelId }),
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
    if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
    return { mime: "audio/mpeg", data: Buffer.from(await res.arrayBuffer()) };
  }
}

/**
 * Synthèse vocale Gemini (même clé que le LLM). Le modèle lit le texte avec la consigne de style
 * (derja tunisienne, ton drôle) : c'est un vrai modèle de voix, pas une voix système du navigateur.
 *
 * Le palier gratuit est très limité (≈ 10 requêtes par modèle) : on enchaîne plusieurs modèles, et un modèle
 * qui répond 429 (quota) est mis de côté le temps indiqué par Google (défaut : 1 h).
 */
export const DEFAULT_GEMINI_TTS_MODELS = ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts", "gemini-2.5-flash-preview-tts"];

export class GeminiTts implements TtsProvider {
  private blockedUntil = new Map<string, number>();
  private models: string[];

  constructor(
    private apiKey: string,
    models: string | string[] = DEFAULT_GEMINI_TTS_MODELS,
    private voiceName = "Puck",
    // Vide par défaut : une consigne de style écrite devant le texte est LUE À VOIX HAUTE par ces modèles (mesuré :
    // « Lis ce texte à voix haute avec un vrai accent tunisien… » prononcé avant chaque réponse, et deux fois plus lent).
    // Le texte est déjà en derja en lettres arabes ; l'accent vient de lui et de la voix choisie.
    private style = "",
    private fetchImpl: typeof fetch = fetch,
    private now: () => number = Date.now,
  ) {
    this.models = (Array.isArray(models) ? models : models.split(",")).map((m) => m.trim()).filter(Boolean);
    if (!this.models.length) this.models = [...DEFAULT_GEMINI_TTS_MODELS];
  }

  /** Modèles utilisables maintenant (non bloqués par un quota). */
  available(): string[] {
    return this.models.filter((m) => (this.blockedUntil.get(m) ?? 0) <= this.now());
  }

  async synthesize(text: string, signal?: AbortSignal) {
    const errors: string[] = [];
    for (const model of this.available()) {
      if (signal?.aborted) break;
      try {
        return await this.once(model, text, signal);
      } catch (e) {
        const err = e as Error & { status?: number; retryMs?: number };
        errors.push(`${model}: ${err.message}`);
        if (err.status === 429) this.blockedUntil.set(model, this.now() + (err.retryMs ?? 3_600_000));
        else if (err.status !== 400 && err.status !== 404 && err.status !== 500 && err.status !== 503) break; // timeout / annulation : on n'insiste pas
      }
    }
    throw new Error(errors.length ? `TTS Gemini indisponible (${errors.join(" ; ")})` : "TTS Gemini : quota épuisé sur tous les modèles");
  }

  private async once(model: string, text: string, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(Number(process.env.GEMINI_TTS_TIMEOUT_MS || 15_000));
    const res = await this.fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: this.style ? `${this.style}\n${text}` : text }] }],
          generationConfig: { responseModalities: ["AUDIO"],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: this.voiceName } } } },
        }),
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
    if (!res.ok) {
      let retryMs: number | undefined;
      try {
        const j: any = await res.json();
        const delay = (j?.error?.details ?? []).find((d: any) => typeof d?.retryDelay === "string")?.retryDelay;
        if (delay) retryMs = Math.max(1_000, Number.parseFloat(delay) * 1000);
      } catch { /* corps non JSON */ }
      throw Object.assign(new Error(`HTTP ${res.status}${res.status === 429 ? " (quota)" : ""}`), { status: res.status, retryMs });
    }
    const j: any = await res.json();
    const part = (j.candidates?.[0]?.content?.parts ?? []).find((p: any) => p.inlineData?.data);
    if (!part) throw Object.assign(new Error("pas d'audio dans la réponse"), { status: 500 });
    const mime = String(part.inlineData.mimeType ?? "").toLowerCase();
    const bytes = Buffer.from(part.inlineData.data, "base64");
    if (mime.includes("wav")) return { mime: "audio/wav", data: bytes };
    if (mime.includes("l16") || mime.includes("pcm")) {
      // PCM 16 bits mono brut (little-endian chez Gemini) -> WAV.
      const rate = Number(/rate=(\d+)/.exec(mime)?.[1] ?? 24000);
      const aligned = Uint8Array.from(bytes.subarray(0, bytes.length - (bytes.length % 2))); // copie alignée sur 2 octets
      const pcm = new Int16Array(aligned.buffer);
      return { mime: "audio/wav", data: pcm16ToWav(pcm, rate) };
    }
    return { mime: mime || "audio/mpeg", data: bytes };
  }
}

/**
 * Voix neuronale TUNISIENNE de Microsoft Azure (ar-TN-HediNeural / ar-TN-ReemNeural) : vrai accent tunisien.
 * Sert de relais quand Gemini n'a plus de quota. Clé et région : portail Azure, ressource « Speech ».
 */
const escapeXml = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
export class AzureTts implements TtsProvider {
  constructor(private apiKey: string, private region: string, private voice = "ar-TN-HediNeural",
    private fetchImpl: typeof fetch = fetch) {}
  async synthesize(text: string, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(15_000);
    const lang = /^[a-z]{2}-[A-Z]{2}/.exec(this.voice)?.[0] ?? "ar-TN";
    const res = await this.fetchImpl(`https://${encodeURIComponent(this.region)}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: "POST",
      headers: { "Ocp-Apim-Subscription-Key": this.apiKey, "content-type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3", "user-agent": "credo-voice" },
      body: `<speak version="1.0" xml:lang="${lang}"><voice name="${escapeXml(this.voice)}">${escapeXml(text)}</voice></speak>`,
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
    if (!res.ok) throw new Error(`TTS Azure HTTP ${res.status}`);
    return { mime: "audio/mpeg", data: Buffer.from(await res.arrayBuffer()) };
  }
}

/** Voix locale : tout serveur compatible OpenAI POST /v1/audio/speech (ex. ml/stt_server.py --tts facebook/mms-tts-ara). */
export class OpenAICompatibleTts implements TtsProvider {
  constructor(private baseUrl: string, private model = "local", private voice = "default", private apiKey = "",
    private fetchImpl: typeof fetch = fetch) {}
  async synthesize(text: string, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(10_000);
    const res = await this.fetchImpl(`${this.baseUrl.replace(/\/$/, "")}/audio/speech`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}) },
      body: JSON.stringify({ model: this.model, voice: this.voice, input: text, response_format: "wav" }),
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
    if (!res.ok) throw new Error(`TTS local HTTP ${res.status}`);
    return { mime: res.headers.get("content-type") || "audio/wav", data: Buffer.from(await res.arrayBuffer()) };
  }
}

/** Essaie les voix dans l'ordre : la première qui répond gagne (ex. locale, puis Gemini). */
export class FallbackTts implements TtsProvider {
  constructor(private providers: TtsProvider[]) {}
  async synthesize(text: string, signal?: AbortSignal) {
    const errors: string[] = [];
    for (const p of this.providers) {
      if (signal?.aborted) break;
      try { return await p.synthesize(text, signal); } catch (e) { errors.push((e as Error).message); }
    }
    throw new Error(errors.join(" ; ") || "aucune voix disponible");
  }
}
