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
