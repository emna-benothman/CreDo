import { describe, it, expect } from "vitest";
import { geminiLlm, toGeminiContents, toGeminiTools } from "../src/ai/gemini.js";
import { Orchestrator } from "../src/ai/orchestrator.js";
import { MemoryRepo } from "../src/domain/memoryRepo.js";
import { toolDefsFor } from "../src/ai/tools.js";

type Call = { url: string; init: any; body: any };

/** Faux fetch : renvoie les réponses Gemini scriptées et mémorise les requêtes. */
function fakeFetch(responses: ((body: any) => Response)[], calls: Call[]): typeof fetch {
  return (async (url: any, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), init, body });
    const next = responses.shift();
    if (!next) throw new Error("plus de réponse scriptée");
    return next(body);
  }) as typeof fetch;
}
const json = (obj: unknown, status = 200) => () => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
const sse = (chunks: unknown[]) => () => new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\r\n\r\n`).join(""), { status: 200 });

describe("Gemini : traduction des formats", () => {
  it("passe les schémas d'outils en JSON Schema complet (types multiples, enum sans type)", () => {
    const [t] = toGeminiTools(toolDefsFor("adult"))!;
    const limit = t!.functionDeclarations.find((d) => d.name === "prepare_child_limit")!;
    expect(JSON.stringify(limit.parametersJsonSchema)).toContain(`["integer","null"]`);
    expect(t!.functionDeclarations.map((d) => d.name)).toContain("prepare_transfer");
  });

  it("traduit tool_use / tool_result en functionCall / functionResponse par nom et garde la signature", () => {
    const sig = { functionCall: { name: "get_balance", args: {} }, thoughtSignature: "SIG123" };
    const contents = toGeminiContents([
      { role: "user", content: "Combien il me reste ?" },
      { role: "assistant", content: [{ type: "tool_use", id: "gm1_0", name: "get_balance", input: {}, _geminiPart: sig }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "gm1_0", content: JSON.stringify({ balance: "12,500 DT" }) }] },
    ]);
    expect(contents.map((c) => c.role)).toEqual(["user", "model", "user"]);
    expect(contents[1]!.parts[0]).toEqual(sig); // signature renvoyée telle quelle
    expect(contents[2]!.parts[0]).toEqual({ functionResponse: { name: "get_balance", response: { balance: "12,500 DT" } } });
  });

  it("fusionne deux messages consécutifs du même rôle (exigence Gemini)", () => {
    const c = toGeminiContents([{ role: "user", content: "a" }, { role: "user", content: "b" }]);
    expect(c).toEqual([{ role: "user", parts: [{ text: "a" }, { text: "b" }] }]);
  });
});

describe("Gemini : client HTTP", () => {
  it("envoie la clé en en-tête (jamais dans l'URL) et le prompt système", async () => {
    const calls: Call[] = [];
    const llm = geminiLlm("CLE-TEST", "gemini-test", fakeFetch([json({ candidates: [{ content: { parts: [{ text: "Salut." }] }, finishReason: "STOP" }] })], calls));
    const r = await llm.create({ system: "SYS", tools: [], messages: [{ role: "user", content: "bonjour" }] });
    expect(r).toEqual({ content: [expect.objectContaining({ type: "text", text: "Salut." })], stop_reason: "end_turn" });
    expect(calls[0]!.url).toContain("/models/gemini-test:generateContent");
    expect(calls[0]!.url).not.toContain("CLE-TEST");
    expect(calls[0]!.init.headers["x-goog-api-key"]).toBe("CLE-TEST");
    expect(calls[0]!.body.systemInstruction).toEqual({ parts: [{ text: "SYS" }] });
  });

  it("remonte une erreur HTTP lisible sans la clé", async () => {
    const llm = geminiLlm("CLE-TEST", "m", fakeFetch([json({ error: { message: "API key not valid" } }, 400)], []));
    await expect(llm.create({ system: "", tools: [], messages: [{ role: "user", content: "x" }] })).rejects.toThrow("Gemini 400 : API key not valid");
  });

  it("streaming SSE : deltas de texte, raisonnement ignoré, appel de fonction => tool_use", async () => {
    const llm = geminiLlm("k", "m", fakeFetch([sse([
      { candidates: [{ content: { parts: [{ text: "je réfléchis", thought: true }] } }] },
      { candidates: [{ content: { parts: [{ text: "Je regarde " }] } }] },
      { candidates: [{ content: { parts: [{ text: "ton solde." }] } }] },
      { candidates: [{ content: { parts: [{ functionCall: { name: "get_balance", args: {} }, thoughtSignature: "S" }] }, finishReason: "STOP" }] },
    ])], []));
    const deltas: string[] = [];
    const r = await llm.createStream!({ system: "", tools: [], messages: [{ role: "user", content: "x" }] }, (d) => deltas.push(d));
    expect(deltas.join("")).toBe("Je regarde ton solde.");
    expect(r.stop_reason).toBe("tool_use");
    expect(r.content.map((b) => b.type)).toEqual(["text", "tool_use"]);
  });
});

describe("Gemini : de bout en bout avec l'orchestrateur", () => {
  it("appelle l'outil, renvoie le résultat par nom et répond — sans jamais exécuter de virement", async () => {
    const calls: Call[] = [];
    const repo = new MemoryRepo();
    repo.devCredit("u1", 100_000);
    const llm = geminiLlm("k", "m", fakeFetch([
      json({ candidates: [{ content: { parts: [{ functionCall: { name: "get_balance", args: {} }, thoughtSignature: "SIG" }] }, finishReason: "STOP" }] }),
      (body) => {
        const last = body.contents[body.contents.length - 1];
        expect(last.parts[0].functionResponse.name).toBe("get_balance");
        expect(body.contents[body.contents.length - 2].parts[0].thoughtSignature).toBe("SIG");
        return json({ candidates: [{ content: { parts: [{ text: "Il te reste 100 dinars." }] }, finishReason: "STOP" }] })();
      },
    ], calls));
    const r = await new Orchestrator(llm, repo, { maxVoiceTransferMillimes: 500_000 }).handle("u1", "Combien il me reste ?");
    expect(r.text).toBe("Il te reste 100 dinars.");
    expect(calls).toHaveLength(2);
    expect(await repo.getBalance("u1")).toBe(100_000);
  });
});

describe("Choix du fournisseur LLM", () => {
  it("Gemini par défaut dès que sa clé est présente, même si une clé Anthropic existe", async () => {
    const { resolveLlm } = await import("../src/ai/provider.js");
    expect(resolveLlm({ GEMINI_API_KEY: "g", ANTHROPIC_API_KEY: "a" })).toMatchObject({ provider: "gemini", model: "gemini-3.5-flash-lite" });
    expect(resolveLlm({ ANTHROPIC_API_KEY: "a" })).toMatchObject({ provider: "anthropic" });
    expect(resolveLlm({ GEMINI_API_KEY: "g", ANTHROPIC_API_KEY: "a", LLM_PROVIDER: "anthropic" })).toMatchObject({ provider: "anthropic" });
    expect(resolveLlm({ GEMINI_API_KEY: "g", GEMINI_MODEL: "gemini-x" })).toMatchObject({ model: "gemini-x" });
    expect(resolveLlm({})).toBeNull();
    expect(() => resolveLlm({ LLM_PROVIDER: "gemini" })).toThrow("GEMINI_API_KEY est vide");
    expect(() => resolveLlm({ LLM_PROVIDER: "openai", GEMINI_API_KEY: "g" })).toThrow("LLM_PROVIDER inconnu");
  });
});

describe("Annulation à la voix", () => {
  it("cancel_pending annule côté serveur ET demande à l'écran de retirer la carte", async () => {
    const { executeTool } = await import("../src/ai/tools.js");
    const repo = new MemoryRepo();
    repo.devCredit("u_demo", 100_000);
    repo.devAddContact("u_demo", { id: "u_sarra", displayName: "Sarra" });
    const base = { userId: "u_demo", repo, maxVoiceTransferMillimes: 500_000, now: () => 1_000_000 };
    const prep = { ...base, transcript: "ab3ath 20 dinar l Sarra", userTranscripts: ["ab3ath 20 dinar l Sarra"], uiActions: [] as any[] };
    await executeTool(prep, "prepare_transfer", { recipient_query: "Sarra", amount_millimes: 20_000 });
    expect(prep.uiActions[0]?.type).toBe("confirmation");

    const cancel = { ...base, transcript: "3ayyet", userTranscripts: ["3ayyet"], uiActions: [] as any[] };
    expect(await executeTool(cancel, "cancel_pending", {})).toEqual({ cancelled: 1 });
    expect(cancel.uiActions).toEqual([{ type: "cancelled", count: 1 }]);

    const again = { ...base, transcript: "3ayyet", userTranscripts: ["3ayyet"], uiActions: [] as any[] };
    expect(await executeTool(again, "cancel_pending", {})).toEqual({ cancelled: 0 });
    expect(again.uiActions).toEqual([]); // rien à retirer
  });
});

describe("Voix Gemini (TTS)", () => {
  it("envoie le texte avec la consigne derja, la clé en en-tête, et convertit le PCM L16 en WAV", async () => {
    const { GeminiTts } = await import("../src/tts/provider.js");
    const calls: Call[] = [];
    const pcm = Buffer.alloc(4800 * 2); // 0,2 s à 24 kHz
    const tts = new GeminiTts("CLE", "tts-model", "Puck", "STYLE", fakeFetch([
      json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: pcm.toString("base64") } }] } }] }),
      json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/wav", data: Buffer.from("RIFFxxxx").toString("base64") } }] } }] }),
      json({ error: { message: "quota" } }, 429),
    ], calls));
    const a = await tts.synthesize("باهي");
    expect(a.mime).toBe("audio/wav");
    expect(a.data.subarray(0, 4).toString()).toBe("RIFF");
    expect(a.data.readUInt32LE(24)).toBe(24000);
    expect(a.data.length).toBe(44 + pcm.length);
    expect(calls[0]!.url).toContain("/models/tts-model:generateContent");
    expect(calls[0]!.url).not.toContain("CLE");
    expect(calls[0]!.init.headers["x-goog-api-key"]).toBe("CLE");
    expect(calls[0]!.body.contents[0].parts[0].text).toBe("STYLE\nباهي");
    expect(calls[0]!.body.generationConfig.responseModalities).toEqual(["AUDIO"]);
    expect((await tts.synthesize("x")).data.toString()).toBe("RIFFxxxx"); // WAV transmis tel quel
    await expect(tts.synthesize("x")).rejects.toThrow("HTTP 429 (quota)");
  });

  it("sans consigne de style, seul le texte est envoyé : la consigne serait lue à voix haute", async () => {
    const { GeminiTts } = await import("../src/tts/provider.js");
    const calls: Call[] = [];
    const wav = json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/wav", data: Buffer.from("RIFFxxxx").toString("base64") } }] } }] });
    await new GeminiTts("k", "m", "Puck", undefined, fakeFetch([wav], calls)).synthesize("عندك مية دينار");
    expect(calls[0]!.body.contents[0].parts[0].text).toBe("عندك مية دينار");
  });

  it("quota épuisé (429) : passe au modèle suivant et met le modèle de côté le temps demandé", async () => {
    const { GeminiTts } = await import("../src/tts/provider.js");
    let clock = 0;
    const calls: Call[] = [];
    const wav = (tag: string) => json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/wav", data: Buffer.from(tag).toString("base64") } }] } }] });
    const quota = json({ error: { code: 429, details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "60s" }] } }, 429);
    const tts = new GeminiTts("k", "m1, m2", "Puck", "S", fakeFetch([quota, wav("A"), wav("B"), wav("C")], calls), () => clock);
    expect((await tts.synthesize("x")).data.toString()).toBe("A"); // m1 en 429 -> m2
    expect(calls.map((c) => c.url.split("/models/")[1])).toEqual(["m1:generateContent", "m2:generateContent"]);
    expect(tts.available()).toEqual(["m2"]);
    expect((await tts.synthesize("x")).data.toString()).toBe("B"); // m1 n'est plus réessayé
    expect(calls).toHaveLength(3);
    clock = 61_000; // délai écoulé : m1 revient
    expect(tts.available()).toEqual(["m1", "m2"]);
    expect((await tts.synthesize("x")).data.toString()).toBe("C");
    expect(calls[3]!.url).toContain("/models/m1:");
  });
});

describe("Voix locale et chaîne de secours", () => {
  it("POST /audio/speech au format OpenAI, puis secours sur la voix suivante si la locale échoue", async () => {
    const { OpenAICompatibleTts, FallbackTts } = await import("../src/tts/provider.js");
    const calls: Call[] = [];
    const wavResp = () => new Response(Buffer.from("RIFFlocal"), { status: 200, headers: { "content-type": "audio/wav" } });
    const local = new OpenAICompatibleTts("http://127.0.0.1:8000/v1/", "facebook/mms-tts-ara", "default", "", fakeFetch([wavResp, json({}, 503)], calls));
    const a = await local.synthesize("باهي");
    expect(a).toEqual({ mime: "audio/wav", data: Buffer.from("RIFFlocal") });
    expect(calls[0]!.url).toBe("http://127.0.0.1:8000/v1/audio/speech");
    expect(calls[0]!.body).toMatchObject({ input: "باهي", model: "facebook/mms-tts-ara", response_format: "wav" });

    const backup = { synthesize: async () => ({ mime: "audio/wav", data: Buffer.from("RIFFbackup") }) };
    const chain = new FallbackTts([local, backup]);
    expect((await chain.synthesize("x")).data.toString()).toBe("RIFFbackup"); // locale en 503 -> secours
    await expect(new FallbackTts([{ synthesize: async () => { throw new Error("A"); } }]).synthesize("x")).rejects.toThrow("A");
  });

  it("voix tunisienne Azure (ar-TN) : SSML échappé, en relais quand Gemini n'a plus de quota", async () => {
    const { AzureTts, FallbackTts, GeminiTts } = await import("../src/tts/provider.js");
    const seen: { url: string; init: any }[] = [];
    let status = 200;
    const azFetch = (async (url: any, init: any) => {
      seen.push({ url: String(url), init });
      return new Response(Buffer.from("ID3azure"), { status, headers: { "content-type": "audio/mpeg" } });
    }) as typeof fetch;
    const azure = new AzureTts("k", "westeurope", "ar-TN-HediNeural", azFetch);
    const out = await azure.synthesize("عندك 5 < 7 & \"باهي\"");
    expect(out).toEqual({ mime: "audio/mpeg", data: Buffer.from("ID3azure") });
    expect(seen[0]!.url).toBe("https://westeurope.tts.speech.microsoft.com/cognitiveservices/v1");
    expect(seen[0]!.init.headers["Ocp-Apim-Subscription-Key"]).toBe("k");
    expect(seen[0]!.init.body).toBe('<speak version="1.0" xml:lang="ar-TN"><voice name="ar-TN-HediNeural">عندك 5 &lt; 7 &amp; &quot;باهي&quot;</voice></speak>');

    // Gemini en 429 sur tous ses modèles -> la voix tunisienne Azure prend le relais, et Gemini n'est plus réessayé.
    const gCalls: Call[] = [];
    const quota = json({ error: { code: 429, details: [{ retryDelay: "60s" }] } }, 429);
    const gemini = new GeminiTts("g", ["m1", "m2"], "Puck", undefined, fakeFetch([quota, quota], gCalls));
    const chain = new FallbackTts([gemini, azure]);
    expect((await chain.synthesize("أهلا")).data.toString()).toBe("ID3azure");
    expect((await chain.synthesize("أهلا")).data.toString()).toBe("ID3azure");
    expect(gCalls).toHaveLength(2); // un appel par modèle, puis plus rien tant que le quota est bloqué

    status = 401;
    await expect(azure.synthesize("x")).rejects.toThrow("TTS Azure HTTP 401");
  });
});

describe("Historique périmé après une opération", () => {
  it("signale au modèle que les soldes cités plus haut sont périmés quand l'epoch a changé", async () => {
    const seen: any[] = [];
    const llm = { create: async (p: any) => { seen.push({ messages: structuredClone(p.messages) }); return { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" }; } };
    const repo = new MemoryRepo();
    const o = new Orchestrator(llm as any, repo, { maxVoiceTransferMillimes: 500_000 });
    const old = [{ role: "user" as const, content: "solde ?", opEpoch: 0 }, { role: "assistant" as const, content: "792 dinars", opEpoch: 0 }];
    await o.handle("u1", "et maintenant ?", old);
    expect(seen[0].messages.at(-1).content).toBe("et maintenant ?"); // même epoch : rien à signaler
    (repo as any).bumpOpEpoch("u1");
    await o.handle("u1", "et maintenant ?", old);
    expect(seen[1].messages.at(-1).content).toContain("PÉRIMÉ");
    expect(seen[1].messages.at(-1).content.startsWith("et maintenant ?")).toBe(true);
  });
});

describe("Montants en lettres (derja) pour la voix", () => {
  it("convertit exactement, sans arrondi", async () => {
    const { millimesToDerja, numberToDerja, withSpokenAmounts } = await import("../src/domain/amounts.js");
    expect(millimesToDerja(772_500)).toBe("سبعمية و اثنين و سبعين دينار و خمسمية مليم");
    expect(millimesToDerja(792_500)).toBe("سبعمية و اثنين و تسعين دينار و خمسمية مليم");
    expect(millimesToDerja(20_000)).toBe("عشرين دينار");
    expect(millimesToDerja(1_000)).toBe("دينار واحد");
    expect(millimesToDerja(2_000)).toBe("زوز دينارات");
    expect(millimesToDerja(87_450)).toBe("سبعة و ثمانين دينار و أربعمية و خمسين مليم");
    expect(millimesToDerja(15_000)).toBe("خمسطاش دينار");
    expect(millimesToDerja(500)).toBe("خمسمية مليم");
    expect(millimesToDerja(0)).toBe("صفر دينار");
    expect(numberToDerja(1_250_000)).toBe("مليون و ميتين و خمسين ألف");
    expect(numberToDerja(3_000)).toBe("ثلاثة آلاف");
    expect(numberToDerja(2_015)).toBe("ألفين و خمسطاش");
    const out = withSpokenAmounts({ balance_millimes: 772_500, by_category_millimes: { food: 4_000 }, status: "ok" });
    expect(out).toEqual({ balance_millimes: 772_500, balance_a_dire: "سبعمية و اثنين و سبعين دينار و خمسمية مليم",
      balance_affiche: "772,500 DT", by_category_millimes: { food: 4_000 }, by_category_a_dire: { food: "أربعة دينار" }, status: "ok" });
  });
});

describe("Réponse double : voix (lettres arabes) / écran (arabizi)", () => {
  it("splitReply sépare, et tolère l'absence de séparateur", async () => {
    const { splitReply } = await import("../src/ai/orchestrator.js");
    expect(splitReply("باهي يا خويا.\n§§\nBehi ya khouya.")).toEqual({ spoken: "باهي يا خويا.", display: "Behi ya khouya." });
    expect(splitReply("باهي.")).toEqual({ spoken: "باهي.", display: "باهي." });
  });

  it("en streaming, seule la partie voix est prononcée, même si le séparateur arrive coupé en deux", async () => {
    const chunks = ["عندك عشرين دينار. ", "تبارك الله", "\n§", "§\n3andek 20,000 DT. ", "Tbarkallah !"];
    const llm = {
      async create() { throw new Error("non"); },
      async createStream(_p: any, onDelta: (d: string) => void) {
        for (const c of chunks) onDelta(c);
        return { content: [{ type: "text", text: chunks.join("") }], stop_reason: "end_turn" };
      },
    };
    const spoken: string[] = [];
    const r = await new Orchestrator(llm as any, new MemoryRepo(), { maxVoiceTransferMillimes: 500_000 })
      .handle("u1", "qaddech 3andi", [], (s) => spoken.push(s));
    expect(spoken).toEqual(["عندك عشرين دينار.", "تبارك الله"]);
    expect(r.text).toBe("عندك عشرين دينار. تبارك الله");
    expect(r.display).toBe("3andek 20,000 DT. Tbarkallah !");
  });
});
