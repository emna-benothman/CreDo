import * as Speech from "expo-speech";
import { useCallback, useEffect, useRef, useState } from "react";

import { speechTrack, StageEvent, StageHandle } from "@/features/avatar/stageTypes";

export type VoicePhase = "idle" | "preparing" | "speaking";
type Chunk = { id: string; data: string };

/**
 * Plays what the voice service says. Its sentences arrive one by one as audio; the 3D stage plays
 * them in order and moves the mouth from the sound. When the service has no voice left
 * (`tts_failed`) or the 3D view is unusable, the phone's Tunisian or Arabic system voice reads the text.
 */
export function useAvatarSpeech(stage: React.RefObject<StageHandle | null>) {
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [note, setNote] = useState<string | null>(null);
  const queue = useRef<Chunk[]>([]);
  const playing = useRef<string | null>(null);
  const stageUsable = useRef(false);
  const generation = useRef(0);
  const counter = useRef(0);

  const next = useCallback(() => {
    const chunk = queue.current.shift();
    if (!chunk) { playing.current = null; setPhase("idle"); return; }
    playing.current = chunk.id;
    stage.current?.post({ type: "speak_audio", id: chunk.id, audio_b64: chunk.data });
  }, [stage]);

  const stop = useCallback(() => {
    generation.current += 1;
    queue.current = [];
    playing.current = null;
    void Speech.stop();
    stage.current?.post({ type: "stop" });
    setPhase("idle");
  }, [stage]);

  /** One sentence of audio from the service (base64, any format the WebView can decode). */
  const enqueue = useCallback((data: string) => {
    if (!stageUsable.current) return false;
    queue.current.push({ id: `v${generation.current}-${counter.current++}`, data });
    if (!playing.current) { setPhase("preparing"); next(); }
    return true;
  }, [next]);

  /** The phone's own voice, with approximate mouth movement. */
  const speakWithSystemVoice = useCallback((text: string) => {
    const mine = generation.current;
    const id = `sys${mine}-${counter.current++}`;
    setNote("Voix du téléphone : les lèvres ne suivent pas exactement le son.");
    setPhase("speaking");
    stage.current?.post(speechTrack(text, id));
    const finished = () => { if (mine === generation.current) { setPhase("idle"); stage.current?.post({ type: "stop" }); } };
    Speech.speak(text, { language: "ar-TN", onDone: finished, onError: finished });
  }, [stage]);

  const onStageEvent = useCallback((event: StageEvent) => {
    if (event.type === "loaded") stageUsable.current = true;
    if (event.type === "error" && ["webgl_unavailable", "load_failed", "context_lost"].includes(event.code ?? "")) stageUsable.current = false;
    if (event.id !== playing.current) return;
    if (event.type === "speakStart") setPhase("speaking");
    if (event.type === "speakEnd") next();
    if (event.type === "error") {
      setNote(event.code === "audio_blocked" ? "Touchez l’avatar pour autoriser le son, puis réessayez." : "Le son n’a pas pu être joué.");
      next();
    }
  }, [next]);

  useEffect(() => () => { generation.current += 1; void Speech.stop(); }, []);
  return { phase, note, enqueue, speakWithSystemVoice, stop, onStageEvent, usable: () => stageUsable.current };
}
