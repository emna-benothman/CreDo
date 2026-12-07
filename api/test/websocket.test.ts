import { describe, it, expect, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { buildApp } from "../src/server.js";
import { MemoryRepo } from "../src/domain/memoryRepo.js";
import { DevPinDeviceAuth, signToken } from "../src/auth/token.js";
import { Orchestrator, type LlmClient } from "../src/ai/orchestrator.js";
import type { SttProvider } from "../src/stt/provider.js";
import { attachVoiceSession, normalizeRawData } from "../src/voice/session.js";

const SECRET = "s".repeat(32);
const U = "u_ws_user";

function okLlm(reply = "Voici votre solde.", delayMs = 0): LlmClient {
  return {
    async create() {
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
      return { stop_reason: "end_turn", content: [{ type: "text", text: reply }] };
    },
  };
}

function fakeStt(text = "combien il me reste", delayMs = 0): SttProvider {
  return {
    name: "fake-stt",
    async transcribe() {
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
      return { text, confidence: 0.95 };
    },
  };
}

async function startWsServer(opts: {
  llm?: LlmClient;
  stt?: SttProvider[];
  maxAudioBytes?: number;
  maxUtterancesPerMin?: number;
  authTimeoutMs?: number;
} = {}) {
  const repo = new MemoryRepo();
  repo.devCredit(U, 100_000);
  const app = await buildApp({
    repo,
    sessionSecret: SECRET,
    deviceAuth: new DevPinDeviceAuth("1234"),
    voice: {
      speaker: null,
      stt: opts.stt ?? [fakeStt()],
      tts: null,
      orchestrator: new Orchestrator(opts.llm ?? okLlm(), repo, { maxVoiceTransferMillimes: 500_000 }),
      sttMinConfidence: 0.5,
      maxAudioBytes: opts.maxAudioBytes ?? 32_000 * 5,
      maxUtterancesPerMin: opts.maxUtterancesPerMin ?? 20,
      ...(opts.authTimeoutMs !== undefined ? { authTimeoutMs: opts.authTimeoutMs } : {}),
    } as any,
  });
  const address = await app.listen({ port: 0, host: "127.0.0.1" });
  const wsUrl = address.replace(/^http/, "ws") + "/voice";
  return { app, wsUrl };
}

function openWs(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.addEventListener("open", () => resolve(ws));
    ws.addEventListener("error", (e) => reject(e));
  });
}

function nextJson(ws: WebSocket, predicate?: (m: any) => boolean, timeoutMs = 3000): Promise<any> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      ws.removeEventListener("message", onMsg);
      reject(new Error("timeout waiting for ws message"));
    }, timeoutMs);
    const onMsg = (ev: MessageEvent) => {
      const m = JSON.parse(String(ev.data));
      if (!predicate || predicate(m)) {
        clearTimeout(t);
        ws.removeEventListener("message", onMsg);
        resolve(m);
      }
    };
    ws.addEventListener("message", onMsg);
  });
}

function waitClose(ws: WebSocket, timeoutMs = 3000): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    if (ws.readyState === WebSocket.CLOSED) return resolve({ code: 1000, reason: "" });
    const t = setTimeout(() => reject(new Error("timeout waiting for ws close")), timeoutMs);
    ws.addEventListener("close", (ev) => {
      clearTimeout(t);
      resolve({ code: ev.code, reason: ev.reason });
    });
  });
}

describe("WebSocket /voice (F3 & A3)", () => {
  const apps: Array<{ close: () => Promise<void> }> = [];
  afterEach(async () => {
    while (apps.length) await apps.pop()!.close();
  });

  it("authentification réussie -> ready, puis texte traité", async () => {
    const { app, wsUrl } = await startWsServer();
    apps.push(app);
    const ws = await openWs(wsUrl);
    const readyP = nextJson(ws, (m) => m.type === "ready");
    ws.send(JSON.stringify({ type: "auth", token: signToken(U, SECRET) }));
    expect(await readyP).toEqual({ type: "ready" });

    const replyP = nextJson(ws, (m) => m.type === "assistant_text");
    ws.send(JSON.stringify({ type: "text", text: "bonjour" }));
    expect(await replyP).toMatchObject({ type: "assistant_text", text: "Voici votre solde.", turn: 1 });
    ws.close();
  });

  it("authentification échouée (mauvais jeton) -> fermeture 4401", async () => {
    const { app, wsUrl } = await startWsServer();
    apps.push(app);
    const ws = await openWs(wsUrl);
    const closedP = waitClose(ws);
    ws.send(JSON.stringify({ type: "auth", token: "bad.token" }));
    const c = await closedP;
    expect(c.code).toBe(4401);
  });

  it("timeout d'authentification -> fermeture 4401", async () => {
    const { app, wsUrl } = await startWsServer({ authTimeoutMs: 60 });
    apps.push(app);
    const ws = await openWs(wsUrl);
    const c = await waitClose(ws, 1000);
    expect(c.code).toBe(4401);
  });

  it("message audio trop gros -> error audio_too_long", async () => {
    const { app, wsUrl } = await startWsServer({ maxAudioBytes: 1024 });
    apps.push(app);
    const ws = await openWs(wsUrl);
    const readyP = nextJson(ws, (m) => m.type === "ready");
    ws.send(JSON.stringify({ type: "auth", token: signToken(U, SECRET) }));
    await readyP;

    const errP = nextJson(ws, (m) => m.type === "error");
    ws.send(new Uint8Array(2048));
    expect(await errP).toEqual({ type: "error", code: "audio_too_long" });
    ws.close();
  });

  it("texte vide (espaces) ou > 300 caractères -> error avant mise en file", async () => {
    const { app, wsUrl } = await startWsServer();
    apps.push(app);
    const ws = await openWs(wsUrl);
    const readyP = nextJson(ws, (m) => m.type === "ready");
    ws.send(JSON.stringify({ type: "auth", token: signToken(U, SECRET) }));
    await readyP;

    const err1 = nextJson(ws, (m) => m.type === "error");
    ws.send(JSON.stringify({ type: "text", text: "   " }));
    expect((await err1).type).toBe("error");

    const err2 = nextJson(ws, (m) => m.type === "error");
    ws.send(JSON.stringify({ type: "text", text: "a".repeat(301) }));
    expect((await err2).type).toBe("error");
    ws.close();
  });

  it("rafale de messages -> file bornée à 3 en attente, sinon error busy", async () => {
    const { app, wsUrl } = await startWsServer({ llm: okLlm("ok", 120), maxUtterancesPerMin: 20 });
    apps.push(app);
    const ws = await openWs(wsUrl);
    const readyP = nextJson(ws, (m) => m.type === "ready");
    ws.send(JSON.stringify({ type: "auth", token: signToken(U, SECRET) }));
    await readyP;

    const errors: any[] = [];
    ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.type === "error") errors.push(m);
    });

    // 1 en cours d'exécution + 3 en attente = 4 acceptés ; les suivants doivent recevoir "busy"
    for (let i = 0; i < 6; i++) {
      ws.send(JSON.stringify({ type: "text", text: `message ${i}` }));
    }
    await new Promise((r) => setTimeout(r, 50));
    expect(errors.some((e) => e.code === "busy")).toBe(true);
    ws.close();
  });

  it("limite de débit dépassée -> error rate_limited", async () => {
    const { app, wsUrl } = await startWsServer({ maxUtterancesPerMin: 2 });
    apps.push(app);
    const ws = await openWs(wsUrl);
    const readyP = nextJson(ws, (m) => m.type === "ready");
    ws.send(JSON.stringify({ type: "auth", token: signToken(U, SECRET) }));
    await readyP;

    const r1 = nextJson(ws, (m) => m.type === "assistant_text");
    ws.send(JSON.stringify({ type: "text", text: "un" }));
    await r1;

    const r2 = nextJson(ws, (m) => m.type === "assistant_text");
    ws.send(JSON.stringify({ type: "text", text: "deux" }));
    await r2;

    const errP = nextJson(ws, (m) => m.type === "error");
    ws.send(JSON.stringify({ type: "text", text: "trois" }));
    expect(await errP).toEqual({ type: "error", code: "rate_limited" });
    ws.close();
  });

  it("normalizeRawData gère Buffer, ArrayBuffer et Buffer[] et close vide la file", async () => {
    expect(normalizeRawData(Buffer.from("abc")).toString()).toBe("abc");
    expect(normalizeRawData(new Uint8Array([97, 98]).buffer).toString()).toBe("ab");
    expect(normalizeRawData([Buffer.from("a"), Buffer.from("bc")]).toString()).toBe("abc");

    let calls = 0;
    const sock = new EventEmitter() as any;
    sock.readyState = 1;
    sock.sent = [] as string[];
    sock.send = (s: string) => sock.sent.push(s);
    sock.close = () => { sock.readyState = 3; sock.emit("close"); };

    const repo = new MemoryRepo();
    attachVoiceSession(sock, {
      speaker: null,
      stt: [fakeStt()],
      tts: null,
      orchestrator: new Orchestrator({
        async create() {
          calls++;
          await new Promise((r) => setTimeout(r, 40));
          return { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] };
        },
      }, repo, { maxVoiceTransferMillimes: 500_000 }),
      authenticate: () => U,
      sttMinConfidence: 0.5,
      maxAudioBytes: 32_000,
      maxUtterancesPerMin: 20,
    });

    sock.emit("message", [Buffer.from('{"type":"auth",'), Buffer.from('"token":"ok"}')], false);
    expect(JSON.parse(sock.sent[0])).toEqual({ type: "ready" });
    sock.emit("message", Buffer.from(JSON.stringify({ type: "text", text: "un" })), false);
    sock.emit("message", Buffer.from(JSON.stringify({ type: "text", text: "deux" })), false);
    sock.emit("message", Buffer.from(JSON.stringify({ type: "text", text: "trois" })), false);
    sock.close();
    sock.emit("message", Buffer.from(JSON.stringify({ type: "text", text: "quatre" })), false);
    await new Promise((r) => setTimeout(r, 100));
    // La fermeture vide la file ET interrompt le tour en cours avant tout appel LLM (plus de coût inutile).
    expect(calls).toBe(0);
  });
});
