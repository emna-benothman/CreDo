import { describe, it, expect } from "vitest";
import { MemoryRepo } from "../src/domain/memoryRepo.js";
import { DevPinDeviceAuth } from "../src/auth/token.js";
import { buildApp } from "../src/server.js";
import type { TtsProvider } from "../src/tts/provider.js";
import { millimesToDerja } from "../src/domain/amounts.js";

const SECRET = "s".repeat(40);

async function app(tts: TtsProvider | null, secret = SECRET) {
  return buildApp({ repo: new MemoryRepo(), sessionSecret: "x".repeat(40), deviceAuth: new DevPinDeviceAuth("1234"),
    internalSpeech: { secret, tts } });
}
const post = (a: Awaited<ReturnType<typeof app>>, payload: unknown, headers: Record<string, string> = { "x-voice-secret": SECRET }) =>
  a.inject({ method: "POST", url: "/internal/speak", headers, payload: payload as object });

describe("POST /internal/speak : la voix à la demande du backend", () => {
  it("lit exactement le texte reçu et renvoie l'audio", async () => {
    const seen: string[] = [];
    const a = await app({ async synthesize(t) { seen.push(t); return { mime: "audio/wav", data: Buffer.from("RIFFdata") }; } });
    const r = await post(a, { text: "أسلامة! الستاغ مازالت تستنى فيك" });
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toContain("audio/wav");
    expect(r.rawPayload.toString()).toBe("RIFFdata");
    expect(seen).toEqual(["أسلامة! الستاغ مازالت تستنى فيك"]);
  });

  it("refuse sans le secret partagé, ou avec un autre (le téléphone n'y a pas accès)", async () => {
    let calls = 0;
    const a = await app({ async synthesize() { calls++; return { mime: "audio/wav", data: Buffer.from("x") }; } });
    expect((await post(a, { text: "salut" }, {})).statusCode).toBe(403);
    expect((await post(a, { text: "salut" }, { "x-voice-secret": "t".repeat(40) })).statusCode).toBe(403);
    expect((await post(a, { text: "salut" }, { "x-voice-secret": SECRET.slice(0, 10) })).statusCode).toBe(403);
    expect((await post(a, { text: "salut" }, { authorization: `Bearer ${SECRET}` })).statusCode).toBe(403);
    expect(calls).toBe(0);
  });

  it("refuse un secret trop court côté service, même s'il est répété par l'appelant", async () => {
    const a = await app({ async synthesize() { return { mime: "audio/wav", data: Buffer.from("x") }; } }, "short");
    expect((await post(a, { text: "salut" }, { "x-voice-secret": "short" })).statusCode).toBe(403);
  });

  it("rejette un texte vide ou trop long", async () => {
    const a = await app({ async synthesize() { return { mime: "audio/wav", data: Buffer.from("x") }; } });
    expect((await post(a, { text: "   " })).statusCode).toBe(400);
    expect((await post(a, { text: "a".repeat(901) })).statusCode).toBe(400);
    expect((await post(a, {})).statusCode).toBe(400);
  });

  it("répond 502 si toutes les voix échouent, 503 s'il n'y en a aucune", async () => {
    const failing = await app({ async synthesize() { throw new Error("quota"); } });
    expect((await post(failing, { text: "salut" })).statusCode).toBe(502);
    const none = await app(null);
    expect((await post(none, { text: "salut" })).statusCode).toBe(503);
  });

  it("n'existe pas sans configuration (mode autonome)", async () => {
    const a = await buildApp({ repo: new MemoryRepo(), sessionSecret: "x".repeat(40), deviceAuth: new DevPinDeviceAuth("1234") });
    expect((await post(a, { text: "salut" })).statusCode).toBe(404);
  });
});

describe("les montants en lettres du backend sont ceux du service vocal", () => {
  it("millimesToDerja (ici) = amount_words (Python) : valeurs de référence", () => {
    // Les mêmes valeurs sont vérifiées côté Python (server/tests/test_greeting.py).
    expect(millimesToDerja(47_800)).toBe("سبعة و أربعين دينار و ثمنمية مليم");
    expect(millimesToDerja(82_450)).toBe("اثنين و ثمانين دينار و أربعمية و خمسين مليم");
    expect(millimesToDerja(23_600)).toBe("ثلاثة و عشرين دينار و ستمية مليم");
    expect(millimesToDerja(61_200)).toBe("واحد و ستين دينار و ميتين مليم");
    expect(millimesToDerja(1_000)).toBe("دينار واحد");
    expect(millimesToDerja(2_050)).toBe("زوز دينارات و خمسين مليم");
    expect(millimesToDerja(113_005)).toBe("مية و ثلطاش دينار و خمسة مليم");
  });
});
