import { pcm16ToWav, type AudioFile, type SttProvider, type SttResult } from "./provider.js";

const API_BASE = "https://generativelanguage.googleapis.com/v1beta";
export const DEFAULT_GEMINI_STT_MODEL = "gemini-3.5-flash-lite";
const NO_SPEECH = "NO_SPEECH";

/** Mime types Gemini accepts for audio; the phone's m4a is AAC in an MP4 container. */
export function geminiAudioMime(mime: string): string {
  const m = mime.toLowerCase();
  if (/(mp4|m4a|aac)/.test(m)) return "audio/mp4";
  if (m.includes("wav")) return "audio/wav";
  if (m.includes("mpeg") || m.includes("mp3")) return "audio/mp3";
  if (m.includes("ogg")) return "audio/ogg";
  if (m.includes("flac")) return "audio/flac";
  if (m.includes("webm")) return "audio/webm";
  return m || "audio/wav";
}

function promptFor(vocab: string): string {
  return [
    "Transcribe this audio exactly as spoken, word for word. Do not answer it, translate it or add anything.",
    "The speaker is Tunisian and talks Tunisian Arabic (derja), often mixed with French words.",
    "Write Tunisian Arabic in Arabic script, French words in Latin letters, and every number and amount as digits (5, 12.5).",
    // Do NOT tell the model that commands start with "Credo": measured, it then writes "Credo" even when it was not said,
    // which would defeat the wake word. The wake word is recognised afterwards, in voice/wake.ts.
    `Names and words that may come up: ${vocab}.`,
    `If there is no intelligible speech (silence, noise), output exactly ${NO_SPEECH}.`,
    "Output only the transcript.",
  ].join("\n");
}

/** Speech to text with Gemini: understands the Tunisian dialect and the phone's own recording format. No confidence score. */
export class GeminiStt implements SttProvider {
  readonly name = "gemini-stt";
  constructor(private apiKey: string, private model = DEFAULT_GEMINI_STT_MODEL, private fetchImpl: typeof fetch = fetch,
    private timeoutMs = 15_000) {}

  transcribe(pcm: Int16Array, sampleRate: number, vocab: string): Promise<SttResult> {
    return this.send(pcm16ToWav(pcm, sampleRate), "audio/wav", vocab);
  }

  transcribeFile(file: AudioFile, vocab: string): Promise<SttResult> {
    return this.send(file.data, geminiAudioMime(file.mime), vocab);
  }

  private async send(bytes: Buffer, mime: string, vocab: string): Promise<SttResult> {
    const res = await this.fetchImpl(`${API_BASE}/models/${encodeURIComponent(this.model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: promptFor(vocab) }, { inline_data: { mime_type: mime, data: bytes.toString("base64") } }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 400 },
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`STT ${this.name} HTTP ${res.status}`);
    const json: any = await res.json();
    const parts: any[] = json?.candidates?.[0]?.content?.parts ?? [];
    let text = parts.map((p) => (typeof p.text === "string" ? p.text : "")).join("").trim();
    text = text.replace(/^["«“]+|["»”]+$/g, "").trim();
    if (!text || text.toUpperCase().includes(NO_SPEECH)) return { text: "", confidence: null };
    return { text, confidence: null };
  }
}

/** Tries each recogniser in turn: the next one is used only when the previous one fails (silence is a valid answer). */
export class FallbackStt implements SttProvider {
  readonly name: string;
  constructor(private chain: SttProvider[]) {
    this.name = chain.map((p) => p.name).join(" -> ");
  }

  private async first(run: (p: SttProvider) => Promise<SttResult> | undefined): Promise<SttResult> {
    let last: unknown = new Error("no speech recogniser");
    for (const p of this.chain) {
      try {
        const attempt = run(p);
        if (!attempt) continue;
        return await attempt;
      } catch (e) {
        last = e;
        console.error(`stt ${p.name} failed:`, (e as Error).message);
      }
    }
    throw last;
  }

  transcribe(pcm: Int16Array, sampleRate: number, vocab: string): Promise<SttResult> {
    return this.first((p) => p.transcribe(pcm, sampleRate, vocab));
  }

  transcribeFile(file: AudioFile, vocab: string): Promise<SttResult> {
    return this.first((p) => p.transcribeFile?.(file, vocab));
  }
}
