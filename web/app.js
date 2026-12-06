"use strict";
const $ = (id) => document.getElementById(id);
const COLORS = { IDLE: "#5b8cff", LISTENING: "#2fd39a", PROCESSING: "#ffb454", SPEAKING: "#b07bff" };
const LABELS = { IDLE: "Je t'écoute…", LISTENING: "Je t'écoute", PROCESSING: "Je réfléchis…", SPEAKING: "CreDo parle" };

let token = null, ws = null, vadInst = null, state = "IDLE", level = 0, active = false;
let pendingOp = null, idemKey = null, countdown = null;
// Tours : le serveur numérote chaque tour. respondingTurn = tour dont la réponse est en cours/à l'écran.
let respondingTurn = 0, droppedUpTo = 0, partialsEnabled = false;
let serverTts = false; // le serveur envoie l'audio (Gemini / ElevenLabs)
const BARGE_IN_MS = 700; let bargeTimer = null;
const audioQueue = []; let currentAudio = null;
window.__timings = []; // mesures de latence par tour (voir console)

function setState(s) { state = s; if (active) $("status").textContent = LABELS[s]; }
function addMsg(text, me) {
  const d = document.createElement("div"); d.className = "msg" + (me ? " me" : ""); d.textContent = text; d.dir = "auto";
  $("log").appendChild(d); d.scrollIntoView({ block: "end" });
}
const fmtDT = (m) => `${Math.floor(m / 1000)},${String(m % 1000).padStart(3, "0")} DT`;

// ---------- parole ----------
const isSpeaking = () => !!currentAudio || audioQueue.length > 0 || ("speechSynthesis" in window && speechSynthesis.speaking);
function stopSpeaking() {
  audioQueue.length = 0;
  if (currentAudio) { currentAudio.onended = null; currentAudio.pause(); currentAudio = null; }
  if ("speechSynthesis" in window) speechSynthesis.cancel();
}
// File de lecture : les phrases arrivent une par une et sont jouées dans l'ordre, sans se couper.
function playNext() {
  if (currentAudio || audioQueue.length === 0) { if (!currentAudio && state === "SPEAKING") setState("IDLE"); return; }
  const src = audioQueue.shift();
  currentAudio = new Audio(src);
  currentAudio.onended = currentAudio.onerror = () => { currentAudio = null; playNext(); };
  setState("SPEAKING");
  currentAudio.play().catch((e) => { console.warn("CreDo : lecture audio refusée", e); currentAudio = null; playNext(); });
}
function enqueueAudio(mime, data) {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  audioQueue.push(`data:${mime};base64,${data}`);
  playNext();
}
// Voix du navigateur : arabe TUNISIEN en priorité (Edge : « Hedi » / « Reem », ar-TN), sinon une autre voix arabe.
function pickVoice(base) {
  const voices = "speechSynthesis" in window ? speechSynthesis.getVoices() : [];
  const score = (v) => (v.lang === "ar-TN" ? 4 : 0) + (/natural|online|neural/i.test(v.name) ? 1 : 0);
  return voices.filter((v) => v.lang.toLowerCase().startsWith(base)).sort((a, b) => score(b) - score(a))[0] || null;
}
if ("speechSynthesis" in window) speechSynthesis.getVoices(); // charge la liste (asynchrone dans Chrome/Edge)
const spokenDT = (m) => `${Math.floor(m / 1000)} دينار${m % 1000 ? ` و ${m % 1000} مليم` : ""}`;
let hinted = false;
function noVoiceHint() {
  if (hinted) return; hinted = true;
  addMsg("🔇 Voix arabe introuvable sur ce PC et voix serveur indisponible (quota Gemini). Ouvre CreDo dans Microsoft Edge : il a des voix tunisiennes gratuites.", false);
}
// Voix TUNISIENNE du navigateur (Edge : « Hedi » / « Reem », ar-TN) : relais quand la voix serveur n'a plus de quota.
const tunisianVoice = () => ("speechSynthesis" in window ? speechSynthesis.getVoices() : []).find((v) => v.lang === "ar-TN") || null;
let quotaHinted = false;
function quotaHint() {
  if (quotaHinted) return; quotaHinted = true;
  addMsg("🔇 La voix tunisienne (Gemini) est indisponible pour le moment (quota gratuit épuisé) et ce navigateur n'a pas de voix tunisienne : je réponds en texte en attendant. Astuce : dans Microsoft Edge, la voix tunisienne « Hedi » prend le relais.", false);
}
function speak(text) {
  setState("SPEAKING");
  const done = () => { if (state === "SPEAKING" && !isSpeaking()) setState("IDLE"); };
  if ("speechSynthesis" in window) {
    const u = new SpeechSynthesisUtterance(text);
    const arabic = /[\u0600-\u06FF]/.test(text);
    const voice = pickVoice(arabic ? "ar" : "fr");
    u.lang = voice ? voice.lang : (arabic ? "ar-TN" : "fr-FR");
    if (voice) u.voice = voice;
    if (arabic && !voice) noVoiceHint();
    u.onend = done; speechSynthesis.cancel(); speechSynthesis.speak(u);
  } else done();
}
// Barge-in : l'utilisateur reprend la parole pendant que CreDo répond.
function bargeIn() {
  const turnActive = respondingTurn > droppedUpTo && (state === "PROCESSING" || state === "SPEAKING");
  if (!isSpeaking() && !turnActive) return;
  stopSpeaking();
  if (respondingTurn > droppedUpTo) {
    droppedUpTo = respondingTurn; // on jette tout ce qui arrive encore pour ce tour (texte, audio)
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "interrupt", turn: respondingTurn }));
  }
}

// ---------- réseau ----------
async function login() {
  const r = await fetch("/dev/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: new URLSearchParams(location.search).get("user") || "u_demo" }) });
  if (!r.ok) throw new Error("login");
  token = (await r.json()).token;
}
function connect() {
  return new Promise((resolve, reject) => {
    ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/voice`);
    // Une seule voix : celle du serveur (Gemini, accent tunisien). On ne demande pas la voix du navigateur.
    ws.onopen = () => ws.send(JSON.stringify({ type: "auth", token }));
    ws.onerror = reject;
    ws.onclose = () => { $("badge").textContent = "hors ligne"; $("badge").classList.remove("on"); };
    const audioTurns = new Set(), ttsFailedTurns = new Set(), fallbackTurns = new Set(), turnTexts = new Map();
    // Voix du navigateur : quand le serveur n'a aucune voix, ou en relais (voix tunisienne seulement) si la voix serveur
    // échoue. Une seule voix par tour : jamais d'audio serveur après le relais, ni de relais après un audio serveur.
    const speakFallback = (t) => {
      if (audioTurns.has(t) || fallbackTurns.has(t) || t <= droppedUpTo || !turnTexts.has(t)) return;
      // Voix serveur en panne (quota) : relais par la voix tunisienne du navigateur, pour TOUT le tour (pas de mélange).
      if (serverTts && (!ttsFailedTurns.has(t) || !tunisianVoice())) { if (ttsFailedTurns.has(t)) quotaHint(); return; }
      fallbackTurns.add(t);
      speak(turnTexts.get(t));
    };
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      const stale = typeof m.turn === "number" && m.turn <= droppedUpTo;
      if (m.type === "ready") {
        partialsEnabled = m.partials === true;
        serverTts = m.serverTts === true;
        $("badge").textContent = "connecté"; $("badge").classList.add("on"); resolve();
      }
      else if (m.type === "state") { if (m.state === "IDLE" && isSpeaking()) return; setState(m.state); }
      else if (m.type === "partial_transcript") { if (state === "LISTENING" || state === "PROCESSING") $("live").textContent = m.text; }
      else if (m.type === "transcript") { respondingTurn = m.turn; $("live").textContent = ""; if (m.confidence !== null) addMsg(m.text, true); }
      else if (m.type === "ui_action") handleAction(m.action); // toujours affiché : reflète l'état réel du backend
      else if (stale) return;
      else if (m.type === "assistant_text") {
        addMsg(m.text, false);
        const t = m.turn;
        turnTexts.set(t, m.spoken || m.text); // on PRONONCE la version en lettres arabes, on AFFICHE l'arabizi
        if (ttsFailedTurns.has(t)) speakFallback(t);
        // Voix serveur : on lui laisse le temps de synthétiser ; la voix du navigateur ne sert que de secours.
        else setTimeout(() => speakFallback(t), serverTts ? 15000 : 350);
      }
      else if (m.type === "tts_failed") { ttsFailedTurns.add(m.turn); if (turnTexts.has(m.turn)) speakFallback(m.turn); }
      else if (m.type === "audio") { if (fallbackTurns.has(m.turn)) return; audioTurns.add(m.turn); enqueueAudio(m.mime, m.data); }
      else if (m.type === "timing") { window.__timings.push(m); console.debug("CreDo timing", m); }
      else if (m.type === "error") addMsg(m.code === "rate_limited" ? "Trop de demandes, patiente un instant." : "Erreur : " + m.code, false);
    };
  });
}

// ---------- actions UI ----------
function handleAction(a) {
  if (a.type === "navigate") addMsg(`→ Écran « ${a.screen} » (navigation à brancher sur votre routeur)`, false);
  if (a.type === "confirmation") showConfirm(a.operation);
  if (a.type === "qr") showQr(a.request);
  if (a.type === "cancelled") hideConfirm();
}
const PERIODS = { daily: "par jour", weekly: "par semaine", monthly: "par mois", per_transaction: "par paiement" };
function describeOp(op) {
  const amt = fmtDT(op.amountMillimes);
  switch (op.type) {
    case "BILL_PAYMENT": return { title: "Confirmer le paiement de la facture", amount: amt, target: op.recipientName, done: `C'est payé : ${op.recipientName}, ${amt}.` };
    case "CHILD_ALLOWANCE": return { title: "Confirmer l'argent de poche", amount: amt, target: "pour " + op.recipientName, done: `C'est fait : ${amt} versés à ${op.recipientName}.` };
    case "CHILD_LIMIT": {
      const d = op.details || {};
      const lim = d.limitMillimes == null ? "aucun plafond" : `${fmtDT(d.limitMillimes)} ${PERIODS[d.period] || ""}`;
      return { title: "Confirmer le plafond", amount: lim, target: "pour " + op.recipientName, done: `Plafond de ${op.recipientName} mis à jour : ${lim}.` };
    }
    case "CHILD_FREEZE": {
      const f = op.details && op.details.frozen;
      return { title: f ? "Confirmer le gel des paiements" : "Confirmer la réactivation", amount: f ? "Paiements bloqués" : "Paiements réactivés",
        target: op.recipientName, done: f ? `Les paiements de ${op.recipientName} sont bloqués.` : `Les paiements de ${op.recipientName} sont réactivés.` };
    }
    default: return { title: "Confirmer le transfert", amount: amt, target: "à " + op.recipientName, done: `C'est fait : ${amt} envoyés à ${op.recipientName}.` };
  }
}
let qrPoll = null;
function showQr(req) {
  $("q-amount").textContent = fmtDT(req.amountMillimes);
  $("q-ref").textContent = "Référence : " + req.payload;
  $("q-status").textContent = "En attente de paiement — l'argent n'est pas encore reçu.";
  $("qr").hidden = false;
  clearInterval(qrPoll);
  // Statut lu sur le serveur : seul un paiement vérifié côté backend fait foi.
  qrPoll = setInterval(async () => {
    const r = await fetch(`/payment-requests/${encodeURIComponent(req.id)}`, { headers: { authorization: "Bearer " + token } });
    if (!r.ok) return;
    const j = await r.json();
    if (j.status === "paid") { $("q-status").textContent = "Paiement reçu (confirmé par le serveur)."; clearInterval(qrPoll); }
    else if (j.status === "expired") { $("q-status").textContent = "Demande expirée."; clearInterval(qrPoll); }
  }, 3000);
}
$("q-close").onclick = () => { clearInterval(qrPoll); $("qr").hidden = true; };

function showConfirm(op) {
  pendingOp = op; idemKey = crypto.randomUUID();
  const v = describeOp(op);
  $("c-title").textContent = v.title;
  $("c-amount").textContent = v.amount;
  $("c-to").textContent = v.target;
  $("c-pin").value = ""; $("confirm").hidden = false;
  clearInterval(countdown);
  const tick = () => {
    const s = Math.max(0, Math.round((op.expiresAt - Date.now()) / 1000));
    $("c-meta").textContent = `Frais : ${fmtDT(op.feeMillimes)} · Risque : ${op.risk} · expire dans ${s} s`;
    if (s === 0) { hideConfirm(); addMsg("La demande a expiré.", false); }
  };
  tick(); countdown = setInterval(tick, 1000);
}
function hideConfirm() { clearInterval(countdown); $("confirm").hidden = true; pendingOp = null; }

$("c-cancel").onclick = async () => {
  await fetch("/operations/cancel", { method: "POST", headers: { authorization: "Bearer " + token } });
  hideConfirm(); addMsg("Transfert annulé.", false);
};
$("c-ok").onclick = async () => {
  if (!pendingOp) return;
  $("c-ok").disabled = true;
  try {
    const r = await fetch(`/operations/${pendingOp.id}/confirm`, { method: "POST",
      headers: { authorization: "Bearer " + token, "idempotency-key": idemKey, "x-dev-pin": $("c-pin").value } });
    const j = await r.json();
    const v = describeOp(pendingOp), opId = pendingOp.id;
    if (r.ok) {
      hideConfirm(); addMsg(`${v.done} Nouveau solde : ${fmtDT(j.newBalanceMillimes)}.`, false);
      // Voix serveur (montant exact en derja) ; sinon voix du navigateur.
      if (serverTts && ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "announce_confirmed", id: opId }));
      else speak(`مبروك، العملية تعدّات! رصيدك توّا ${spokenDT(j.newBalanceMillimes)}.`);
    }
    else {
      const why = { device_auth_failed: "Authentification refusée.", insufficient_funds: "Solde insuffisant.", expired: "La demande a expiré.", bill_already_paid: "Cette facture est déjà payée.", bill_amount_changed: "Le montant de la facture a changé." }[j.error] || "Opération refusée (" + j.error + ").";
      addMsg(why, false); if (r.status !== 403) hideConfirm();
    }
  } finally { $("c-ok").disabled = false; }
};

// ---------- micro / VAD ----------
function f32ToPcm16(f) {
  const out = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) { const s = Math.max(-1, Math.min(1, f[i])); out[i] = s < 0 ? s * 0x8000 : s * 0x7fff; }
  return out;
}
// Transcription en direct : on renvoie périodiquement l'audio déjà dit (8 s max) ; le serveur répond partial_transcript.
let speechFrames = [], partialTimer = null, partialSeq = 0;
function pcmToBase64(pcm) {
  const bytes = new Uint8Array(pcm.buffer); let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function sendPartial() {
  if (!ws || ws.readyState !== 1 || speechFrames.length === 0) return;
  let n = 0; for (const f of speechFrames) n += f.length;
  const keep = Math.min(n, 16000 * 8), all = new Float32Array(keep);
  let off = keep;
  for (let i = speechFrames.length - 1; i >= 0 && off > 0; i--) {
    const f = speechFrames[i], take = Math.min(f.length, off);
    all.set(f.subarray(f.length - take), off - take); off -= take;
  }
  ws.send(JSON.stringify({ type: "partial_audio", seq: ++partialSeq, pcm: pcmToBase64(f32ToPcm16(all)) }));
}
function stopPartials() { clearInterval(partialTimer); partialTimer = null; speechFrames = []; }

async function startVad() {
  vadInst = await vad.MicVAD.new({
    baseAssetPath: "https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@0.0.24/dist/",
    onnxWASMBasePath: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/",
    additionalAudioConstraints: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    positiveSpeechThreshold: 0.6, negativeSpeechThreshold: 0.4, redemptionMs: 800, minSpeechMs: 250,
    onFrameProcessed: (p, frame) => {
      level = level * 0.8 + p.isSpeech * 0.2;
      if (partialTimer && frame) speechFrames.push(frame.slice());
    },
    onSpeechStart: () => {
      // Pas d'interruption sur un simple bruit ou l'écho de CreDo : il faut ~0,7 s de vraie parole continue.
      clearTimeout(bargeTimer);
      bargeTimer = setTimeout(() => { bargeTimer = null; bargeIn(); setState("LISTENING"); }, BARGE_IN_MS);
      if (!isSpeaking() && state !== "PROCESSING") setState("LISTENING");
      $("live").textContent = "…";
      if (partialsEnabled) { speechFrames = []; partialTimer = setInterval(sendPartial, 1000); }
    },
    onSpeechEnd: (audio) => {
      stopPartials();
      // Énoncé trop court pendant que CreDo répond : écho ou bruit, on l'ignore (la réponse continue).
      if (bargeTimer) {
        clearTimeout(bargeTimer); bargeTimer = null;
        if (isSpeaking() || state === "PROCESSING") { $("live").textContent = ""; return; }
      }
      if (ws && ws.readyState === 1) { setState("PROCESSING"); ws.send(f32ToPcm16(audio).buffer); }
    },
    onVADMisfire: () => { clearTimeout(bargeTimer); bargeTimer = null; stopPartials(); $("live").textContent = ""; if (state === "LISTENING") setState("IDLE"); },
  });
  vadInst.start();
}

$("start").onclick = async () => {
  const b = $("start"); b.disabled = true;
  try {
    if (!token) await login();
    if (!ws || ws.readyState > 1) await connect();
    if (!vadInst) await startVad(); else vadInst.start();
    active = true; b.textContent = "Mettre en pause"; setState("IDLE");
    b.onclick = togglePause;
  } catch (e) {
    $("status").textContent = "Impossible d'activer le micro ou la connexion."; console.error(e);
  } finally { b.disabled = false; }
};
function togglePause() {
  const b = $("start");
  if (active) { vadInst.pause(); stopSpeaking(); active = false; b.textContent = "Reprendre"; $("status").textContent = "En pause (micro coupé)"; }
  else { vadInst.start(); active = true; b.textContent = "Mettre en pause"; setState("IDLE"); }
}
$("typed").onsubmit = async (e) => {
  e.preventDefault();
  const t = $("typed-in").value.trim(); if (!t) return;
  if (!token) await login();
  if (!ws || ws.readyState > 1) await connect();
  addMsg(t, true); $("typed-in").value = ""; bargeIn();
  ws.send(JSON.stringify({ type: "text", text: t }));
};

// ---------- orbe ----------
const cv = $("orb"), cx = cv.getContext("2d");
let t0 = 0;
function frame(ts) {
  const w = cv.width, c = w / 2, t = ts / 1000; t0 = t;
  cx.clearRect(0, 0, w, w);
  const col = COLORS[state] || COLORS.IDLE;
  const amp = state === "LISTENING" ? 0.06 + level * 0.18 : state === "PROCESSING" ? 0.05 + 0.04 * Math.sin(t * 6) : state === "SPEAKING" ? 0.09 + 0.05 * Math.sin(t * 9) : 0.025 + 0.015 * Math.sin(t * 1.6);
  const base = w * 0.24;
  for (let k = 3; k >= 0; k--) {
    cx.beginPath();
    const r0 = base * (1 + k * 0.22);
    for (let a = 0; a <= Math.PI * 2 + 0.05; a += 0.05) {
      const wob = 1 + amp * Math.sin(a * (3 + k) + t * (1.4 + k * 0.5)) + amp * 0.5 * Math.sin(a * 5 - t * 2);
      const x = c + Math.cos(a) * r0 * wob, y = c + Math.sin(a) * r0 * wob;
      a === 0 ? cx.moveTo(x, y) : cx.lineTo(x, y);
    }
    cx.closePath(); cx.globalAlpha = k === 0 ? 0.95 : 0.12; cx.fillStyle = col; cx.shadowColor = col; cx.shadowBlur = k === 0 ? 40 : 0; cx.fill();
  }
  cx.globalAlpha = 1; requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
