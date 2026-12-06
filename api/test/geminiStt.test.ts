import { describe, it, expect } from "vitest";
import { GeminiStt, FallbackStt, geminiAudioMime } from "../src/stt/gemini.js";
import type { SttProvider } from "../src/stt/provider.js";

const reply = (text: string, status = 200) =>
  (async () => new Response(JSON.stringify(status === 200 ? { candidates: [{ content: { parts: [{ text }] } }] } : { error: {} }), { status })) as unknown as typeof fetch;

describe("GeminiStt", () => {
  it("sends the phone recording as audio/mp4 and returns the dialect transcript", async () => {
    let body: any; let url = "";
    const f = (async (u: string, init: any) => { url = u; body = JSON.parse(init.body); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: " نحب نبعث 5 دينار لأدم " }] } }] })); }) as unknown as typeof fetch;
    const r = await new GeminiStt("k", "m", f).transcribeFile({ data: Buffer.from("abc"), mime: "audio/m4a" }, "Adam, Sarra");
    expect(r).toEqual({ text: "نحب نبعث 5 دينار لأدم", confidence: null });
    expect(url).toContain("/models/m:generateContent");
    expect(body.contents[0].parts[1].inline_data).toEqual({ mime_type: "audio/mp4", data: Buffer.from("abc").toString("base64") });
    expect(body.contents[0].parts[0].text).toContain("Adam, Sarra");
  });

  it("treats NO_SPEECH as silence, not as a sentence", async () => {
    const r = await new GeminiStt("k", "m", reply("NO_SPEECH")).transcribeFile({ data: Buffer.from("x"), mime: "audio/mp4" }, "");
    expect(r.text).toBe("");
  });

  it("throws on an HTTP error so that the next recogniser can take over", async () => {
    await expect(new GeminiStt("k", "m", reply("", 429)).transcribeFile({ data: Buffer.from("x"), mime: "audio/mp4" }, "")).rejects.toThrow("429");
  });

  it("maps recording types", () => {
    expect(geminiAudioMime("audio/x-m4a")).toBe("audio/mp4");
    expect(geminiAudioMime("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(geminiAudioMime("audio/wav")).toBe("audio/wav");
  });
});

describe("FallbackStt", () => {
  const stub = (name: string, run: () => Promise<{ text: string; confidence: number | null }>): SttProvider =>
    ({ name, transcribe: run, transcribeFile: run });
  const file = { data: Buffer.from("x"), mime: "audio/mp4" };

  it("uses the next recogniser only when the first one fails", async () => {
    const chain = new FallbackStt([stub("a", async () => { throw new Error("down"); }), stub("b", async () => ({ text: "ok", confidence: 0.9 }))]);
    expect((await chain.transcribeFile(file, "")).text).toBe("ok");
  });

  it("does not ask the second one when the first heard silence", async () => {
    let asked = false;
    const chain = new FallbackStt([stub("a", async () => ({ text: "", confidence: null })), stub("b", async () => { asked = true; return { text: "x", confidence: null }; })]);
    expect((await chain.transcribeFile(file, "")).text).toBe("");
    expect(asked).toBe(false);
  });

  it("fails when every recogniser fails", async () => {
    const chain = new FallbackStt([stub("a", async () => { throw new Error("one"); }), stub("b", async () => { throw new Error("two"); })]);
    await expect(chain.transcribeFile(file, "")).rejects.toThrow("two");
  });
});
