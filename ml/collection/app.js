"use strict";
const $ = (id) => document.getElementById(id);

const urlParams = new URLSearchParams(location.search);
const CONFIG = Object.assign(
  {
    retentionMonths: Number(urlParams.get("retention")) || 24,
    deletionContact: urlParams.get("contact") || localStorage.getItem("credo_deletion_contact") || "privacy@credo.tn",
  },
  window.CREDO_COLLECTION_CONFIG || {},
);

const I18N = {
  fr: {
    dir: "ltr",
    toggleBtn: "العربية (تونسية)",
    subtitle: "Collecte STT",
    sec1_title: "1. Consentement & Profil anonyme",
    legal: (months, contact) =>
      `Vos enregistrements vocaux servent uniquement à entraîner la reconnaissance vocale (STT) en derja tunisien pour CreDo. Aucun compte, aucun nom réel et aucun numéro de téléphone ne sont collectés. Un identifiant aléatoire est généré localement. Durée de conservation maximale : ${months} mois après la fin de la campagne d'entraînement. Vous pouvez effacer vos données localement à tout moment ou demander la suppression des exports transmis en contactant : ${contact} (avec votre ID anonyme).`,
    contact_cfg_label: "Contact pour demande de suppression (configurable)",
    consent_check: (months, contact) =>
      `J'accepte librement l'enregistrement de ma voix pour l'entraînement STT CreDo, sa conservation jusqu'à ${months} mois maximum, et j'ai noté le contact (${contact}) pour demander la suppression de mes données.`,
    lbl_speaker: "ID locuteur anonyme",
    btn_regen: "Nouvel ID",
    lbl_region: "Région",
    lbl_age: "Tranche d'âge",
    lbl_gender: "Genre",
    lbl_condition: "Condition acoustique (double condition)",
    lbl_mode: "Mode de collecte",
    lbl_free_note: "Transcription approximative (optionnel en parole libre, sans nom réel ni tél.)",
    free_note_ph: "Ce que vous avez dit en vos mots…",
    gender_f: "Femme",
    gender_m: "Homme",
    gender_np: "Préfère ne pas dire",
    cond_calm: "Calme (intérieur silencieux)",
    cond_street: "Bruit — Rue",
    cond_cafe: "Bruit — Café",
    cond_car: "Bruit — Voiture",
    mode_all: "Tout (phrases lues + parole libre)",
    mode_read: "Phrases à lire uniquement",
    mode_free: "Parole libre (scénarios) uniquement",
    mode_pill_free: "Parole libre (scénario)",
    mode_pill_read: "Lecture",
    free_sub: "Formule cette demande avec tes propres mots en derja / français.",
    btn_rec: "Enregistrer",
    btn_stop: "Arrêter",
    btn_redo: "Refaire",
    btn_save: "Valider & Suivant",
    btn_prev: "← Précédent",
    btn_next: "Passer →",
    btn_export: "Exporter WAV 16 kHz + CSV (.zip)",
    btn_wipe: "Supprimer toutes mes données",
    status_ready: "Prêt",
    status_ready_rec: "Prêt à enregistrer.",
    status_recording: "Enregistrement en cours… parlez clairement.",
    status_saved: "Enregistrement sauvegardé localement. Phrase suivante prête.",
    status_wiped: "Toutes les données locales ont été supprimées.",
    status_redo: "Prêt à réenregistrer.",
    confirm_wipe: "Supprimer définitivement tous les enregistrements stockés dans ce navigateur ?",
    progress: (n) => `${n} enregistré${n > 1 ? "s" : ""}`,
  },
  ar: {
    dir: "rtl",
    toggleBtn: "Français",
    subtitle: "تجميع الصوت بالدارجة",
    sec1_title: "1. الموافقة والملف المجهول",
    legal: (months, contact) =>
      `تسجيلاتك الصوتية تستعمل كان باش نحسنو فهم الدارجة التونسية (STT) في CreDo. ما نلمّوش حتى اسم حقيقي، لا رقم تليفون، ولا حساب شخصي. يتصنع معرف عشوائي في متصفحك. مدة الاحتفاظ بالمعطيات: ${months} شهر كحد أقصى بعد نهاية مرحلة التدريب. تنجم تفسّخ تسجيلاتك من هنا في أي وقت ولا تطلب فسخ النسخ المبعوثة عبر التواصل مع: ${contact} (مع إرسال معرف المتحدث المجهول متاعك).`,
    contact_cfg_label: "جهة الاتصال لطلب الفسخ (قابل للتعديل)",
    consent_check: (months, contact) =>
      `نوافق بحرية على تسجيل صوتي لتحسين STT في CreDo، والاحتفاظ بيه لمدة أقصاها ${months} شهر، وعندي علم بجهة الاتصال (${contact}) باش نطلب الفسخ وقت ما نحب.`,
    lbl_speaker: "معرف المتحدث المجهول",
    btn_regen: "معرف جديد",
    lbl_region: "الجهة",
    lbl_age: "الفئة العمرية",
    lbl_gender: "الجنس",
    lbl_condition: "الظروف الصوتية (هادئ / ضجيج)",
    lbl_mode: "وضع التسجيل",
    lbl_free_note: "شنوة قلت تقريبا (اختياري في الكلام الحر، بلاش أسماء حقيقية ولا أرقام تليفون)",
    free_note_ph: "اكتب الجملة بكلماتك…",
    gender_f: "امرأة",
    gender_m: "رجل",
    gender_np: "نفضل ما نقولش",
    cond_calm: "هادئ (بلاصة ساكتة)",
    cond_street: "ضجيج — الشارع",
    cond_cafe: "ضجيج — القهوة",
    cond_car: "ضجيج — الكرهبة",
    mode_all: "الكل (جمل للقراءة + كلام حر)",
    mode_read: "جمل للقراءة فقط",
    mode_free: "كلام حر (سيناريوهات) فقط",
    mode_pill_free: "كلام حر (سيناريو)",
    mode_pill_read: "قراءة",
    free_sub: "عبّر على الطلب هذا بكلماتك بالدارجة التونسية أو بالفرنساوي.",
    btn_rec: "سجّل",
    btn_stop: "وقّف",
    btn_redo: "أعد التسجيل",
    btn_save: "ثبّت وكمل",
    btn_prev: "السابق →",
    btn_next: "← تعدّى",
    btn_export: "نزّل WAV 16 kHz + CSV (.zip)",
    btn_wipe: "فسّخ معطياتي الكل",
    status_ready: "جاهز",
    status_ready_rec: "جاهز للتسجيل.",
    status_recording: "التسجيل شغّال… احكي بوضوح.",
    status_saved: "تخزّن التسجيل محلياً. الجملة الجاية جاهزة.",
    status_wiped: "تفسخت المعطيات المحلية الكل.",
    status_redo: "جاهز لإعادة التسجيل.",
    confirm_wipe: "تحب تفسّخ التسجيلات الكل المخزنة في المتصفح هذا نهائياً؟",
    progress: (n) => `${n} مسجّل`,
  },
};

let lang = localStorage.getItem("credo_lang") === "ar" ? "ar" : "fr";
let allPrompts = [];
let filteredPrompts = [];
let idx = 0;
let mediaRecorder = null;
let chunks = [];
let recording = false;
let currentWavBlob = null;
let currentDurationSec = 0;
let savedItems = [];
let statusKey = "status_ready";

const DB_NAME = "credo_stt_collection_v1";
const STORE = "recordings";

function t() { return I18N[lang]; }

function setStatusByKey(key) {
  statusKey = key;
  $("rec-status").textContent = t()[key];
}

function applyLanguage() {
  const d = t();
  document.documentElement.lang = lang;
  document.documentElement.dir = d.dir;
  $("btn-lang").textContent = d.toggleBtn;
  for (const el of document.querySelectorAll("[data-i18n]")) {
    const k = el.getAttribute("data-i18n");
    if (d[k]) el.textContent = d[k];
  }
  for (const el of document.querySelectorAll("[data-i18n-opt]")) {
    const k = el.getAttribute("data-i18n-opt");
    if (d[k]) el.textContent = d[k];
  }
  const contact = $("deletion-contact-cfg").value.trim() || CONFIG.deletionContact;
  $("legal-text").textContent = d.legal(CONFIG.retentionMonths, contact);
  $("consent-label-text").textContent = d.consent_check(CONFIG.retentionMonths, contact);
  $("free-note").placeholder = d.free_note_ph;
  $("btn-rec").textContent = recording ? d.btn_stop : d.btn_rec;
  $("btn-redo").textContent = d.btn_redo;
  $("btn-save").textContent = d.btn_save;
  $("btn-prev").textContent = d.btn_prev;
  $("btn-next").textContent = d.btn_next;
  $("btn-export").textContent = d.btn_export;
  $("btn-wipe").textContent = d.btn_wipe;
  if (statusKey && d[statusKey]) $("rec-status").textContent = d[statusKey];
  updateProgress();
  if (filteredPrompts.length) renderPrompt(true);
}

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
  setStatusByKey("status_wiped");
  updateProgress();
}

function updateProgress() {
  $("progress").textContent = t().progress(savedItems.length);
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

function renderPrompt(keepRecording = false) {
  const p = filteredPrompts[idx];
  if (!p) return;
  const d = t();
  $("p-id").textContent = `${p.id} (${idx + 1}/${filteredPrompts.length})`;
  $("p-mode").textContent = p.mode === "free" ? d.mode_pill_free : d.mode_pill_read;
  $("p-intent").textContent = p.intention;
  if (p.mode === "free") {
    $("p-main").textContent = p.scenario;
    $("p-sub").textContent = d.free_sub;
    $("free-note-wrap").hidden = false;
    if (!keepRecording) $("free-note").value = "";
  } else {
    $("p-main").textContent = lang === "ar" && p.arabe ? p.arabe : p.derja_romanise;
    $("p-sub").textContent = lang === "ar" ? p.derja_romanise : p.arabe;
    $("free-note-wrap").hidden = true;
  }
  if (!keepRecording) {
    currentWavBlob = null;
    $("player").hidden = true;
    $("btn-redo").disabled = true;
    $("btn-save").disabled = true;
  }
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

$("btn-lang").onclick = () => {
  lang = lang === "fr" ? "ar" : "fr";
  localStorage.setItem("credo_lang", lang);
  applyLanguage();
};

$("deletion-contact-cfg").oninput = () => {
  const val = $("deletion-contact-cfg").value.trim();
  localStorage.setItem("credo_deletion_contact", val || CONFIG.deletionContact);
  applyLanguage();
};

$("consent").onchange = () => {
  const ok = $("consent").checked;
  $("btn-rec").disabled = !ok;
  setStatusByKey(ok ? "status_ready_rec" : "status_ready");
};
$("regen-id").onclick = () => {
  $("speaker-id").value = randomSpeakerId();
  localStorage.setItem("credo_speaker_id", $("speaker-id").value);
};
$("mode-filter").onchange = applyFilter;
$("btn-prev").onclick = () => { idx = (idx - 1 + filteredPrompts.length) % filteredPrompts.length; renderPrompt(); };
$("btn-next").onclick = () => { idx = (idx + 1) % filteredPrompts.length; renderPrompt(); };

$("btn-rec").onclick = async () => {
  if (!$("consent").checked) return;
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
        statusKey = "";
        $("rec-status").textContent = lang === "ar"
          ? `تم التسجيل (${durationSec.toFixed(1)} ث، WAV 16 kHz). اسمع أو ثبّت.`
          : `Enregistré (${durationSec.toFixed(1)} s, WAV 16 kHz mono). Écoutez ou validez.`;
      };
      mediaRecorder.start();
      recording = true;
      $("btn-rec").textContent = t().btn_stop;
      $("btn-rec").classList.add("recording");
      setStatusByKey("status_recording");
    } catch (e) {
      statusKey = "";
      $("rec-status").textContent = (lang === "ar" ? "الميكروفون غير متاح: " : "Micro inaccessible (HTTPS ou localhost requis) : ") + e.message;
    }
  } else {
    mediaRecorder.stop();
    recording = false;
    $("btn-rec").textContent = t().btn_rec;
    $("btn-rec").classList.remove("recording");
  }
};

$("btn-redo").onclick = () => {
  currentWavBlob = null;
  $("player").hidden = true;
  $("btn-redo").disabled = true;
  $("btn-save").disabled = true;
  setStatusByKey("status_redo");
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
    deletion_contact: $("deletion-contact-cfg").value.trim() || CONFIG.deletionContact,
    retention_months: CONFIG.retentionMonths,
    wav_bytes: wavBytes,
  });
  idx = (idx + 1) % filteredPrompts.length;
  renderPrompt();
  setStatusByKey("status_saved");
};

$("btn-wipe").onclick = () => {
  if (confirm(t().confirm_wipe)) {
    clearAllData();
  }
};

$("btn-export").onclick = () => {
  if (!savedItems.length) return;
  const headers = [
    "recording_id", "speaker_id", "prompt_id", "mode", "condition", "region", "age_group", "gender",
    "transcript_romanized", "transcript_arabic", "intention", "expected_amount_millimes",
    "duration_sec", "wav_filename", "consent_timestamp", "deletion_contact", "retention_months",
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

$("deletion-contact-cfg").value = CONFIG.deletionContact;
$("speaker-id").value = localStorage.getItem("credo_speaker_id") || randomSpeakerId();
localStorage.setItem("credo_speaker_id", $("speaker-id").value);
applyLanguage();
loadPrompts();
loadSaved();
