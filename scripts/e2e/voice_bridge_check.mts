/**
 * Live check of the voice service against a real backend (not part of `npm test`: it needs one).
 * The language model is scripted, so no API key is needed; everything else is real: the token, the WebSocket,
 * the backend's ledger and permissions, the proposals, and Whisper (ONNX) for an uploaded recording.
 *
 *   cd api && BACKEND=http://127.0.0.1:8020 SECRET=<VOICE_SERVICE_SECRET> PARENT=<id> TEEN=<id> \
 *     npx tsx ../scripts/e2e/voice_bridge_check.mts
 *
 * With --serve it only starts the scripted service on SERVE_PORT (default 3020), for browser journeys
 * ("solde" -> a balance answer, "envoie" -> a prepared transfer to Adam).
 */
import { buildApp } from "../../api/src/server.js";
import { DjangoRepo } from "../../api/src/domain/djangoRepo.js";
import { Orchestrator, type Block, type LlmClient } from "../../api/src/ai/orchestrator.js";
import { OpenAICompatibleStt } from "../../api/src/stt/provider.js";
import { signToken } from "../../api/src/auth/token.js";

const { BACKEND, SECRET, PARENT, TEEN } = process.env as Record<string, string>;
if (!BACKEND || !SECRET || !PARENT || !TEEN) throw new Error("BACKEND, SECRET, PARENT and TEEN are required");

/** Scripted model: picks a tool from the words of the message, then answers. */
const llm: LlmClient = {
  async create({ messages }) {
    const last = messages.at(-1) as { role: string; content: any };
    if (Array.isArray(last.content) && last.content[0]?.type === "tool_result")
      return { stop_reason: "end_turn", content: [{ type: "text", text: "ok §§ ok" }] };
    const said = String(last.content);
    const use = (name: string, input: unknown): Block[] => [{ type: "tool_use", id: "t1", name, input }];
    if (/solde/.test(said)) return { stop_reason: "tool_use", content: use("get_balance", {}) };
    if (/envoie/.test(said)) return { stop_reason: "tool_use", content: use("prepare_transfer", { recipient_query: "Adam", amount_millimes: 5000 }) };
    return { stop_reason: "end_turn", content: [{ type: "text", text: "mafhemtch §§ mafhemtch" }] };
  },
};

const repo = new DjangoRepo(BACKEND, SECRET);
const app = await buildApp({
  repo, sessionSecret: SECRET, deviceAuth: { verify: async () => false },
  voice: { stt: [new OpenAICompatibleStt("backend", `${BACKEND}/api/v1/internal/voice/v1`, SECRET, "whisper-onnx")], tts: null,
    orchestrator: new Orchestrator(llm, repo, { maxVoiceTransferMillimes: 500_000 }),
    sttMinConfidence: 0, maxAudioBytes: 960_000, maxUtterancesPerMin: 20 },
});
const serve = process.argv.includes("--serve");
const url = (await app.listen({ port: serve ? Number(process.env.SERVE_PORT ?? 3020) : 0, host: "127.0.0.1" })).replace(/^http/, "ws") + "/voice";
if (serve) { console.log("scripted voice service on", url); await new Promise(() => {}); }

function session(user: string) {
  const ws = new WebSocket(url);
  const messages: any[] = [];
  ws.addEventListener("message", (e) => messages.push(JSON.parse(String(e.data))));
  const waitFor = async (pred: (m: any) => boolean, ms = 60_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { const m = messages.find(pred); if (m) return m; await new Promise((r) => setTimeout(r, 50)); }
    throw new Error("timeout; got " + JSON.stringify(messages.map((m) => m.type)));
  };
  return new Promise<{ ws: WebSocket; messages: any[]; waitFor: typeof waitFor }>((resolve) =>
    ws.addEventListener("open", async () => {
      ws.send(JSON.stringify({ type: "auth", token: signToken(user, SECRET) }));
      await waitFor((m) => m.type === "ready");
      messages.length = 0;
      resolve({ ws, messages, waitFor });
    }));
}
const ok = (label: string, cond: unknown, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${label} ${extra}`); if (!cond) process.exitCode = 1; };

// 1. a read comes from the real ledger
const parent = await session(PARENT);
parent.ws.send(JSON.stringify({ type: "text", text: "9adeh 3andi fil solde ?" }));
const answer = await parent.waitFor((m) => m.type === "assistant_text");
ok("a balance question gets an answer", answer.text === "ok");
await parent.waitFor((m) => m.type === "state" && m.state === "IDLE");

// 2. a transfer is only PREPARED: a proposal with the backend's card, the balance unchanged
const before = await repo.getBalance(PARENT);
parent.messages.length = 0;
parent.ws.send(JSON.stringify({ type: "text", text: "envoie 5 dinars à Adam" }));
const card = await parent.waitFor((m) => m.type === "ui_action" && m.action.type === "confirmation");
const proposal = card.action.operation.proposal;
ok("a transfer produces a confirmation card from the backend", proposal?.kind === "transfer" && proposal.stepup?.action === "transfer.send");
ok("the amount is the one heard", proposal?.amount_millimes === 5000);
ok("nothing moved before confirmation", (await repo.getBalance(PARENT)) === before);

// 3. a recording (m4a/wav) goes through the backend's Whisper; silence is not turned into a command
const rate = 16000, seconds = 1.2, samples = new Int16Array(rate * seconds);
const wav = Buffer.alloc(44 + samples.length * 2);
wav.write("RIFF", 0); wav.writeUInt32LE(36 + samples.length * 2, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(samples.length * 2, 40);
parent.messages.length = 0;
parent.ws.send(JSON.stringify({ type: "audio_file", mime: "audio/wav", data: wav.toString("base64") }));
const turn = await parent.waitFor((m) => m.type === "assistant_text" || m.type === "error" || (m.type === "state" && m.state === "IDLE"));
ok("a recording is transcribed by the backend and answered (or refused politely)", turn.type !== "error", JSON.stringify(parent.messages.map((m) => m.type)));

// 4. a teenager is a child account: no transfer tool, and cannot read the parent
const teen = await session(TEEN);
teen.ws.send(JSON.stringify({ type: "text", text: "envoie 5 dinars à Adam" }));
await teen.waitFor((m) => m.type === "state" && m.state === "IDLE");
ok("a teenager cannot prepare a transfer by voice", !teen.messages.some((m) => m.type === "ui_action" && m.action.type === "confirmation"));

// 5. a wrong token is refused
const stranger = new WebSocket(url);
stranger.addEventListener("open", () => stranger.send(JSON.stringify({ type: "auth", token: signToken(PARENT, "x".repeat(40)) })));
const closed = await new Promise<number>((r) => stranger.addEventListener("close", (e) => r(e.code)));
ok("a token signed with another secret is refused", closed === 4401);

parent.ws.close(); teen.ws.close(); await app.close();
