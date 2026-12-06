/**
 * Runs the same audio-to-viseme code as the avatar stage over synthesised sentences and
 * compares the mouth with the synthesiser's own phoneme timings.
 * Called by `manage.py eval_lipsync`.  usage: node lipsync_score.mjs <bundle> <model> <cases.json>
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const [bundle, modelPath, casesPath] = process.argv.slice(2);
// The bundle imports three.js for its renderer, which is not used here: drop those lines.
const code = readFileSync(bundle, "utf8").replace(/^import .*?;$/gm, "");
const copy = join(mkdtempSync(join(tmpdir(), "lipsync-")), "lipsync.mjs");
writeFileSync(copy, code);
const { parseVisemeModel, VisemeDetector, buildSegments, mouthAt } = await import(pathToFileURL(copy).href);
const bytes = readFileSync(modelPath);
const model = parseVisemeModel(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

const CLASSES = {
  closure: { sounds: /^[pbm]/, shapes: ["PP"], threshold: 0.4 },
  labiodental: { sounds: /^[fv]/, shapes: ["FF"], threshold: 0.4 },
  open_vowel: { sounds: /^[aɑɐæʌ]/, shapes: ["aa", "E", "O"], threshold: 0.2 },
  rounded: { sounds: /^[oɔuʊwy]/, shapes: ["O", "U"], threshold: 0.15 },
};
const strongest = (weights, names) => Math.max(0, ...names.map((n) => weights[n] ?? 0));

const out = {};
for (const item of JSON.parse(readFileSync(casesPath, "utf8"))) {
  const wav = readFileSync(join(dirname(casesPath), item.wav));
  const samples = Float32Array.from({ length: (wav.length - 44) / 2 }, (_, i) => wav.readInt16LE(44 + i * 2) / 32768);
  const events = [];
  const detector = new VisemeDetector(model, item.rate, 0, (event) => events.push(event));
  detector.push(samples);
  detector.flush();
  const segments = buildSegments(events);
  const duration = (samples.length / item.rate) * 1000;

  const tally = (out[item.lang] ??= { sentences: 0, silence_frames: 0, silence_quiet: 0, speech_frames: 0, speech_moving: 0, after_end_open: 0,
    ...Object.fromEntries(Object.keys(CLASSES).map((k) => [k, [0, 0]])) });
  tally.sentences += 1;
  for (const { sound, start, end } of item.phonemes) {
    for (const [name, rule] of Object.entries(CLASSES)) {
      if (!rule.sounds.test(sound)) continue;
      let best = 0;
      for (let t = start - 60; t <= end + 40; t += 10) best = Math.max(best, strongest(mouthAt(segments, t), rule.shapes));
      tally[name][1] += 1;
      if (best >= rule.threshold) tally[name][0] += 1;
    }
  }
  const speechStart = item.phonemes[0].start, speechEnd = item.phonemes.at(-1).end;
  for (let t = 0; t < duration; t += 10) {
    const open = Math.max(0, ...Object.entries(mouthAt(segments, t)).filter(([n]) => n !== "sil").map(([, v]) => v));
    if (t < speechStart - 120 || t > speechEnd + 200) {
      tally.silence_frames += 1;
      if (open <= 0.1) tally.silence_quiet += 1;
    } else if (t >= speechStart && t <= speechEnd) {
      tally.speech_frames += 1;
      if (open > 0.15) tally.speech_moving += 1;
    }
  }
  // What the stage guarantees separately: when the audio ends, the mouth is released.
  const late = Math.max(0, ...Object.entries(mouthAt(segments, duration + 600)).filter(([n]) => n !== "sil").map(([, v]) => v));
  if (late > 0.1) tally.after_end_open += 1;
}
process.stdout.write(JSON.stringify(out));
