import { parseAmount } from "../domain/amounts.js";

export interface SttResult { text: string; confidence: number | null }
/** Un enregistrement déjà encodé (m4a, webm, wav...) : le serveur STT le décode lui-même. */
export interface AudioFile { data: Buffer; mime: string }
export interface SttProvider {
  name: string;
  transcribe(pcm16: Int16Array, sampleRate: number, vocabularyPrompt: string): Promise<SttResult>;
  transcribeFile?(file: AudioFile, vocabularyPrompt: string): Promise<SttResult>;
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
  transcribe(pcm: Int16Array, sampleRate: number, vocab: string): Promise<SttResult> {
    return this.send(pcm16ToWav(pcm, sampleRate), "audio/wav", "audio.wav", vocab);
  }
  transcribeFile(file: AudioFile, vocab: string): Promise<SttResult> {
    const ext = /(mp4|m4a|aac)/.test(file.mime) ? "m4a" : file.mime.includes("webm") ? "webm" : file.mime.includes("wav") ? "wav" : "bin";
    return this.send(file.data, file.mime, `audio.${ext}`, vocab);
  }
  private async send(bytes: Buffer, mime: string, filename: string, vocab: string): Promise<SttResult> {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(bytes)], { type: mime }), filename);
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

// "CreDo" is not in this list on purpose: as a hint it makes the recogniser write the wake word when it was not said.
const BASE_VOCAB = ["STEG", "SONEDE", "dinar", "dinars", "millimes", "flousi", "solde", "transfert", "ab3ath", "3ayyet"];
const normTok = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function buildVocabularyPrompt(contactNames: string[] = []): string {
  const cleaned = contactNames
    .map((n) => n.replace(/[\u0000-\u001F\u007F]+/g, " ").trim().slice(0, 40))
    .filter(Boolean);
  return [...new Set([...BASE_VOCAB, ...cleaned])].join(", ");
}

function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d = Math.min(d, dp[i - 2]![j - 2]! + cost);
      }
      dp[i]![j] = d;
    }
  }
  return dp[m]![n]!;
}

/**
 * Correction contextuelle prudente des noms de contacts (P3).
 * Ne touche jamais aux chiffres ni aux tokens déjà ambigus/multiples.
 */
export function correctTranscriptContacts(text: string, contactNames: string[]): string {
  if (!contactNames.length) return text;
  const vocab = new Map<string, string>();
  for (const full of contactNames) {
    for (const part of full.split(/\s+/)) {
      const clean = part.trim();
      const k = normTok(clean);
      if (k.length >= 4 && !/\d/.test(k)) vocab.set(k, clean);
    }
  }
  if (vocab.size === 0) return text;

  const reserved = new Set(["dinar", "dinars", "millime", "millimes", "envoie", "ab3ath", "solde", "flous", "flousi", "steg", "sonede"]);
  return text.replace(/[A-Za-zÀ-ÖØ-öø-ÿ0-9]+/g, (tok) => {
    const k = normTok(tok);
    if (k.length < 4 || /\d/.test(k) || reserved.has(k) || vocab.has(k)) return tok;
    const maxDist = k.length >= 6 ? 2 : 1;
    let bestDist = maxDist + 1;
    let bestMatches: string[] = [];
    for (const [vk, display] of vocab.entries()) {
      const d = levenshtein(k, vk);
      if (d < bestDist) { bestDist = d; bestMatches = [display]; }
      else if (d === bestDist) bestMatches.push(display);
    }
    return bestDist <= maxDist && bestMatches.length === 1 ? bestMatches[0]! : tok;
  });
}

/** Lance tous les STT en parallèle (2 ou 3 modèles). Règle de désaccord stricte sur les montants. */
export async function transcribeWithConsensus(
  providers: SttProvider[], input: Int16Array | AudioFile, sampleRate: number, vocab: string, contactNames: string[] = [],
): Promise<Transcription | null> {
  const run = (p: SttProvider): Promise<SttResult> => {
    if (input instanceof Int16Array) return p.transcribe(input, sampleRate, vocab);
    if (!p.transcribeFile) return Promise.reject(new Error(`STT ${p.name} : fichiers non pris en charge`));
    return p.transcribeFile(input, vocab);
  };
  const settled = await Promise.allSettled(providers.map(run));
  const oks = settled.flatMap((s) => (s.status === "fulfilled" && s.value.text ? [s.value] : []));
  if (oks.length === 0) return null;

  let chosen = oks[0]!;
  let disagreement = false;
  if (oks.length > 1) {
    const sig = oks.map((r) => {
      const a = parseAmount(r.text);
      return a.status === "ok" ? `ok:${a.millimes}` : a.status;
    });
    const okSigs = sig.filter((s) => s.startsWith("ok:"));
    const distinctOk = new Set(okSigs);
    if (distinctOk.size > 1) {
      disagreement = true;
    } else if (oks.length === 2) {
      disagreement = sig[0] !== sig[1] && okSigs.length > 0;
    } else if (okSigs.length > 0) {
      // 3+ modèles : une majorité stricte (>= ceil(n/2)) sur le même montant est requise
      const majority = Math.ceil(oks.length / 2);
      const topSig = okSigs[0]!;
      if (okSigs.length < majority) disagreement = true;
      else {
        const idx = sig.indexOf(topSig);
        if (idx >= 0) chosen = oks[idx]!;
      }
    }
  }
  const corrected = correctTranscriptContacts(chosen.text, contactNames);
  return { text: corrected, confidence: chosen.confidence, amountDisagreement: disagreement };
}
