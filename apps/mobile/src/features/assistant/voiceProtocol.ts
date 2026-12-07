import type { Proposal } from "@/api/types";

/** Messages of the CreDo voice service (api/src/voice/session.ts), as the app uses them. */
export type ServerMessage =
  | { type: "ready"; serverTts?: boolean }
  | { type: "state"; state: "PROCESSING" | "IDLE"; turn?: number }
  | { type: "transcript"; turn: number; text: string; confidence: number | null }
  | { type: "assistant_text"; turn: number; text: string; spoken: string }
  | { type: "audio"; turn: number; mime: string; data: string }
  | { type: "tts_failed"; turn: number }
  /** A spoken command that did not start with « Credo »: nothing was done. */
  | { type: "wake_missing"; turn: number; text: string }
  | { type: "interrupted"; turn: number }
  | { type: "error"; code: string; reason?: string; retryAfterSeconds?: number }
  | { type: "ui_action"; turn: number; action: UiAction }
  | { type: "timing"; turn: number };

export type UiAction =
  | { type: "navigate"; screen: string }
  | { type: "confirmation"; operation: { id: string; proposal?: Proposal } }
  | { type: "qr"; request: unknown }
  | { type: "cancelled"; count: number };

/** The service's screen names, and where they are in this app. */
export const SCREEN_ROUTES: Record<string, string> = {
  wallet: "/(tabs)/home", history: "/(tabs)/activity", bills: "/bills", family: "/(tabs)/family",
  goals: "/savings", stats: "/insights", qr: "/(tabs)/pay",
};

export const ERROR_TEXT: Record<string, string> = {
  rate_limited: "Doucement : trop de demandes à la suite. Réessayez dans une minute.",
  busy: "CreDo est encore occupé avec votre demande précédente.",
  audio_too_long: "L’enregistrement est trop long.",
  audio_too_short: "Je n’ai rien entendu. Réessayez.",
  invalid_text: "Message vide ou trop long (300 caractères au maximum).",
};

/** Audio mime of a recording, from the file the recorder produced. */
export function mimeOf(uri: string | null | undefined, web: boolean): string {
  if (web) return "audio/webm";
  const ext = /\.(\w+)$/.exec(uri ?? "")?.[1]?.toLowerCase();
  return ext === "wav" ? "audio/wav" : ext === "webm" ? "audio/webm" : "audio/mp4";
}
