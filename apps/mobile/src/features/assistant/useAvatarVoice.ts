import * as Speech from "expo-speech";
import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "@/api/client";
import type { Language, SpeechResult } from "@/api/types";
import { speechTrack, StageEvent, StageHandle } from "@/features/avatar/stageTypes";

export type VoicePhase = "idle" | "preparing" | "speaking";
const SYSTEM_VOICE: Record<Language, string> = { fr: "fr-FR", en: "en-US", ar: "ar", aeb: "ar" };

/**
 * Makes the avatar say a sentence written by the server. With server audio, the stage plays
 * that audio and moves the mouth from it. Without it, the phone's system voice speaks and the
 * mouth movement is only approximate; `note` says which happened.
 */
export function useAvatarVoice(stage: React.RefObject<StageHandle | null>) {
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [note, setNote] = useState<string | null>(null);
  const turn = useRef(0);
  const current = useRef<string | null>(null);
  const stageUsable = useRef(false);

  const stop = useCallback(() => {
    turn.current += 1;
    current.current = null;
    void Speech.stop();
    stage.current?.post({ type: "stop" });
    setPhase("idle");
  }, [stage]);

  const speak = useCallback(async (request: { language: Language; messageId?: string }) => {
    stop();
    const mine = turn.current;
    const id = `s${mine}`;
    setNote(null);
    setPhase("preparing");
    try {
      const speech = await api.post<SpeechResult>("/voice/speech", { language: request.language, message_id: request.messageId ?? null }, { timeoutMs: 60_000 });
      if (mine !== turn.current) return; // interrupted while the audio was being made
      current.current = id;
      if (speech.audio_b64 && stageUsable.current) {
        if (speech.note === "derja_read_by_standard_arabic_voice") setNote("Voix arabe standard lisant la derja : prononciation et lèvres approximatives.");
        else if (speech.language !== "en") setNote("Lèvres calculées depuis l’audio (modèle entraîné sur l’anglais) : approximatives dans cette langue.");
        stage.current?.post({ type: "speak_audio", id, audio_b64: speech.audio_b64 });
        return;
      }
      setNote("Voix du téléphone : les mouvements des lèvres ne suivent pas exactement le son.");
      setPhase("speaking");
      stage.current?.post(speechTrack(speech.text, id));
      const finished = () => { if (mine === turn.current) stop(); };
      Speech.speak(speech.text, { language: SYSTEM_VOICE[speech.language], onDone: finished, onError: finished });
    } catch {
      if (mine === turn.current) {
        setPhase("idle");
        setNote("La voix n’est pas disponible ; la réponse reste affichée.");
      }
    }
  }, [stage, stop]);

  const onStageEvent = useCallback((event: StageEvent) => {
    if (event.type === "loaded") stageUsable.current = true;
    if (event.type === "error" && ["webgl_unavailable", "load_failed", "context_lost"].includes(event.code ?? "")) stageUsable.current = false;
    if (event.id !== current.current) return;
    if (event.type === "speakStart") setPhase("speaking");
    if (event.type === "speakEnd") setPhase("idle");
    if (event.type === "error") {
      setPhase("idle");
      setNote(event.code === "audio_blocked" ? "Touchez l’avatar pour autoriser le son, puis réécoutez." : "Le son n’a pas pu être joué.");
    }
  }, []);

  useEffect(() => () => { turn.current += 1; void Speech.stop(); }, []);
  return { phase, note, speak, stop, onStageEvent };
}
