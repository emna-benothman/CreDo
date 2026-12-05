"use strict";
const $ = (id) => document.getElementById(id);
const COLORS = { IDLE: "#5b8cff", LISTENING: "#2fd39a", PROCESSING: "#ffb454", SPEAKING: "#b07bff" };
const LABELS = { IDLE: "Je t'écoute…", LISTENING: "Je t'écoute", PROCESSING: "Je réfléchis…", SPEAKING: "CreDo parle" };

let token = null, ws = null, vadInst = null, state = "IDLE", level = 0, active = false;
let currentAudio = null, pendingOp = null, idemKey = null, countdown = null;

function setState(s) { state = s; if (active) $("status").textContent = LABELS[s]; }
function addMsg(text, me) {
  const d = document.createElement("div"); d.className = "msg" + (me ? " me" : ""); d.textContent = text; d.dir = "auto";
  $("log").appendChild(d); d.scrollIntoView({ block: "end" });
}
const fmtDT = (m) => `${Math.floor(m / 1000)},${String(m % 1000).padStart(3, "0")} DT`;

// ---------- parole ----------
function stopSpeaking() {
  if (currentAudio) { currentAudio.pause(); currentAudio = null; }
  if ("speechSynthesis" in window) speechSynthesis.cancel();
}
function speak(text) {
  setState("SPEAKING");
  const done = () => { currentAudio = null; if (state === "SPEAKING") setState("IDLE"); };
  if ("speechSynthesis" in window) {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = /[\u0600-\u06FF]/.test(text) ? "ar-SA" : "fr-FR";
    u.onend = done; speechSynthesis.cancel(); speechSynthesis.speak(u);
  } else done();
}

// ---------- réseau ----------
async function login() {
  const r = await fetch("/dev/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: "u_demo" }) });
  if (!r.ok) throw new Error("login");
  token = (await r.json()).token;
}
function connect() {
  return new Promise((resolve, reject) => {
    ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/voice`);
    ws.onopen = () => ws.send(JSON.stringify({ type: "auth", token }));
    ws.onerror = reject;
    ws.onclose = () => { $("badge").textContent = "hors ligne"; $("badge").classList.remove("on"); };
    let spokenByAudio = false;
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.type === "ready") { $("badge").textContent = "connecté"; $("badge").classList.add("on"); resolve(); }
      else if (m.type === "state") setState(m.state);
      else if (m.type === "transcript") { $("live").textContent = ""; if (m.confidence !== null) addMsg(m.text, true); }
      else if (m.type === "ui_action") handleAction(m.action);
      else if (m.type === "assistant_text") { addMsg(m.text, false); spokenByAudio = false; window.__lastText = m.text; setTimeout(() => { if (!spokenByAudio) speak(m.text); }, 350); }
      else if (m.type === "audio") {
        spokenByAudio = true; speechSynthesis && speechSynthesis.cancel(); stopSpeaking();
        currentAudio = new Audio(`data:${m.mime};base64,${m.data}`);
        currentAudio.onended = () => { currentAudio = null; setState("IDLE"); };
        setState("SPEAKING"); currentAudio.play().catch(() => speak(window.__lastText || ""));
      } else if (m.type === "error") addMsg(m.code === "rate_limited" ? "Trop de demandes, patiente un instant." : "Erreur : " + m.code, false);
    };
  });
}

// ---------- actions UI ----------
function handleAction(a) {
  if (a.type === "navigate") addMsg(`→ Écran « ${a.screen} » (navigation à brancher sur votre routeur)`, false);
  if (a.type === "confirmation") showConfirm(a.operation);
}
function showConfirm(op) {
  pendingOp = op; idemKey = crypto.randomUUID();
  $("c-amount").textContent = fmtDT(op.amountMillimes);
  $("c-to").textContent = "à " + op.recipientName;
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
    const to = pendingOp.recipientName, amt = fmtDT(pendingOp.amountMillimes);
    if (r.ok) { hideConfirm(); const t = `C'est fait : ${amt} envoyés à ${to}. Nouveau solde : ${fmtDT(j.newBalanceMillimes)}.`; addMsg(t, false); speak(t); }
    else {
      const why = { device_auth_failed: "Authentification refusée.", insufficient_funds: "Solde insuffisant.", expired: "La demande a expiré." }[j.error] || "Opération refusée (" + j.error + ").";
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
async function startVad() {
  vadInst = await vad.MicVAD.new({
    baseAssetPath: "https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@0.0.24/dist/",
    onnxWASMBasePath: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/",
    additionalAudioConstraints: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    positiveSpeechThreshold: 0.6, negativeSpeechThreshold: 0.4, redemptionMs: 800, minSpeechMs: 250,
    onFrameProcessed: (p) => { level = level * 0.8 + p.isSpeech * 0.2; },
    onSpeechStart: () => { stopSpeaking(); setState("LISTENING"); $("live").textContent = "…"; },
    onSpeechEnd: (audio) => {
      if (ws && ws.readyState === 1) { setState("PROCESSING"); ws.send(f32ToPcm16(audio).buffer); }
    },
    onVADMisfire: () => { $("live").textContent = ""; if (state === "LISTENING") setState("IDLE"); },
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
  addMsg(t, true); $("typed-in").value = ""; stopSpeaking();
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
