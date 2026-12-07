import assert from "node:assert/strict";
import { test } from "node:test";

import { CHAPTERS, clock, DERJA_ASKS, FR_ASKS, JURY_SECONDS, JURY_STEPS, STEPS, UI, chaptersFor, stepsFor } from "../src/features/tour/content.ts";
import { INITIAL, juryRemaining, reduce, stepTasksDone, stepTasksTotal } from "../src/features/tour/state.ts";

/** Every user-facing string of the tour, except the Tunisian Derja example sentences (which are meant to be Derja). */
function strings() {
  const out = [];
  const walk = (value) => {
    if (typeof value === "string") out.push(value);
    else if (typeof value === "function") out.push(String(value(2, 7)), String(value("Famille")), String(value("0:30")));
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object" && value.lang !== "derja") Object.values(value).forEach(walk);
  };
  [CHAPTERS, STEPS, JURY_STEPS, UI, FR_ASKS].forEach(walk);
  return out;
}

// Typical English interface words: none of them may appear in the tour.
const ENGLISH = /\b(the|and|next|previous|skip|exit|start|back|loading|success|done|step|welcome|click|tap|please|your|you|with|for|try it|got it|continue|finish|retry|close|cancel|guided|tour|chapter|progress|restart|resume|save|error)\b/i;

test("the whole tour is written in French", () => {
  for (const text of strings()) assert.doesNotMatch(text, ENGLISH, `English text left in: « ${text} »`);
});

test("French text keeps French spelling: accents and « » quotes are present where expected", () => {
  assert.equal(UI.entry, "Découvrir CreDo");
  assert.equal(UI.next, "Suivant");
  assert.equal(UI.previous, "Précédent");
  assert.equal(UI.skipChapter, "Passer ce chapitre");
  assert.equal(UI.exit, "Quitter");
  assert.equal(UI.juryTitle, "Présentation jury · 3 minutes");
});

test("the assistant examples come in French and in Derja", () => {
  assert.ok(FR_ASKS.length >= 3 && FR_ASKS.every((a) => a.lang === "fr"));
  assert.ok(DERJA_ASKS.length >= 3 && DERJA_ASKS.every((a) => a.lang === "derja"));
  const derja = STEPS.find((s) => s.id === "assistant-derja");
  const french = STEPS.find((s) => s.id === "assistant-fr");
  assert.deepEqual(derja.asks, DERJA_ASKS);
  assert.deepEqual(french.asks, FR_ASKS);
  assert.ok(JURY_STEPS.some((s) => s.ask?.lang === "fr") && JURY_STEPS.some((s) => s.ask?.lang === "derja"));
});

test("every step is complete, has a unique id and a known chapter", () => {
  const ids = new Set();
  const chapters = new Set(CHAPTERS.map((c) => c.id));
  for (const step of STEPS) {
    assert.ok(!ids.has(step.id), `duplicate id ${step.id}`);
    ids.add(step.id);
    assert.ok(chapters.has(step.chapter), step.id);
    assert.match(step.route, /^\/[a-z-]+$/, step.id);
    assert.ok(step.title.length > 3 && step.body.length > 20, step.id);
    if (step.task) assert.ok(step.task.label && step.task.success, step.id);
    if (step.task?.kind === "visit") assert.match(step.task.path, /^\/[a-z-]+$/, step.id);
  }
});

test("both profiles get a coherent tour", () => {
  for (const role of ["parent", "teen"]) {
    const steps = stepsFor(role);
    assert.ok(steps.length >= 10, role);
    assert.deepEqual(chaptersFor(role).map((c) => c.id), CHAPTERS.map((c) => c.id), role);
    // Steps of one chapter are contiguous: « passer ce chapitre » relies on it.
    const seen = [];
    for (const s of steps) if (seen.at(-1) !== s.chapter) { assert.ok(!seen.includes(s.chapter), `${role}: ${s.chapter} is split`); seen.push(s.chapter); }
  }
  assert.ok(stepsFor("teen").every((s) => s.id !== "famille-parent" && s.id !== "factures"));
  assert.ok(stepsFor("parent").every((s) => s.id !== "famille-ado"));
});

test("the jury presentation lasts exactly three minutes", () => {
  assert.equal(JURY_STEPS.reduce((n, s) => n + s.seconds, 0), JURY_SECONDS);
  assert.equal(JURY_SECONDS, 180);
  assert.equal(clock(180), "3:00");
  assert.equal(clock(61), "1:01");
  assert.equal(clock(-3), "0:00");
});

const lists = { steps: stepsFor("parent"), jury: JURY_STEPS };
const run = (state, ...actions) => actions.reduce((s, a) => reduce(s, a, lists), state);

test("guided tour: next, previous and the end", () => {
  let s = run(INITIAL, { type: "start", mode: "guided", fresh: true });
  assert.equal(s.mode, "guided");
  assert.equal(s.index, 0);
  assert.equal(s.expanded, true);
  assert.deepEqual(s.visited, ["bienvenue"]);
  assert.equal(run(s, { type: "prev" }).index, 0);
  s = run(s, { type: "next" }, { type: "next" });
  assert.equal(s.index, 2);
  assert.equal(run(s, { type: "prev" }).index, 1);
  for (let i = 0; i < lists.steps.length; i++) s = run(s, { type: "next" });
  assert.equal(s.done, true);
  assert.equal(s.finished, true);
  assert.equal(run(s, { type: "next" }).index, s.index, "nothing moves once finished");
});

test("skipping a chapter lands on the next one and remembers it", () => {
  let s = run(INITIAL, { type: "start", mode: "guided", fresh: true }, { type: "next" }); // « solde », chapter portefeuille
  assert.equal(lists.steps[s.index].chapter, "portefeuille");
  s = run(s, { type: "skipChapter" });
  assert.equal(lists.steps[s.index].chapter, "paiement");
  assert.deepEqual(s.passed, ["portefeuille"]);
  // Skipping the last chapter ends the tour.
  s = { ...s, index: lists.steps.length - 1 };
  assert.equal(run(s, { type: "skipChapter" }).done, true);
});

test("exit keeps the progress, resume goes back to the same step", () => {
  let s = run(INITIAL, { type: "start", mode: "guided", fresh: true }, { type: "next" }, { type: "next" }, { type: "task", id: "envoyer" }, { type: "exit" });
  assert.equal(s.mode, null);
  assert.equal(s.guidedIndex, 2);
  assert.deepEqual(s.tasks, ["envoyer"]);
  s = run(s, { type: "start", mode: "guided" });
  assert.equal(s.index, 2);
  s = run(s, { type: "start", mode: "guided", fresh: true });
  assert.equal(s.index, 0);
  assert.deepEqual(s.tasks, []);
});

test("tasks are counted once", () => {
  let s = run(INITIAL, { type: "task", id: "solde" }, { type: "task", id: "solde" }, { type: "task", id: "envoyer" });
  assert.equal(stepTasksDone(s, lists.steps), 2);
  assert.ok(stepTasksTotal(lists.steps) >= 5);
});

test("jury mode: the timer moves the steps along and ends after three minutes", () => {
  let s = run(INITIAL, { type: "start", mode: "jury" });
  assert.equal(juryRemaining(s, JURY_STEPS), 180);
  for (let i = 0; i < 20; i++) s = run(s, { type: "tick" });
  assert.equal(s.index, 1, "after the first 20 seconds the second step starts");
  assert.equal(juryRemaining(s, JURY_STEPS), 160);
  s = run(s, { type: "pause", value: true }, { type: "tick" }, { type: "tick" });
  assert.equal(s.elapsed, 0, "paused: the clock does not move");
  s = run(s, { type: "pause", value: false });
  for (let i = 0; i < 160; i++) s = run(s, { type: "tick" });
  assert.equal(s.done, true);
  assert.equal(s.finished, false, "the jury presentation does not count as the guided tour");
});

test("the jury presentation does not erase the guided progress", () => {
  let s = run(INITIAL, { type: "start", mode: "guided", fresh: true }, { type: "next" }, { type: "next" }, { type: "exit" });
  s = run(s, { type: "start", mode: "jury" }, { type: "next" }, { type: "exit" });
  assert.equal(s.guidedIndex, 2);
});
