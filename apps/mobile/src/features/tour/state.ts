/**
 * L'état de la visite guidée, sans React : une fonction pure que tests/tour.test.mjs vérifie.
 * Deux modes : « guided » (chapitre par chapitre, à son rythme) et « jury » (3 minutes chronométrées).
 */
import type { JuryStep, Mode, Step } from "./content";

export type TourState = {
  /** null : aucune visite en cours. */
  mode: Mode | null;
  index: number;
  /** Le récapitulatif final est affiché. */
  done: boolean;
  /** La visite guidée a été menée jusqu'au bout au moins une fois. */
  finished: boolean;
  /** Où reprendre la visite guidée (elle n'est pas écrasée par la présentation jury). */
  guidedIndex: number;
  tasks: string[];
  passed: string[];
  visited: string[];
  /** La bulle d'aide est ouverte (sinon, une petite pastille). */
  expanded: boolean;
  /** Secondes écoulées dans l'étape courante du mode jury. */
  elapsed: number;
  paused: boolean;
  /** Incrémenté pour rouvrir l'écran de l'étape après une erreur. */
  retry: number;
};

export type Saved = Pick<TourState, "guidedIndex" | "tasks" | "passed" | "visited" | "finished">;

export const INITIAL: TourState = {
  mode: null, index: 0, done: false, finished: false, guidedIndex: 0,
  tasks: [], passed: [], visited: [], expanded: false, elapsed: 0, paused: false, retry: 0,
};

export type Action =
  | { type: "load"; saved: Saved }
  | { type: "start"; mode: Mode; fresh?: boolean }
  | { type: "next" }
  | { type: "prev" }
  | { type: "skipChapter" }
  | { type: "exit" }
  | { type: "task"; id: string }
  | { type: "expand"; value: boolean }
  | { type: "tick" }
  | { type: "pause"; value: boolean }
  | { type: "retry" }
  | { type: "reset" };

export type Lists = { steps: Step[]; jury: JuryStep[] };

const add = (list: string[], id: string) => (list.includes(id) ? list : [...list, id]);

/** Se placer sur une étape du mode visite guidée. */
function arrive(s: TourState, lists: Lists, index: number): TourState {
  const step = lists.steps[index];
  return { ...s, mode: "guided", index, guidedIndex: index, done: false, expanded: true, elapsed: 0, visited: step ? add(s.visited, step.chapter) : s.visited };
}

function finish(s: TourState): TourState {
  return { ...s, done: true, expanded: false, elapsed: 0, finished: s.mode === "guided" ? true : s.finished, guidedIndex: s.mode === "guided" ? 0 : s.guidedIndex };
}

function advance(s: TourState, lists: Lists): TourState {
  if (s.mode === "guided") return s.index + 1 >= lists.steps.length ? finish(s) : arrive(s, lists, s.index + 1);
  if (s.mode === "jury") return s.index + 1 >= lists.jury.length ? finish(s) : { ...s, index: s.index + 1, elapsed: 0, expanded: false };
  return s;
}

export function reduce(s: TourState, a: Action, lists: Lists): TourState {
  switch (a.type) {
    case "load":
      return { ...s, ...a.saved, guidedIndex: Math.min(Math.max(0, a.saved.guidedIndex), Math.max(0, lists.steps.length - 1)) };
    case "start":
      if (a.mode === "jury") return { ...s, mode: "jury", index: 0, done: false, expanded: false, elapsed: 0, paused: false };
      if (a.fresh) return arrive({ ...s, tasks: [], passed: [], visited: [], finished: false }, lists, 0);
      return arrive(s, lists, s.guidedIndex);
    case "next":
      return s.mode && !s.done ? advance(s, lists) : s;
    case "prev":
      if (!s.mode || s.done || s.index === 0) return s;
      return s.mode === "guided" ? arrive(s, lists, s.index - 1) : { ...s, index: s.index - 1, elapsed: 0 };
    case "skipChapter": {
      if (s.mode !== "guided" || s.done) return s;
      const chapter = lists.steps[s.index]?.chapter;
      const next = lists.steps.findIndex((st, i) => i > s.index && st.chapter !== chapter);
      const passed = chapter ? add(s.passed, chapter) : s.passed;
      return next === -1 ? finish({ ...s, passed }) : arrive({ ...s, passed }, lists, next);
    }
    case "exit":
      return { ...s, mode: null, done: false, expanded: false, elapsed: 0, paused: false };
    case "task":
      return { ...s, tasks: add(s.tasks, a.id) };
    case "expand":
      return { ...s, expanded: a.value };
    case "pause":
      return { ...s, paused: a.value };
    case "tick": {
      if (s.mode !== "jury" || s.done || s.paused) return s;
      const limit = lists.jury[s.index]?.seconds ?? 0;
      return s.elapsed + 1 >= limit ? advance(s, lists) : { ...s, elapsed: s.elapsed + 1 };
    }
    case "retry":
      return { ...s, retry: s.retry + 1 };
    case "reset":
      return INITIAL;
  }
}

/** Secondes restantes de la présentation jury (étape courante + étapes suivantes). */
export function juryRemaining(s: Pick<TourState, "index" | "elapsed">, jury: JuryStep[]): number {
  let left = 0;
  for (let i = s.index; i < jury.length; i++) left += jury[i].seconds;
  return Math.max(0, left - s.elapsed);
}

export const stepTasksDone = (s: TourState, steps: Step[]) => steps.filter((st) => st.task && s.tasks.includes(st.id)).length;
export const stepTasksTotal = (steps: Step[]) => steps.filter((st) => st.task).length;
