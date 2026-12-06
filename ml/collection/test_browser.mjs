#!/usr/bin/env node
/**
 * Test automatisé navigateur (Edge headless + CDP + fake mic) pour ml/collection/.
 * Vérifie :
 * 1. État initial neutre ("Prêt") et enregistrement bloqué sans consentement.
 * 2. Case cochée -> enregistrement réel (fake mic), sauvegarde IndexedDB, export ZIP non vide (PK + metadata.csv + .wav).
 * 3. Suppression ("Supprimer toutes mes données") -> vide réellement IndexedDB (vérifié après rechargement).
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = fileURLToPath(new URL(".", import.meta.url));
const EDGE_PATHS = [
  process.env.BROWSER_BIN,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].filter(Boolean);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
};

function findBrowser() {
  for (const p of EDGE_PATHS) {
    try { readFileSync(p, { flag: "r" }); return p; } catch {}
  }
  throw new Error("Aucun navigateur Chromium/Edge trouvé. Définir BROWSER_BIN.");
}

async function createCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message));
      else resolve(m.result);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result?.value;
  };
  return { send, evalJs, close: () => ws.close() };
}

async function main() {
  const browserBin = findBrowser();
  const srv = createServer((req, res) => {
    const clean = (req.url || "/").split("?")[0];
    const rel = clean === "/" ? "index.html" : clean.replace(/^\/+/, "");
    const target = resolve(DIR, rel);
    if (!target.startsWith(resolve(DIR))) { res.writeHead(403).end(); return; }
    try {
      const data = readFileSync(target);
      res.writeHead(200, { "content-type": MIME[extname(target)] || "application/octet-stream" });
      res.end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;
  const baseUrl = `http://127.0.0.1:${port}/`;

  const userData = mkdtempSync(join(tmpdir(), "credo-col-test-"));
  const proc = spawn(browserBin, [
    "--headless=new",
    "--disable-gpu",
    "--remote-debugging-port=0",
    `--user-data-dir=${userData}`,
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--no-first-run",
    baseUrl,
  ], { stdio: ["ignore", "pipe", "pipe"] });

  let cdp = null;
  try {
    const wsUrl = await new Promise((resolveWs, rejectWs) => {
      const timer = setTimeout(() => rejectWs(new Error("Timeout démarrage DevTools Edge")), 10000);
      const onData = (chunk) => {
        const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(chunk.toString());
        if (m) { clearTimeout(timer); resolveWs(m[1]); }
      };
      proc.stderr.on("data", onData);
      proc.stdout.on("data", onData);
    });

    const targets = await (await fetch(wsUrl.replace(/^ws:/, "http:").replace(/\/devtools\/browser\/.*/, "/json/list"))).json();
    const pageTarget = targets.find((t) => t.type === "page");
    assert(pageTarget?.webSocketDebuggerUrl, "Onglet page introuvable");
    cdp = await createCdp(pageTarget.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");

    // Attendre chargement prompts.csv
    for (let i = 0; i < 30; i++) {
      const txt = await cdp.evalJs("document.getElementById('p-main')?.textContent");
      if (txt && txt !== "Chargement…") break;
      await new Promise((r) => setTimeout(r, 100));
    }

    // 1. État initial neutre & blocage sans consentement
    const init = await cdp.evalJs(`({
      status: document.getElementById('rec-status').textContent,
      consent: document.getElementById('consent').checked,
      recDisabled: document.getElementById('btn-rec').disabled,
      exportDisabled: document.getElementById('btn-export').disabled
    })`);
    assert.equal(init.status, "Prêt");
    assert.equal(init.consent, false);
    assert.equal(init.recDisabled, true);
    assert.equal(init.exportDisabled, true);

    // Tentative de clic forcé sans consentement : ne doit rien enregistrer
    await cdp.evalJs("document.getElementById('btn-rec').onclick()");
    assert.equal(await cdp.evalJs("document.getElementById('rec-status').textContent"), "Prêt");

    // 2. Cocher consentement -> enregistrer -> sauvegarder -> vérifier export non vide
    await cdp.evalJs(`(() => {
      const c = document.getElementById('consent');
      c.checked = true;
      c.dispatchEvent(new Event('change'));
    })()`);
    assert.equal(await cdp.evalJs("document.getElementById('btn-rec').disabled"), false);
    assert.equal(await cdp.evalJs("document.getElementById('rec-status').textContent"), "Prêt à enregistrer.");

    await cdp.evalJs("document.getElementById('btn-rec').click()");
    await new Promise((r) => setTimeout(r, 700));
    await cdp.evalJs("document.getElementById('btn-rec').click()");

    for (let i = 0; i < 30; i++) {
      const saveDis = await cdp.evalJs("document.getElementById('btn-save').disabled");
      if (saveDis === false) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(await cdp.evalJs("document.getElementById('btn-save').disabled"), false);

    await cdp.evalJs("document.getElementById('btn-save').click()");
    for (let i = 0; i < 30; i++) {
      const prog = await cdp.evalJs("document.getElementById('progress').textContent");
      if (prog.startsWith("1 ")) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(await cdp.evalJs("document.getElementById('btn-export').disabled"), false);

    // Vérifier le ZIP produit lors du clic export (intercepte URL.createObjectURL)
    const exportInfo = await cdp.evalJs(`(async () => {
      let capturedBlob = null;
      const orig = URL.createObjectURL;
      URL.createObjectURL = (b) => { capturedBlob = b; return orig.call(URL, b); };
      document.getElementById('btn-export').click();
      URL.createObjectURL = orig;
      if (!capturedBlob) return null;
      const bytes = new Uint8Array(await capturedBlob.arrayBuffer());
      const ascii = new TextDecoder('latin1').decode(bytes);
      return {
        size: bytes.length,
        isZip: bytes[0] === 0x50 && bytes[1] === 0x4b,
        hasCsv: ascii.includes('metadata.csv'),
        hasWav: ascii.includes('.wav') && ascii.includes('RIFF'),
      };
    })()`);
    assert(exportInfo && exportInfo.isZip && exportInfo.size > 1000 && exportInfo.hasCsv && exportInfo.hasWav,
      `Export ZIP invalide: ${JSON.stringify(exportInfo)}`);

    const countBeforeWipe = await cdp.evalJs(`new Promise((res, rej) => {
      const r = indexedDB.open('credo_stt_collection_v1', 1);
      r.onsuccess = () => {
        const q = r.result.transaction('recordings', 'readonly').objectStore('recordings').count();
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      };
    })`);
    assert.equal(countBeforeWipe, 1);

    // 3. Suppression réelle + vérification IndexedDB après rechargement
    await cdp.evalJs("window.confirm = () => true; document.getElementById('btn-wipe').click();");
    for (let i = 0; i < 30; i++) {
      const st = await cdp.evalJs("document.getElementById('rec-status').textContent");
      if (st.includes("supprimées")) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(await cdp.evalJs("document.getElementById('rec-status').textContent"), "Toutes les données locales ont été supprimées.");
    assert.equal(await cdp.evalJs("document.getElementById('btn-export').disabled"), true);

    const countAfterWipe = await cdp.evalJs(`new Promise((res, rej) => {
      const r = indexedDB.open('credo_stt_collection_v1', 1);
      r.onsuccess = () => {
        const q = r.result.transaction('recordings', 'readonly').objectStore('recordings').count();
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      };
    })`);
    assert.equal(countAfterWipe, 0);

    // Recharger la page et vérifier état neutre et stockage vide
    await cdp.send("Page.reload", { ignoreCache: true });
    for (let i = 0; i < 30; i++) {
      const txt = await cdp.evalJs("document.getElementById('p-main')?.textContent");
      if (txt && txt !== "Chargement…") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(await cdp.evalJs("document.getElementById('rec-status').textContent"), "Prêt");
    assert.equal(await cdp.evalJs("document.getElementById('progress').textContent"), "0 enregistré");

    console.log(JSON.stringify({
      ok: true,
      consentBlockedVerified: true,
      recordingSavedToIndexedDB: countBeforeWipe,
      exportZip: exportInfo,
      indexedDbCountAfterWipe: countAfterWipe,
      reloadedNeutralStatus: "Prêt",
    }, null, 2));
  } finally {
    if (cdp) cdp.close();
    proc.kill();
    srv.close();
    try { rmSync(userData, { recursive: true, force: true }); } catch {}
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
