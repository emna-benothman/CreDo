/**
 * Live check of the voice assistant, part 2 of 2: sends recordings to the REAL voice service (real speech recognition,
 * real language model, real backend) the way the app does, and prints what comes back.
 *   cd api && node ../scripts/e2e/voice_live_check.mjs        (after voice_live_prep.py)
 * Expected: with « Credo » first → a transcript, an answer in derja and audio, a prepared transfer for the "send" phrase
 * (never an executed one); without « Credo » → only `wake_missing`, no answer, no audio.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const { default: WebSocket } = await import(pathToFileURL(join(process.cwd(), "node_modules/ws/wrapper.mjs")).href);
const dir = process.env.TEMP + "/live";
const { token, url } = JSON.parse(readFileSync(dir + "/session.json", "utf8"));
const ws = new WebSocket(url);
const log = [];
await new Promise((res, rej) => {
  ws.on("open", () => ws.send(JSON.stringify({ type: "auth", token })));
  ws.on("error", rej);
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); log.push(m); if (m.type === "ready") res(); });
});

async function say(label, file, expectWake) {
  const start = log.length, t0 = Date.now();
  ws.send(JSON.stringify({ type: "audio_file", mime: "audio/wav", data: readFileSync(`${dir}/${file}.wav`).toString("base64") }));
  while (!log.slice(start).some((m) => m.type === "state" && m.state === "IDLE") && Date.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 100));
  const got = log.slice(start);
  const answered = got.some((m) => m.type === "assistant_text"), audio = got.some((m) => m.type === "audio"), missing = got.some((m) => m.type === "wake_missing");
  const ok = expectWake ? answered && audio && !missing : missing && !answered && !audio;
  console.log(`${ok ? "OK  " : "FAIL"} ${label} (${Date.now() - t0} ms): ${got.find((m) => m.type === "transcript")?.text ?? "no transcript"}`);
  if (answered) console.log("       ->", got.find((m) => m.type === "assistant_text").text);
  if (got.some((m) => m.type === "ui_action" && m.action.type === "confirmation")) console.log("       -> proposal prepared (needs the user's signature in the app)");
  return ok;
}

const results = [];
for (const [label, file, wake] of [
  ["FR with Credo", "n_fr_credo_solde", true], ["FR without Credo", "n_fr_sans_credo", false],
  ["AR with Credo", "n_ar_credo_solde", true], ["AR without Credo", "n_ar_sans_credo", false],
  ["AR with Credo, send", "n_ar_credo_envoi", true],
]) results.push(await say(label, file, wake));
ws.close();
process.exit(results.every(Boolean) ? 0 : 1);
