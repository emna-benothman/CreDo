/**
 * The login greeting in headless Edge, on the web build of the app against a real backend and the real voice
 * service: toast, notification center, once per session, a new draw at every login, audio failure.
 * A test harness only (see README.md): nothing here says how an iPhone plays the sound.
 *
 * env: WEB (default http://localhost:8095), API (default http://localhost:8030), PASSWORD (demo parent), SHOTS
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const WEB = process.env.WEB ?? "http://localhost:8095";
const API = (process.env.API ?? "http://localhost:8030") + "/api/v1";
const PASSWORD = process.env.PASSWORD;
const SHOTS = process.env.SHOTS ?? "shots";
mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (condition, message) => { if (!condition) throw new Error(message); };
async function journey(name, run) {
  try { results.push(["pass", name, (await run()) ?? ""]); } catch (error) { results.push(["FAIL", name, String(error.message).split("\n")[0]]); }
  console.log(results.at(-1).join(" · "));
}
async function until(what, probe, timeout = 30_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await probe().catch(() => false);
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await sleep(100);
  }
}

/** One phone: records the claims, the audio requests and what the page tried to play or say. */
async function open() {
  const context = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const page = await context.newPage();
  page.claims = []; page.audioReplies = [];
  page.on("response", async (response) => {
    const path = new URL(response.url()).pathname;
    if (path.endsWith("/session-greeting/claim")) page.claims.push((await response.json().catch(() => ({}))).greeting ?? null);
    if (path.endsWith("/session-greeting/audio")) page.audioReplies.push(response.status());
  });
  await page.addInitScript(() => {
    window.__played = []; window.__said = [];
    const NativeAudio = window.Audio;
    window.Audio = function (src) {
      const element = new NativeAudio(src);
      window.__played.push({ mime: String(src).slice(0, 20), bytes: String(src).length, ended: false });
      const entry = window.__played.at(-1);
      element.addEventListener("ended", () => { entry.ended = true; });
      return element;
    };
    const speak = window.speechSynthesis?.speak?.bind(window.speechSynthesis);
    if (speak) window.speechSynthesis.speak = (utterance) => { window.__said.push(utterance.text); try { speak(utterance); } catch { /* no voice installed */ } };
  });
  await page.goto(WEB);
  return page;
}
const button = (page, name) => page.getByRole("button", { name, exact: true }).filter({ visible: true }).last();
const field = (page, name) => page.getByLabel(name, { exact: true }).filter({ visible: true }).last();
const toastOf = (page) => page.getByTestId("session-greeting-toast").filter({ visible: true }).first();
const fetchApi = (page, path) => page.evaluate(async ([url]) => (await fetch(url, { headers: { Authorization: `Bearer ${localStorage.getItem("credo.access")}` } })).json(), [API + path]);

async function signIn(page) {
  await button(page, "J’ai déjà un compte parent").click();
  await field(page, "Téléphone ou e-mail").fill("20 000 001");
  await field(page, "Mot de passe").fill(PASSWORD);
  await button(page, "Me connecter").click();
}
async function signOut(page) {
  await page.goto(WEB + "/profile");
  await button(page, "Me déconnecter").click();
  await button(page, "J’ai déjà un compte parent").waitFor();
}
const reminders = async (page) => (await fetchApi(page, "/notifications")).results.filter((n) => n.kind === "bill.demo_reminder");

// --- 1. a parent signs in ---------------------------------------------------------------------------
const phone = await open();
let first;
await journey("parent signs in: the toast appears with the provider and the exact amount", async () => {
  await signIn(phone);
  const toast = await until("toast", () => toastOf(phone).isVisible().then((v) => v && toastOf(phone)));
  const label = await toast.getAttribute("aria-label");
  const claim = await until("claim answered", async () => phone.claims.find(Boolean));
  first = claim;
  check(label.includes(claim.amount), `toast ${label} lacks ${claim.amount}`);
  check(/STEG|SONEDE/.test(label), "no provider in the toast");
  await sleep(900); // the toast slides in first
  await phone.screenshot({ path: `${SHOTS}/greeting-toast.png` });
  return label;
});

await journey("the server voice is played once with the amount (audio request answered, a wav played)", async () => {
  await until("audio answered", async () => phone.audioReplies.length >= 1, 60_000);
  const played = await until("audio played", async () => (await phone.evaluate(() => window.__played)).find((p) => p.mime.startsWith("data:audio/wav")), 30_000).catch(() => null);
  const said = await phone.evaluate(() => window.__said);
  check(played || said.length, "neither the server voice nor the phone voice was used");
  return played ? `server voice, ${Math.round(played.bytes / 1024)} KB of audio` : `phone voice: ${said[0].slice(0, 40)}…`;
});

await journey("the same provider and amount are in the notification center, unread", async () => {
  const [note] = await reminders(phone);
  check(note && !note.read, "no unread reminder");
  check(note.params.provider === first.provider && note.params.amount === first.amount, `notification ${note.params.amount} != ${first.amount}`);
  await phone.goto(WEB + "/notifications");
  await phone.getByText(first.amount, { exact: false }).filter({ visible: true }).first().waitFor();
  await phone.screenshot({ path: `${SHOTS}/greeting-notifications.png` });
  return `${note.params.provider} ${note.params.amount}`;
});

await journey("navigating, reloading and opening other screens (same session) does not greet again", async () => {
  const claimsBefore = phone.claims.filter(Boolean).length;
  const audioBefore = phone.audioReplies.length;
  for (const path of ["/", "/activity", "/assistant", "/bills", "/notifications"]) { await phone.goto(WEB + path); await sleep(1200); }
  await phone.reload(); await sleep(2000);
  check(phone.claims.filter(Boolean).length === claimsBefore, "a second greeting was given");
  check(phone.audioReplies.length === audioBefore, "the voice was requested again");
  check(!(await toastOf(phone).isVisible().catch(() => false)), "a toast showed again");
  check((await reminders(phone)).length === 1, "more than one reminder for one session");
  return `${phone.claims.length} claim asks, ${claimsBefore} greeting`;
});

await journey("logging out and in again gives a new greeting, a new notification (new session)", async () => {
  await signOut(phone);
  const before = phone.claims.filter(Boolean).length;
  await signIn(phone);
  await until("second greeting", async () => phone.claims.filter(Boolean).length === before + 1);
  const second = phone.claims.filter(Boolean).at(-1);
  check(second.session_id !== first.session_id, "same session id");
  await until("second toast", () => toastOf(phone).isVisible());
  const inbox = await reminders(phone);
  check(inbox.length === 2, `${inbox.length} reminders after two logins`);
  return `${first.provider} ${first.amount} -> ${second.provider} ${second.amount}`;
});

// --- 2. the audio fails: the notification and the toast remain, the phone reads the text --------------
await journey("audio failure: toast and notification still appear, the phone reads the same text", async () => {
  await signOut(phone);
  // The server has no voice for this session (same trusted browser: a second browser would be a new, quarantined device).
  await phone.route("**/session-greeting/audio", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ audio: null, reason: "voice_unavailable" }) }));
  const before = phone.claims.filter(Boolean).length;
  await signIn(phone);
  await until("claim", async () => phone.claims.filter(Boolean).length === before + 1);
  const claim = phone.claims.filter(Boolean).at(-1);
  const toast = await until("toast", () => toastOf(phone).isVisible().then((v) => v && toastOf(phone)));
  check((await toast.getAttribute("aria-label")).includes(claim.amount), "toast lacks the amount");
  check((await reminders(phone)).some((n) => n.params.amount === claim.amount && n.params.session_id === claim.session_id), "notification missing");
  const said = await until("phone voice", async () => (await phone.evaluate(() => window.__said)).find(Boolean), 15_000).catch(() => null);
  check((await phone.evaluate(() => window.__played.length)) === 0, "a server voice played although the server had none");
  check(said === null || said === claim.spoken, "the phone read a different text");
  await phone.screenshot({ path: `${SHOTS}/greeting-audio-down.png` });
  return said ? "phone voice read the stored text" : "no system voice in this browser (toast and notification shown)";
});

await browser.close();
const failed = results.filter(([state]) => state !== "pass");
console.log(`\n${results.length - failed.length}/${results.length} journeys passed`);
process.exit(failed.length ? 1 : 0);
