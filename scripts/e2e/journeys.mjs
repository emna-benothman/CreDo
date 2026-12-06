/**
 * Stage 3 journeys in headless Edge, on the web build of the app against a real backend.
 * A test harness only: no Face ID, no passcode prompt, no iPhone audio session, and the
 * "microphone" is a synthesised recording fed to the browser. See README.md here.
 *
 * env: WEB, API, PASSWORD (demo parent), MIC (wav file), SHOTS (folder for screenshots)
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const WEB = process.env.WEB ?? "http://localhost:8090";
const API = (process.env.API ?? "http://localhost:8010") + "/api/v1";
const PASSWORD = process.env.PASSWORD;
const SHOTS = process.env.SHOTS ?? "shots";
mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch({
  channel: "msedge", headless: true,
  args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${process.env.MIC}`, "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});

const results = [];
const problems = [];
const slow = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(label) {
  const context = await browser.newContext({ viewport: { width: 420, height: 900 }, permissions: ["microphone"] });
  const page = await context.newPage();
  page.setDefaultTimeout(Number(process.env.STEP_TIMEOUT ?? 25_000));
  page.on("pageerror", (error) => problems.push(`${label}: ${error.message}`));
  // Slow and refused requests are listed at the end: they explain most timeouts.
  const started = new Map();
  const name = (request) => `${label} ${request.method()} ${new URL(request.url()).pathname}`;
  page.on("request", (request) => started.set(request, Date.now()));
  page.on("response", (response) => {
    const ms = Date.now() - (started.get(response.request()) ?? Date.now());
    if (ms > 8_000) slow.push(`${name(response.request())} ${response.status()} ${(ms / 1000).toFixed(1)} s`);
    if (response.status() >= 429) slow.push(`${name(response.request())} ${response.status()}`);
  });
  page.on("requestfailed", (request) => slow.push(`${name(request)} failed after ${((Date.now() - (started.get(request) ?? Date.now())) / 1000).toFixed(1)} s`));
  await page.goto(WEB);
  return page;
}

async function journey(name, page, run) {
  try {
    const detail = await run();
    results.push(["pass", name, detail ?? ""]);
  } catch (error) {
    results.push(["FAIL", name, String(error.message).split("\n")[0]]);
    await page.screenshot({ path: `${SHOTS}/fail-${results.length}.png` }).catch(() => {});
  }
  console.log(results.at(-1).join(" · "));
}

const check = (condition, message) => { if (!condition) throw new Error(message); };
const button = (page, name) => page.getByRole("button", { name, exact: true }).filter({ visible: true }).last();
const field = (page, name) => page.getByLabel(name, { exact: true }).filter({ visible: true }).last();
const text = (page, pattern) => page.getByText(pattern).filter({ visible: true }).last();

async function until(what, probe, timeout = 30_000, every = 100) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await probe().catch(() => false);
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await sleep(every);
  }
}

/** The 3D stage of the screen currently shown. */
async function stage(page) {
  return until("3D stage loaded", async () => {
    for (const element of await page.locator("iframe").elementHandles()) {
      if (!(await element.isVisible())) continue;
      const frame = await element.contentFrame();
      if (frame && (await frame.evaluate(() => window.credoStage?.mouth() !== null && document.getElementById("note").textContent === ""))) return frame;
    }
    return false;
  }, 60_000, 300);
}

const read = (frame) => frame.evaluate(() => ({ speaking: window.credoStage.speaking(), mouth: window.credoStage.mouth(), state: window.credoStage.state() }));

async function watchSpeech(page) {
  const frame = await stage(page);
  await until("the avatar starts speaking", async () => (await read(frame)).speaking, 60_000, 50);
  let peak = 0;
  for (let i = 0; i < 40; i++) { peak = Math.max(peak, (await read(frame)).mouth); await sleep(60); }
  return { frame, peak };
}

async function mouthAtRest(frame) {
  await until("speech ends", async () => !(await read(frame)).speaking, 90_000);
  await sleep(900);
  const after = await read(frame);
  check(after.mouth < 0.05, `mouth still open after the audio: ${after.mouth}`);
  return after;
}

async function api(page, path, method = "GET", body) {
  return page.evaluate(async ([url, method, body]) => {
    const response = await fetch(url, { method, headers: { Authorization: `Bearer ${localStorage.getItem("credo.access")}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return response.status === 204 ? null : response.json();
  }, [API + path, method, body]);
}

async function ask(page, message) {
  await field(page, "Votre demande").fill(message);
  await button(page, "Envoyer la demande").click();
}

const home = (page) => page.goto(WEB + "/");
const tab = (page, name) => page.getByRole("tab", { name, exact: true }).filter({ visible: true }).last().click();

// --- parent ---------------------------------------------------------------------------
const parent = await open("parent");

await journey("parent signs in on the first, trusted device", parent, async () => {
  await button(parent, "J’ai déjà un compte parent").click();
  await field(parent, "Téléphone ou e-mail").fill("20 000 001");
  await field(parent, "Mot de passe").fill(PASSWORD);
  await button(parent, "Me connecter").click();
  await text(parent, "Mon solde fictif").waitFor();
});

await journey("avatar is customised, saved, and its picture is used outside the 3D view", parent, async () => {
  await button(parent, "Mon avatar").click();
  await stage(parent);
  await button(parent, "Rondes").click();
  await sleep(500);
  await button(parent, "Enregistrer").click();
  await text(parent, "Mon solde fictif").waitFor();
  const me = await until("snapshot stored", async () => { const m = await api(parent, "/me"); return m.avatar?.snapshot ? m : false; });
  check(me.avatar.glasses === "round", "appearance not saved");
  await parent.screenshot({ path: `${SHOTS}/home.png` });
  return `snapshot ${Math.round(me.avatar.snapshot.length / 1024)} kB`;
});

await journey("assistant answers from the ledger; the avatar speaks it and its mouth follows, then rests", parent, async () => {
  await tab(parent, "CreDo");
  await stage(parent);
  await ask(parent, "Combien Adam a dépensé ce mois ?");
  await text(parent, /dépensés ce mois-ci/).waitFor();
  const { frame, peak } = await watchSpeech(parent);
  check(peak > 0.15, `mouth barely moved: ${peak}`);
  await parent.screenshot({ path: `${SHOTS}/assistant-speaking.png` });
  await mouthAtRest(frame);
  return `peak mouth shape ${peak.toFixed(2)}`;
});

await journey("speech is interrupted at once", parent, async () => {
  await ask(parent, "Montre mes dernières opérations");
  const { frame } = await watchSpeech(parent);
  await button(parent, "Silence").click();
  await sleep(500);
  const after = await read(frame);
  check(!after.speaking && after.mouth < 0.05, `still speaking=${after.speaking} mouth=${after.mouth}`);
});

await journey("a transfer is prepared, confirmed on the device, and executed once", parent, async () => {
  const before = (await api(parent, "/accounts")).results.find((a) => a.owner === "Adam").balance_millimes;
  await ask(parent, "Envoie 5 dinars à Adam");
  await text(parent, "À confirmer").waitFor();
  check((await api(parent, "/accounts")).results.find((a) => a.owner === "Adam").balance_millimes === before, "money moved before confirmation");
  await parent.screenshot({ path: `${SHOTS}/proposal.png` });
  await button(parent, "Confirmer sur cet appareil").click();
  await text(parent, /C'est fait/).waitFor();
  const after = (await api(parent, "/accounts")).results.find((a) => a.owner === "Adam").balance_millimes;
  check(after === before + 5000, `balance ${before} -> ${after}`);
});

await journey("a greeting offers examples, and the next message completes a question", parent, async () => {
  await ask(parent, "salut ça va ?");
  await text(parent, /Bonjour Leïla/).waitFor();
  await button(parent, "Quelles factures à payer ?").click();
  await text(parent, /facture\(s\) enregistrée/).waitFor();
  await ask(parent, "Envoie de l'argent à Adam");
  await text(parent, /Quel montant/).waitFor();
  await ask(parent, "3 dinars");
  await text(parent, "À confirmer").waitFor();
  await button(parent, "Annuler").click();
});

await journey("an ambiguous amount is asked back", parent, async () => {
  await ask(parent, "Envoie 5000 à Adam");
  await text(parent, /montant est ambigu/).waitFor();
});

for (const [chip, message, expected] of [["Derja (bêta)", "قداش عندي؟", /الرصيد متاعك/], ["العربية", "كم رصيدي؟", /رصيدك التجريبي/], ["English", "What is my balance?", /Your demo balance/], ["Français", "Quel est mon solde ?", /Votre solde fictif/]]) {
  await journey(`answer and speech in ${chip}`, parent, async () => {
    await button(parent, "Réglages de l’assistant").click();
    await button(parent, chip).click();
    await ask(parent, message);
    await text(parent, expected).waitFor();
    const { frame, peak } = await watchSpeech(parent);
    check(peak > 0.15, `mouth barely moved: ${peak}`);
    await mouthAtRest(frame);
    return `peak ${peak.toFixed(2)}`;
  });
}

await journey("voice: consent, listening face, editable transcription, then answer", parent, async () => {
  await button(parent, "Parler").click();
  await button(parent, "J’accepte").click();
  await sleep(600);
  await button(parent, "Parler").click();
  const frame = await stage(parent);
  await until("listening face", async () => (await read(frame)).state === "listening", 10_000);
  await sleep(3200);
  await button(parent, "Arrêter l’enregistrement").click();
  const heard = await until("transcription", () => field(parent, "Votre demande").inputValue(), 90_000, 300);
  await text(parent, /transcription|compris/).waitFor();
  await parent.screenshot({ path: `${SHOTS}/transcription.png` });
  await field(parent, "Votre demande").fill("Quel est mon solde ?");
  await button(parent, "Envoyer la demande").click();
  await text(parent, /Votre solde fictif/).waitFor();
  return `heard “${heard}”`;
});

await journey("pressing the microphone interrupts the avatar", parent, async () => {
  await ask(parent, "Montre mes dernières opérations");
  const { frame } = await watchSpeech(parent);
  await button(parent, "Parler").click();
  await sleep(700);
  const now = await read(frame);
  check(!now.speaking, "still speaking while listening");
  await button(parent, "Arrêter l’enregistrement").click();
});

await journey("savings, analytics and bills screens show recorded data", parent, async () => {
  await home(parent);
  await button(parent, "Analyses").click();
  await text(parent, /Rapport du mois/).waitFor();
  await text(parent, "Conseils tirés de vos opérations").waitFor();
  await parent.screenshot({ path: `${SHOTS}/insights.png`, fullPage: true });
  await home(parent);
  await button(parent, "Factures").click();
  await text(parent, "À venir").waitFor();
  await text(parent, /Échéance/).waitFor();
  await home(parent);
  await button(parent, "Épargne").click();
  await text(parent, "Nouvel objectif").waitFor();
});

await journey("parent blocks a category and programmes pocket money, both signed", parent, async () => {
  await home(parent);
  await tab(parent, "Famille");
  // The family list entry only: the home screen underneath also has rows starting with "Adam".
  await parent.getByRole("button", { name: /^Adam · / }).filter({ visible: true }).last().click();
  await parent.getByRole("switch", { name: "Cafés et repas" }).filter({ visible: true }).last().click();
  await button(parent, "Enregistrer les limites").click();
  await button(parent, "Confirmer").click();
  const teen = await until("category blocked", async () => (await api(parent, "/family")).members.find((m) => m.display_name === "Adam" && m.rules.blocked_categories.includes("food")));
  await parent.getByLabel("Montant (DT)", { exact: true }).filter({ visible: true }).first().fill("7");
  await button(parent, "Programmer").click();
  await button(parent, "Confirmer").click();
  await until("allowance scheduled", async () => (await api(parent, `/family/children/${teen.id}/allowance`)).schedule?.amount_millimes === 7000);
});

// --- teenager ---------------------------------------------------------------------------
const teen = await open("teen");

await journey("teen pairs a phone, sees the rules, asks for money; cannot see the parent", teen, async () => {
  const member = (await api(parent, "/family")).members.find((m) => m.display_name === "Adam");
  const { pairing_code } = await api(parent, `/family/children/${member.id}/pairing-code`, "POST", {});
  await button(teen, "Je suis ado : j’ai un code").click();
  await field(teen, "Code d’association").fill(pairing_code);
  await field(teen, "Choisis un code PIN (6 chiffres)").fill("482915");
  await field(teen, "Répète le code PIN").fill("482915");
  await button(teen, "Associer ce téléphone").click();
  await button(teen, "Continuer vers l’avatar").click();
  await button(teen, "Plus tard").click();
  await button(teen, "Mes règles").click();
  await text(teen, /Catégories bloquées/).waitFor();
  await text(teen, /Cafés et repas/).waitFor();
  await teen.screenshot({ path: `${SHOTS}/teen-rules.png`, fullPage: true });
  await home(teen);
  await tab(teen, "CreDo");
  await ask(teen, "Quel est le solde de Leïla ?");
  await text(teen, /ne peux pas partager/).waitFor();
  await ask(teen, "Demande à maman 5 dinars");
  await text(teen, "À confirmer").waitFor();
  await button(teen, "Confirmer").click();
  await text(teen, /Demande de .* envoyée/).waitFor();
  const pending = (await api(parent, "/approvals?status=pending")).results;
  check(pending.some((a) => a.amount_millimes === 5000), "request not received by the parent");
});

// --- intruder ----------------------------------------------------------------------------
const intruder = await open("intruder");

await journey("the parent password on another device shows nothing", intruder, async () => {
  await button(intruder, "J’ai déjà un compte parent").click();
  await field(intruder, "Téléphone ou e-mail").fill("20 000 001");
  await field(intruder, "Mot de passe").fill(PASSWORD);
  await button(intruder, "Me connecter").click();
  await text(intruder, "Appareil non reconnu").waitFor();
  check((await intruder.getByText("Mon solde fictif").count()) === 0, "balance visible");
  const refused = await api(intruder, "/assistant/messages", "POST", { text: "Quel est mon solde ?" });
  check(refused.error?.code === "device_quarantined", "assistant reachable");
  const alerts = (await api(parent, "/notifications")).results;
  check(alerts.some((n) => n.kind === "device.new_login"), "no alert to the parent");
});

await browser.close();
const passed = results.filter((r) => r[0] === "pass").length;
console.log(`\n${passed}/${results.length} journeys passed`);
if (slow.length) console.log(`slow or refused requests:\n${slow.slice(0, 40).join("\n")}`);
console.log(problems.length ? `page errors:\n${[...new Set(problems)].join("\n")}` : "no page errors");
process.exit(passed === results.length ? 0 : 1);
