/**
 * Live check of speaker verification: real backend (Django, PostgreSQL), real speaker model, real recordings of
 * different people, and the real voice-service code (WebSocket session, speaker gate, backend repo).
 * Only two things are counting stand-ins, so that the check can SEE whether they are reached: the speech
 * recogniser and the language model, i.e. the objects Gemini sits behind in production.
 *
 *   py scripts/e2e/fetch_voice_corpus.py server/tests/_assets/voices      # once
 *   cd api && BACKEND=http://127.0.0.1:8030 SECRET=<VOICE_SERVICE_SECRET> \
 *     CORPUS=../server/tests/_assets/voices M4A=<folder with owner.m4a, other.m4a> npx tsx ../scripts/e2e/voiceid_check.mts
 *
 * Use a separate database and ports (scripts/e2e/README.md). It creates its own accounts.
 */
import { createPrivateKey, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { buildApp } from "../../api/src/server.js";
import { DjangoRepo } from "../../api/src/domain/djangoRepo.js";
import { Orchestrator, type Block, type LlmClient } from "../../api/src/ai/orchestrator.js";
import { signToken } from "../../api/src/auth/token.js";
import { DjangoSpeakerGate } from "../../api/src/voice/speaker.js";
import type { SttProvider } from "../../api/src/stt/provider.js";

const { BACKEND, SECRET, CORPUS, M4A } = process.env as Record<string, string>;
if (!BACKEND || !SECRET || !CORPUS || !M4A) throw new Error("BACKEND, SECRET, CORPUS and M4A are required");
const PASSWORD = "E2e-phrase-solide-42";
const OWNER = "2428", OTHERS = ["1988", "3081", "777"], SECOND = "2277";

const clips = (speaker: string) => readdirSync(`${CORPUS}/${speaker}`).sort().map((f) => readFileSync(`${CORPUS}/${speaker}/${f}`))
  .filter((b) => b.length > 130_000 && b.length < 560_000);

// --- a phone: a device key, an account, HTTP calls ---------------------------------------------------------------
class Phone {
  key = generateKeyPairSync("ec", { namedCurve: "P-256" });
  pub = this.key.publicKey.export({ type: "spki", format: "der" }).toString("base64");
  token = ""; id = "";
  sign = (m: string) => cryptoSign("sha256", Buffer.from(m), createPrivateKey(this.key.privateKey.export({ type: "pkcs8", format: "pem" }))).toString("base64");
  async call(method: string, path: string, body?: unknown) {
    const r = await fetch(`${BACKEND}/api/v1${path}`, { method, headers: { "content-type": "application/json", ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...(/transfers|topups/.test(path) ? { "idempotency-key": crypto.randomUUID() } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  }
  async stepup(action: string, params: unknown) {
    const c = (await this.call("POST", "/stepup/challenges", { action, params })).body;
    return { challenge_id: c.challenge_id, signature: this.sign(c.message) };
  }
  async register(login: string, name: string) {
    const nonce = (await this.call("POST", "/auth/nonce", { public_key: this.pub })).body.nonce;
    const r = await this.call("POST", "/auth/register", { login, password: PASSWORD, display_name: name, birth_year: new Date().getFullYear() - 41,
      device: { name: "e2e", platform: "ios", public_key: this.pub, key_tier: "software" }, nonce, signature: this.sign(`credo.v1|auth|${nonce}`) });
    if (r.status !== 201) throw new Error("register failed " + JSON.stringify(r.body));
    this.token = r.body.access_token; this.id = r.body.user.id;
  }
  async enroll(speaker: string) {
    await this.call("POST", "/consents", { purpose: "speaker_profile" });
    const e = (await this.call("POST", "/voice/id/enrollments", {})).body;
    for (const [i, audio] of clips(speaker).slice(0, e.sentences.length).entries()) {
      const r = await this.call("POST", `/voice/id/enrollments/${e.id}/samples`, { index: i, audio: audio.toString("base64") });
      if (!r.body.accepted) throw new Error("sample refused " + JSON.stringify(r.body));
    }
    return this.call("POST", `/voice/id/enrollments/${e.id}/complete`);
  }
  balance = async () => (await this.call("GET", "/accounts")).body.results.find((a: any) => a.own).balance_millimes as number;
}

// --- the voice service, with counting stand-ins for what Gemini sits behind ----------------------------------------
const calls = { stt: 0, llm: 0, tts: 0 };
let say = "Credo, solde";
const stt: SttProvider = {
  name: "counting-stt",
  async transcribe() { calls.stt++; return { text: say, confidence: 0.95 }; },
  async transcribeFile() { calls.stt++; return { text: say, confidence: 0.95 }; },
};
const llm: LlmClient = {
  async create({ messages }) {
    calls.llm++;
    const last = messages.at(-1) as { role: string; content: any };
    if (Array.isArray(last.content) && last.content[0]?.type === "tool_result") return { stop_reason: "end_turn", content: [{ type: "text", text: "ok §§ ok" }] };
    const said = String(last.content);
    const use = (name: string, input: unknown): Block[] => [{ type: "tool_use", id: "t1", name, input }];
    if (/solde/.test(said)) return { stop_reason: "tool_use", content: use("get_balance", {}) };
    if (/envoie/.test(said)) return { stop_reason: "tool_use", content: use("prepare_transfer", { recipient_query: "Adam", amount_millimes: 5000 }) };
    return { stop_reason: "end_turn", content: [{ type: "text", text: "mafhemtch §§ mafhemtch" }] };
  },
};
const repo = new DjangoRepo(BACKEND, SECRET);
async function service(backend: string) {
  const app = await buildApp({
    repo, sessionSecret: SECRET, deviceAuth: { verify: async () => false },
    voice: { speaker: new DjangoSpeakerGate(backend, SECRET, fetch, 20_000), stt: [stt], tts: { async synthesize() { calls.tts++; return { mime: "audio/wav", data: Buffer.from("RIFF") }; } },
      orchestrator: new Orchestrator(llm, repo, { maxVoiceTransferMillimes: 500_000 }), sttMinConfidence: 0, maxAudioBytes: 960_000, maxUtterancesPerMin: 60,
      partialStt: { name: "partial", async transcribe() { calls.stt++; return { text: "x", confidence: 0.9 }; } } },
  });
  const url = (await app.listen({ port: 0, host: "127.0.0.1" })).replace(/^http/, "ws") + "/voice";
  return { app, url };
}
async function connect(url: string, userId: string) {
  const ws = new WebSocket(url);
  const messages: any[] = [];
  ws.addEventListener("message", (e) => messages.push(JSON.parse(String(e.data))));
  const waitFor = async (pred: (m: any) => boolean, ms = 60_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { const m = messages.find(pred); if (m) return m; await new Promise((r) => setTimeout(r, 40)); }
    throw new Error("timeout; got " + JSON.stringify(messages.map((m) => m.type)));
  };
  await new Promise((r) => ws.addEventListener("open", r));
  ws.send(JSON.stringify({ type: "auth", token: signToken(userId, SECRET) }));
  await waitFor((m) => m.type === "ready");
  const ready = messages.find((m) => m.type === "ready");
  messages.length = 0;
  /** One turn: send, wait until the service says it is idle again. */
  const turn = async (msg: object) => { messages.length = 0; ws.send(JSON.stringify(msg)); await waitFor((m) => m.type === "state" && m.state === "IDLE"); return [...messages]; };
  return { ws, ready, turn, messages };
}
const audio = (data: Buffer, mime = "audio/wav") => ({ type: "audio_file", mime, data: data.toString("base64") });
const ok = (label: string, cond: unknown, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${label} ${extra}`); if (!cond) process.exitCode = 1; };
const snapshot = () => ({ ...calls });
const same = (a: typeof calls, b: typeof calls) => a.stt === b.stt && a.llm === b.llm && a.tts === b.tts;

// --- accounts ---------------------------------------------------------------------------------------------------
const digits = () => String(Math.floor(Math.random() * 9e6 + 1e6)).replace(/(\d{3})(\d{4})/, "$1 $2");
const alice = new Phone(), bob = new Phone(), carol = new Phone();
await alice.register(`2${digits().slice(0, 1)} ${digits().slice(0, 3)} ${digits().slice(0, 3)}`, "Alice");
await bob.register(`2${digits().slice(0, 1)} ${digits().slice(0, 3)} ${digits().slice(0, 3)}`, "Bob");
await carol.register(`2${digits().slice(0, 1)} ${digits().slice(0, 3)} ${digits().slice(0, 3)}`, "Carol");
ok("three accounts registered through the real API", alice.id && bob.id && carol.id);
ok("a new account has no voice yet", (await alice.call("GET", "/me")).body.voice_enrolled === false);

// Alice gets money and a child to send it to (so that a spoken « envoie » would really prepare a transfer)
const topped = await alice.call("POST", "/demo/topups", { amount_millimes: 100_000, stepup: await alice.stepup("topup.demo", { amount_millimes: 100_000 }) });
const childParams = { display_name: "Adam", birth_year: new Date().getFullYear() - 15 };
const added = await alice.call("POST", "/family/children", { ...childParams, stepup: await alice.stepup("child.add", childParams) });
ok("setup: Alice has money and a child to send it to", topped.status === 201 && added.status === 201, JSON.stringify([topped.status, topped.body?.error, added.status, added.body?.error]));
const startBalance = await alice.balance();

// 1. a voice assistant account with no voice enrolled is refused, and told to enrol
const live = await service(BACKEND);
const noVoice = await connect(live.url, alice.id);
let before = snapshot();
let out = await noVoice.turn(audio(clips(OWNER)[4]));
ok("no enrolled voice: refused with voice_enrollment_required", out.some((m) => m.type === "error" && m.code === "voice_enrollment_required"));
ok("no enrolled voice: neither recogniser, model nor voice was reached", same(before, snapshot()), JSON.stringify(calls));

// 2. enrolment from real recordings
const done = await alice.enroll(OWNER);
ok("enrolment from four real recordings succeeds", done.status === 200 && done.body.enrolled === true);
ok("/me now says the voice is enrolled", (await alice.call("GET", "/me")).body.voice_enrolled === true);
ok("the status never contains the voice description", !/ciphertext|embedding|gAAAA/.test(JSON.stringify((await alice.call("GET", "/voice/id")).body)));

// 3. the owner speaks: accepted, understood, answered
const mine = await connect(live.url, alice.id);
before = snapshot();
say = "Credo, solde";
out = await mine.turn(audio(clips(OWNER)[4]));
ok("owner (wav): accepted and answered", out.some((m) => m.type === "assistant_text") && !out.some((m) => m.type === "error"), JSON.stringify(out.map((m) => m.type)));
ok("owner: the recogniser and the model were called once", calls.stt === before.stt + 1 && calls.llm > before.llm);
out = await mine.turn(audio(readFileSync(`${M4A}/owner.m4a`), "audio/mp4"));
ok("owner through a phone codec (AAC m4a): accepted", out.some((m) => m.type === "assistant_text") && !out.some((m) => m.type === "error"), JSON.stringify(out.map((m) => m.type)));

// 4. other people speak (the same words would prepare a transfer if they got through)
say = "Credo, envoie 5 dinars à Adam";
for (const who of OTHERS) {
  before = snapshot();
  out = await mine.turn(audio(clips(who)[5]));
  const err = out.find((m) => m.type === "error");
  ok(`speaker ${who}: rejected with voice_mismatch`, err?.code === "voice_mismatch" || err?.code === "voice_uncertain", err?.code);
  ok(`speaker ${who}: nothing reached the recogniser, the model or the voice, no transfer prepared`,
    same(before, snapshot()) && !out.some((m) => ["transcript", "assistant_text", "ui_action", "audio"].includes(m.type)));
}
out = await mine.turn(audio(readFileSync(`${M4A}/other.m4a`), "audio/mp4"));
ok("another person through a phone codec: rejected, nothing reached", out.some((m) => m.type === "error" && m.code === "voice_mismatch") && !out.some((m) => m.type === "assistant_text"));
ok("no money moved and no operation is waiting after the rejections", (await alice.balance()) === startBalance);

// 5. the same words in the owner's voice DO reach the model (control: the rejection is about the voice, not the words)
before = snapshot();
out = await mine.turn(audio(clips(OWNER)[6]));
ok("control: the owner saying « envoie 5 dinars à Adam » gets a prepared transfer card", out.some((m) => m.type === "ui_action" && m.action.type === "confirmation"), JSON.stringify(out.map((m) => m.type === "assistant_text" ? m.text : m.type)));
ok("control: even then nothing moved before confirmation", (await alice.balance()) === startBalance);

// 6. replay of the very same upload
before = snapshot();
out = await mine.turn(audio(clips(OWNER)[6]));
ok("the same recording sent twice: refused as a replay", out.some((m) => m.type === "error" && m.code === "voice_replay") && same(before, snapshot()));

// 7. an account never uses another account's voice
await bob.enroll(SECOND);
const bobs = await connect(live.url, bob.id);
before = snapshot();
say = "Credo, solde";
out = await bobs.turn(audio(clips(OWNER)[7]));
ok("Bob's session with Alice's voice: rejected", out.some((m) => m.type === "error" && m.code === "voice_mismatch") && same(before, snapshot()));
out = await mine.turn(audio(clips(SECOND)[5]));
ok("Alice's session with Bob's voice: rejected", out.some((m) => m.type === "error" && m.code === "voice_mismatch") && same(before, snapshot()));
out = await bobs.turn(audio(clips(SECOND)[6]));
ok("Bob's own voice on Bob's session: accepted", out.some((m) => m.type === "assistant_text"));

// 8. no bypass through the other message types
const live2 = await service(BACKEND);
const cheat = await connect(live2.url, carol.id);
before = snapshot();
cheat.ws.send(JSON.stringify({ type: "partial_audio", seq: 1, pcm: Buffer.alloc(64_000).toString("base64") }));
cheat.ws.send(JSON.stringify({ ...audio(clips(OWNER)[4]), userId: alice.id, user_id: alice.id }));
await new Promise((r) => setTimeout(r, 1500));
ok("live transcription is off (it would send unverified audio out); a forged user_id changes nothing; Carol has no voice",
  same(before, snapshot()) && !cheat.ready.partials && cheat.messages.some((m) => m.type === "error" && m.code === "voice_enrollment_required"), JSON.stringify(cheat.messages.map((m) => m.code ?? m.type)));
const typed = await mine.turn({ type: "text", text: "solde" });
ok("typed text (not voice) still works as before", typed.some((m) => m.type === "assistant_text"));

// 9. the verification service is down: fail closed
const broken = await service("http://127.0.0.1:9");
const down = await connect(broken.url, alice.id);
before = snapshot();
say = "Credo, solde";
out = await down.turn(audio(clips(OWNER)[7]));
ok("verification unreachable: refused with voice_unavailable, nothing reached", out.some((m) => m.type === "error" && m.code === "voice_unavailable") && same(before, snapshot()));

// 10. the shared secret protects the internal door
const wrong = await fetch(`${BACKEND}/api/v1/internal/voice/id/verify`, { method: "POST", headers: { "content-type": "application/json", "x-voice-secret": "x".repeat(40) }, body: JSON.stringify({ user_id: alice.id, audio: "AAAA" }) });
ok("the internal verification door refuses a wrong secret", wrong.status === 403);
const asUser = await fetch(`${BACKEND}/api/v1/internal/voice/id/verify`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${alice.token}` }, body: JSON.stringify({ user_id: alice.id, audio: "AAAA" }) });
ok("a user's own access token does not open it", asUser.status === 403);

for (const s of [noVoice, mine, bobs, cheat, down]) s.ws.close();
await Promise.all([live.app.close(), live2.app.close(), broken.app.close()]);
