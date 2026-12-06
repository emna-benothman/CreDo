/**
 * Browser journey of the voice assistant screen against the real backend and a scripted voice service
 * (see voice_bridge_check.mts --serve). Headless Edge on the web build; no real microphone or iPhone.
 *
 * env: WEB (default http://localhost:8095), API (http://localhost:8020), PASSWORD, SHOTS
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const WEB = process.env.WEB ?? "http://localhost:8095";
const API = (process.env.API ?? "http://localhost:8020") + "/api/v1";
const SHOTS = process.env.SHOTS ?? "shots";
mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const button = (page, name) => page.getByRole("button", { name, exact: true }).filter({ visible: true }).last();
const field = (page, name) => page.getByLabel(name, { exact: true }).filter({ visible: true }).last();
const text = (page, pattern) => page.getByText(pattern).filter({ visible: true }).last();

const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await (await browser.newContext({ viewport: { width: 420, height: 900 } })).newPage();
page.setDefaultTimeout(30_000);
const problems = [], sockets = [];
page.on("pageerror", (e) => problems.push(e.message));
page.on("websocket", (ws) => { sockets.push(ws.url()); });
const results = [];
async function journey(name, run) {
  try { results.push(["pass", name, (await run()) ?? ""]); }
  catch (e) { results.push(["FAIL", name, String(e.message).split("\n")[0]]); await page.screenshot({ path: `${SHOTS}/voice-fail-${results.length}.png` }).catch(() => {}); }
  console.log(results.at(-1).join(" · "));
}
const api = (path, method = "GET", body) => page.evaluate(async ([url, method, body]) => {
  const r = await fetch(url, { method, headers: { Authorization: `Bearer ${localStorage.getItem("credo.access")}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return r.status === 204 ? null : r.json();
}, [API + path, method, body]);
const ask = async (message) => { await field(page, "Votre demande").fill(message); await button(page, "Envoyer la demande").click(); };

await page.goto(WEB);
await journey("parent signs in", async () => {
  await button(page, "J’ai déjà un compte parent").click();
  await field(page, "Téléphone ou e-mail").fill("20 000 001");
  await field(page, "Mot de passe").fill(process.env.PASSWORD);
  await button(page, "Me connecter").click();
  await text(page, "Mon solde fictif").waitFor();
});

await journey("the online assistant is explained and must be accepted before the voice service is used", async () => {
  await page.getByRole("tab", { name: "CreDo", exact: true }).filter({ visible: true }).last().click();
  await ask("9adeh 3andi fil solde ?");
  await text(page, "L’assistant en ligne").waitFor();
  await page.screenshot({ path: `${SHOTS}/voice-consent.png` });
  await button(page, "J’accepte").click();
});

await journey("a typed question is answered by the voice service, over the WebSocket", async () => {
  await ask("9adeh 3andi fil solde ?");
  await text(page, "ok").waitFor();
  if (!sockets.some((u) => u.includes(":3020/voice"))) throw new Error("no WebSocket to the voice service: " + sockets.join());
  await page.screenshot({ path: `${SHOTS}/voice-answer.png` });
});

await journey("a transfer is prepared by the service, shown as the backend's card, and moves no money", async () => {
  const before = (await api("/accounts")).results.find((a) => a.owner === "Adam").balance_millimes;
  await ask("envoie 5 dinars à Adam");
  await text(page, "À confirmer").waitFor();
  await page.screenshot({ path: `${SHOTS}/voice-proposal.png` });
  const after = (await api("/accounts")).results.find((a) => a.owner === "Adam").balance_millimes;
  if (after !== before) throw new Error(`money moved before confirmation: ${before} -> ${after}`);
});

await journey("confirming it on the device executes it once", async () => {
  const before = (await api("/accounts")).results.find((a) => a.owner === "Adam").balance_millimes;
  await button(page, "Confirmer sur cet appareil").click();
  await text(page, /Mabrouk/).waitFor(); // announced by the voice service, which first checked with the backend that it is done
  const after = (await api("/accounts")).results.find((a) => a.owner === "Adam").balance_millimes;
  if (after !== before + 5000) throw new Error(`balance ${before} -> ${after}`);
});

await browser.close();
if (problems.length) console.log("page errors:", [...new Set(problems)].slice(0, 5));
process.exit(results.some((r) => r[0] === "FAIL") ? 1 : 0);
