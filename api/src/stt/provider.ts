import { parseAmount } from "../domain/amounts.js";

export interface SttResult { text: string; confidence: number | null }
export interface SttProvider {
  name: string;
  transcribe(pcm16: Int16Array, sampleRate: number, vocabularyPrompt: string): Promise<SttResult>;
}

export function pcm16ToWav(pcm: Int16Array, sampleRate: number): Buffer {
  const data = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sampleRate, 24); h.writeUInt32LE(sampleRate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/** Tout serveur compatible OpenAI /audio/transcriptions (OpenAI, faster-whisper-server, speaches...). */
export class OpenAICompatibleStt implements SttProvider {
  constructor(public name: string, private baseUrl: string, private apiKey: string, private model: string, private language?: string) {}
  async transcribe(pcm: Int16Array, sampleRate: number, vocab: string): Promise<SttResult> {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(pcm16ToWav(pcm, sampleRate))], { type: "audio/wav" }), "audio.wav");
    form.set("model", this.model);
    form.set("response_format", "verbose_json");
    if (vocab) form.set("prompt", vocab);
    if (this.language) form.set("language", this.language);
    const res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/audio/transcriptions`, {
      method: "POST", headers: this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}, body: form,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`STT ${this.name} HTTP ${res.status}`);
    const j: any = await res.json();
    const segs: any[] = Array.isArray(j.segments) ? j.segments : [];
    const lp = segs.map((s) => s.avg_logprob).filter((x) => typeof x === "number");
    const confidence = lp.length ? Math.exp(lp.reduce((a, b) => a + b, 0) / lp.length) : null;
    return { text: String(j.text ?? "").trim(), confidence };
  }
}

export interface Transcription { text: string; confidence: number | null; amountDisagreement: boolean }

/** Lance tous les STT en parallèle. Si deux STT entendent des montants différents => désaccord. */
export async function transcribeWithConsensus(
  providers: SttProvider[], pcm: Int16Array, sampleRate: number, vocab: string,
): Promise<Transcription | null> {
  const settled = await Promise.allSettled(providers.map((p) => p.transcribe(pcm, sampleRate, vocab)));
  const oks = settled.flatMap((s) => (s.status === "fulfilled" && s.value.text ? [s.value] : []));
  if (oks.length === 0) return null;
  const primary = oks[0]!;
  let disagreement = false;
  if (oks.length > 1) {
    const sig = oks.map((r) => {
      const a = parseAmount(r.text);
      return a.status === "ok" ? `ok:${a.millimes}` : a.status;
    });
    disagreement = sig.some((s) => s !== sig[0]) && sig.some((s) => s.startsWith("ok:"));
  }
  return { text: primary.text, confidence: primary.confidence, amountDisagreement: disagreement };
}
