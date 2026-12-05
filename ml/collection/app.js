"use strict";
const $ = (id) => document.getElementById(id);

let allPrompts = [];
let filteredPrompts = [];
let idx = 0;
let mediaRecorder = null;
let chunks = [];
let recording = false;
let currentWavBlob = null;
let currentDurationSec = 0;
let savedItems = [];

const DB_NAME = "credo_stt_collection_v1";
const STORE = "recordings";

function randomSpeakerId() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return "spk_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "recording_id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadSaved() {
  try {
    const db = await openDb();
    savedItems = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch { savedItems = []; }
  updateProgress();
}

async function putSaved(item) {
  savedItems.push(item);
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(item);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* fallback mémoire */ }
  updateProgress();
}

async function clearAllData() {
  savedItems = [];
  currentWavBlob = null;
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).clear();
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
  $("speaker-id").value = randomSpeakerId();
  localStorage.setItem("credo_speaker_id", $("speaker-id").value);
  $("player").hidden = true;
  $("player").src = "";
  $("btn-redo").disabled = true;
  $("btn-save").disabled = true;
  $("rec-status").textContent = "Toutes les données locales ont été supprimées.";
  updateProgress();
}

function updateProgress() {
  $("progress").textContent = `${savedItems.length} enregistré${savedItems.length > 1 ? "s" : ""}`;
  $("btn-export").disabled = savedItems.length === 0;
}

function parseCsvLine(line) {
  const out = [];
  let cur = "", inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (c === "," && !inQ) { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

async function loadPrompts() {
  const res = await fetch("prompts.csv");
  const txt = await res.text();
  const lines = txt.trim().split(/\r?\n/).slice(1);
  allPrompts = lines.map((l) => {
    const [id, derja_romanise, arabe, intention, montant_attendu_millimes, mode, scenario] = parseCsvLine(l);
    return { id, derja_romanise, arabe, intention, montant_attendu_millimes, mode: mode || "read", scenario: scenario || "" };
  });
  applyFilter();
}

function applyFilter() {
  const f = $("mode-filter").value;
  filteredPrompts = f === "all" ? allPrompts : allPrompts.filter((p) => p.mode === f);
  idx = 0;
  renderPrompt();
}

function renderPrompt() {
  const p = filteredPrompts[idx];
  if (!p) return;
  $("p-id").textContent = `${p.id} (${idx + 1}/${filteredPrompts.length})`;
  $("p-mode").textContent = p.mode === "free" ? "Parole libre (scénario)" : "Lecture";
  $("p-intent").textContent = p.intention;
  if (p.mode === "free") {
    $("p-main").textContent = p.scenario;
    $("p-sub").textContent = "Formule cette demande avec tes propres mots en derja / français.";
    $("free-note-wrap").hidden = false;
    $("free-note").value = "";
  } else {
    $("p-main").textContent = p.derja_romanise;
    $("p-sub").textContent = p.arabe;
    $("free-note-wrap").hidden = true;
  }
  currentWavBlob = null;
  $("player").hidden = true;
  $("btn-redo").disabled = true;
  $("btn-save").disabled = true;
}

// ---------- Encodage WAV 16 kHz mono PCM16 ----------
async function blobToWav16kMono(blob) {
  const arr = await blob.arrayBuffer();
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(arr);
    const targetRate = 16000;
    const len = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const off = new OfflineAudioContext(1, len, targetRate);
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start(0);
    const rendered = await off.startRendering();
    const samples = rendered.getChannelData(0);
    const buf = new ArrayBuffer(44 + samples.length * 2);
    const v = new DataView(buf);
    const writeStr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    writeStr(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); writeStr(8, "WAVE"); writeStr(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, targetRate, true); v.setUint32(28, targetRate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    writeStr(36, "data"); v.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return { wav: new Blob([buf], { type: "audio/wav" }), durationSec: Number(rendered.duration.toFixed(3)) };
  } finally { await ctx.close(); }
}

// ---------- Mini générateur ZIP (STORE sans dépendance) ----------
const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function buildZip(files) {
  const enc = new TextEncoder();
  const locals = [], centrals = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = f.data;
    const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(8, 0, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, name.length, true);
    locals.push(new Uint8Array(lh.buffer), name, data);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true);
    cd.setUint32(16, crc, true); cd.setUint32(20, data.length, true); cd.setUint32(24, data.length, true);
    cd.setUint16(28, name.length, true); cd.setUint32(42, offset, true);
    centrals.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = centrals.reduce((s, a) => s + a.length, 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, files.length, true); eocd.setUint16(10, files.length, true);
  eocd.setUint32(12, cdSize, true); eocd.setUint32(16, offset, true);
  return new Blob([...locals, ...centrals, new Uint8Array(eocd.buffer)], { type: "application/zip" });
}

function csvCell(v) {
  const s = String(v ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

$("consent").onchange = () => {
  const ok = $("consent").checked;
  $("btn-rec").disabled = !ok;
  $("rec-status").textContent = ok ? "Prêt à enregistrer." : "Cochez le consentement pour activer le micro.";
};
$("regen-id").onclick = () => {
  $("speaker-id").value = randomSpeakerId();
  localStorage.setItem("credo_speaker_id", $("speaker-id").value);
};
$("mode-filter").onchange = applyFilter;
$("btn-prev").onclick = () => { idx = (idx - 1 + filteredPrompts.length) % filteredPrompts.length; renderPrompt(); };
$("btn-next").onclick = () => { idx = (idx + 1) % filteredPrompts.length; renderPrompt(); };

$("btn-rec").onclick = async () => {
  if (!recording) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      chunks = [];
      mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const raw = new Blob(chunks, { type: mediaRecorder.mimeType || "audio/webm" });
        const { wav, durationSec } = await blobToWav16kMono(raw);
        currentWavBlob = wav;
        currentDurationSec = durationSec;
        $("player").src = URL.createObjectURL(wav);
        $("player").hidden = false;
        $("btn-redo").disabled = false;
        $("btn-save").disabled = false;
        $("rec-status").textContent = `Enregistré (${durationSec.toFixed(1)} s, WAV 16 kHz mono). Écoutez ou validez.`;
      };
      mediaRecorder.start();
      recording = true;
      $("btn-rec").textContent = "Arrêter";
      $("btn-rec").classList.add("recording");
      $("rec-status").textContent = "Enregistrement en cours… parlez clairement.";
    } catch (e) {
      $("rec-status").textContent = "Micro inaccessible (HTTPS ou localhost requis) : " + e.message;
    }
  } else {
    mediaRecorder.stop();
    recording = false;
    $("btn-rec").textContent = "Enregistrer";
    $("btn-rec").classList.remove("recording");
  }
};

$("btn-redo").onclick = () => {
  currentWavBlob = null;
  $("player").hidden = true;
  $("btn-redo").disabled = true;
  $("btn-save").disabled = true;
  $("rec-status").textContent = "Prêt à réenregistrer.";
};

$("btn-save").onclick = async () => {
  if (!currentWavBlob || !$("consent").checked) return;
  const p = filteredPrompts[idx];
  const recId = `${$("speaker-id").value}_${p.id}_${Date.now()}`;
  const wavBytes = new Uint8Array(await currentWavBlob.arrayBuffer());
  await putSaved({
    recording_id: recId,
    speaker_id: $("speaker-id").value,
    prompt_id: p.id,
    mode: p.mode,
    condition: $("condition").value,
    region: $("region").value,
    age_group: $("age-group").value,
    gender: $("gender").value,
    transcript_romanized: p.mode === "free" ? $("free-note").value.trim() : p.derja_romanise,
    transcript_arabic: p.arabe,
    intention: p.intention,
    expected_amount_millimes: p.montant_attendu_millimes,
    duration_sec: currentDurationSec,
    wav_filename: `audio/${recId}.wav`,
    consent_timestamp: new Date().toISOString(),
    wav_bytes: wavBytes,
  });
  idx = (idx + 1) % filteredPrompts.length;
  renderPrompt();
  $("rec-status").textContent = "Enregistrement sauvegardé localement. Phrase suivante prête.";
};

$("btn-wipe").onclick = () => {
  if (confirm("Supprimer définitivement tous les enregistrements stockés dans ce navigateur ?")) {
    clearAllData();
  }
};

$("btn-export").onclick = () => {
  if (!savedItems.length) return;
  const headers = [
    "recording_id", "speaker_id", "prompt_id", "mode", "condition", "region", "age_group", "gender",
    "transcript_romanized", "transcript_arabic", "intention", "expected_amount_millimes",
    "duration_sec", "wav_filename", "consent_timestamp",
  ];
  const csvLines = [headers.join(",")];
  const files = [];
  for (const item of savedItems) {
    csvLines.push(headers.map((h) => csvCell(item[h])).join(","));
    files.push({ name: item.wav_filename, data: new Uint8Array(item.wav_bytes) });
  }
  files.unshift({ name: "metadata.csv", data: new TextEncoder().encode(csvLines.join("\n")) });
  const zipBlob = buildZip(files);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(zipBlob);
  a.download = `credo_stt_${$("speaker-id").value}.zip`;
  a.click();
};

$("speaker-id").value = localStorage.getItem("credo_speaker_id") || randomSpeakerId();
localStorage.setItem("credo_speaker_id", $("speaker-id").value);
loadPrompts();
loadSaved();
