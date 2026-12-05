export interface TtsProvider { synthesize(text: string): Promise<{ mime: string; data: Buffer }> }

export class ElevenLabsTts implements TtsProvider {
  constructor(private apiKey: string, private voiceId: string) {}
  async synthesize(text: string) {
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(this.voiceId)}?output_format=mp3_44100_128`,
      { method: "POST", headers: { "xi-api-key": this.apiKey, "content-type": "application/json" },
        body: JSON.stringify({ text, model_id: "eleven_multilingual_v2" }), signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
    return { mime: "audio/mpeg", data: Buffer.from(await res.arrayBuffer()) };
  }
}
