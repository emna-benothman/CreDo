/**
 * Renders the 3D stage in headless Edge for each body style and a few tints, and saves pictures.
 * Needs only a backend that serves /avatar/stage (no data is read or written).
 *   API=http://localhost:8021 SHOTS=<folder> node stage_shots.mjs
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const API = process.env.API ?? "http://localhost:8021";
const SHOTS = process.env.SHOTS ?? "shots";
mkdirSync(SHOTS, { recursive: true });
const looks = {
  feminine: { base: "mpfb_f1", skin: "s2", hair: "h_dark", eyes: "e_deep", outfit: "o_navy", glasses: "none" },
  masculine: { base: "mpfb_m1", skin: "s4", hair: "h_black", eyes: "e_deep", outfit: "o_charcoal", glasses: "round" },
  neutral: { base: "mpfb_n1", skin: "s0", hair: "h_auburn", eyes: "e_green", outfit: "o_teal", glasses: "none" },
};
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
for (const [name, look] of Object.entries(looks)) {
  const page = await browser.newPage({ viewport: { width: 360, height: 420 } });
  const problems = [];
  page.on("pageerror", (e) => problems.push(String(e)));
  await page.goto(`${API}/avatar/stage`);
  await page.waitForFunction(() => window.credoStage && document.querySelector("#note")?.textContent === "", null, { timeout: 120_000 }).catch(() => {});
  await page.waitForTimeout(4000);
  await page.evaluate((appearance) => window.postMessage(JSON.stringify({ v: 1, type: "load", appearance }), "*"), look);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  // The same look from the side, to check the hair against the skull.
  await page.evaluate(() => { const { head } = window.credoStage.debug(); head.setView("head", { cameraRotateY: -1.1 }); });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/${name}_side.png` });
  console.log(name, problems.length ? problems : "no page errors");
  await page.close();
}
await browser.close();
