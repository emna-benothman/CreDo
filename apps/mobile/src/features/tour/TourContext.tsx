/** La visite guidée « Découvrir CreDo » : état, navigation d'écran en écran, minuteur du mode jury. */
import { router } from "expo-router";
import React, { createContext, useContext, useEffect, useMemo, useReducer, useRef, useState } from "react";

import { storage } from "@/security/storage";
import { useSession } from "@/session/SessionContext";

import { chaptersFor, JURY_STEPS, stepsFor, type Chapter, type JuryStep, type Mode, type Step } from "./content";
import { INITIAL, reduce, type Saved, type TourState } from "./state";

const KEY = "credo.tour";

type Tour = {
  state: TourState;
  steps: Step[];
  chapters: Chapter[];
  step: Step | null;
  juryStep: JuryStep | null;
  /** Le chemin de l'écran de l'étape n'a pas pu s'ouvrir. */
  navError: boolean;
  /** Question à envoyer à l'assistant dès qu'il est à l'écran. */
  pendingAsk: { id: number; text: string } | null;
  askFailed: boolean;
  active: boolean;
  start(mode: Mode, fresh?: boolean): void;
  next(): void;
  prev(): void;
  skipChapter(): void;
  exit(): void;
  expand(value: boolean): void;
  pause(value: boolean): void;
  completeTask(id: string): void;
  /** Demande à l'assistant de poser cette question : il la prend en arrivant à l'écran. */
  ask(text: string): void;
  takeAsk(): string | null;
  /** L'assistant a envoyé un message (écrit ou choisi) : la tâche « question » de l'étape est réussie. */
  noteAsked(): void;
  noteAskFailed(): void;
  retry(): void;
  /** Pour l'écran « Découvrir CreDo » : état de la visite guidée sans la lancer. */
  hasProgress: boolean;
};

const Context = createContext<Tour | null>(null);

export function TourProvider({ children }: { children: React.ReactNode }) {
  const { me } = useSession();
  const role = me?.role === "teen" ? "teen" : "parent";
  const steps = useMemo(() => stepsFor(role), [role]);
  const chapters = useMemo(() => chaptersFor(role), [role]);
  const lists = useMemo(() => ({ steps, jury: JURY_STEPS }), [steps]);
  const [state, dispatch] = useReducer((s: TourState, a: Parameters<typeof reduce>[1]) => reduce(s, a, lists), INITIAL);
  const [navError, setNavError] = useState(false);
  const [pendingAsk, setPendingAsk] = useState<Tour["pendingAsk"]>(null);
  const [askFailed, setAskFailed] = useState(false);
  const loadedFor = useRef<string | null>(null);
  const askId = useRef(0);
  const pending = useRef<Tour["pendingAsk"]>(null);
  pending.current = pendingAsk;

  const step = state.mode === "guided" && !state.done ? steps[state.index] ?? null : null;
  const juryStep = state.mode === "jury" && !state.done ? JURY_STEPS[state.index] ?? null : null;
  const active = state.mode !== null;

  // La progression de la visite guidée est gardée par compte ; la présentation jury ne laisse aucune trace.
  const userId = me?.id ?? null;
  useEffect(() => {
    if (!userId) {
      loadedFor.current = null;
      dispatch({ type: "reset" });
      return;
    }
    if (loadedFor.current === userId) return;
    loadedFor.current = userId;
    void storage.get(KEY).then((raw) => {
      try {
        const saved = raw ? (JSON.parse(raw) as Saved & { user: string }) : null;
        if (saved && saved.user === userId) dispatch({ type: "load", saved });
      } catch { /* progression illisible : on repart de zéro */ }
    }).catch(() => {});
  }, [userId]);

  const { guidedIndex, tasks, passed, visited, finished } = state;
  useEffect(() => {
    if (!userId || loadedFor.current !== userId) return;
    void storage.set(KEY, JSON.stringify({ user: userId, guidedIndex, tasks, passed, visited, finished })).catch(() => {});
  }, [userId, guidedIndex, tasks, passed, visited, finished]);

  // Chaque nouvelle étape ouvre son écran.
  const route = step?.route ?? juryStep?.route ?? null;
  const stepKey = route ? `${state.mode}:${state.index}:${state.retry}` : null;
  useEffect(() => {
    if (!route) return;
    try {
      router.navigate(route as never);
      setNavError(false);
    } catch {
      setNavError(true);
    }
    // stepKey change à chaque étape et à chaque « Réessayer », même si deux étapes ouvrent le même écran.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepKey]);

  // Mode jury : une seconde à la fois ; une question prévue pour l'étape part toute seule.
  useEffect(() => {
    if (state.mode !== "jury" || state.done || state.paused) return;
    const timer = setInterval(() => dispatch({ type: "tick" }), 1000);
    return () => clearInterval(timer);
  }, [state.mode, state.done, state.paused]);
  const juryAsk = juryStep?.ask;
  const juryId = juryStep?.id;
  useEffect(() => {
    if (juryAsk) {
      setAskFailed(false);
      setPendingAsk({ id: ++askId.current, text: juryAsk.text });
    }
  }, [juryId, juryAsk]);

  const value = useMemo<Tour>(() => ({
    state, steps, chapters, step, juryStep, navError, pendingAsk, askFailed, active,
    hasProgress: tasks.length > 0 || visited.length > 0 || guidedIndex > 0,
    start: (mode, fresh) => { setNavError(false); setAskFailed(false); dispatch({ type: "start", mode, fresh }); },
    next: () => dispatch({ type: "next" }),
    prev: () => dispatch({ type: "prev" }),
    skipChapter: () => dispatch({ type: "skipChapter" }),
    exit: () => { setPendingAsk(null); dispatch({ type: "exit" }); },
    expand: (v) => dispatch({ type: "expand", value: v }),
    pause: (v) => dispatch({ type: "pause", value: v }),
    completeTask: (id) => dispatch({ type: "task", id }),
    ask: (text) => { setAskFailed(false); setPendingAsk({ id: ++askId.current, text }); router.navigate("/assistant" as never); },
    takeAsk: () => { const q = pending.current; if (!q) return null; setPendingAsk(null); return q.text; },
    noteAsked: () => { if (step?.task?.kind === "ask") dispatch({ type: "task", id: step.id }); },
    noteAskFailed: () => setAskFailed(true),
    retry: () => { setNavError(false); dispatch({ type: "retry" }); },
  }), [state, steps, chapters, step, juryStep, navError, pendingAsk, askFailed, active, tasks, visited, guidedIndex]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useTour(): Tour {
  const value = useContext(Context);
  if (!value) throw new Error("TourProvider manquant");
  return value;
}

/** Variante sans erreur pour les écrans qui peuvent s'afficher hors de la visite. */
export const useOptionalTour = () => useContext(Context);
