import type { Appearance } from "@/api/types";

export type StageState = "idle" | "listening" | "thinking";

export type StageCommand =
  | { type: "appearance"; appearance: Appearance }
  /** Real speech: the stage plays this audio and derives the mouth shapes from it. */
  | { type: "speak_audio"; id: string; audio_b64: string }
  /** Fallback without server audio: approximate mouth movement beside the system voice. */
  | { type: "speak"; id: string; words: string[]; wtimes: number[]; wdurations: number[]; durationMs: number }
  | { type: "stop" }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "state"; state: StageState }
  | { type: "snapshot" }
  | { type: "expression"; blendshapes: Record<string, number> };

export type StageEvent = {
  v: 1;
  type: "ready" | "loaded" | "speakStart" | "speakEnd" | "snapshot" | "error";
  id?: string;
  code?: string;
  ms?: number;
  detail?: string;
  image?: string;
  reason?: string;
};

/** Errors after which the 3D view is unusable. Others concern a single command. */
export const FATAL_STAGE_ERRORS = ["webgl_unavailable", "load_failed", "context_lost"];

export type StageHandle = { post(command: StageCommand): void };

export type StageProps = { appearance: Appearance; height?: number; onEvent?: (event: StageEvent) => void };

/** The stage needs the appearance only; the stored picture stays out of its messages. */
export const stageAppearance = ({ snapshot, saved, ...look }: Appearance): Appearance => look;

/**
 * Approximate word timings for a silent lip-sync track played alongside the phone's
 * system voice. The two are not synchronised sample by sample.
 */
export function speechTrack(text: string, id: string): StageCommand {
  const words = text.split(/\s+/).filter(Boolean);
  let time = 150;
  const wtimes: number[] = [], wdurations: number[] = [];
  for (const word of words) {
    const duration = Math.max(180, word.length * 72);
    wtimes.push(time);
    wdurations.push(duration);
    time += duration + (/[.,!?]$/.test(word) ? 260 : 60);
  }
  return { type: "speak", id, words, wtimes, wdurations, durationMs: time + 150 };
}
