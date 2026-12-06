import { getRecordingPermissionsAsync, RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from "expo-audio";
import { useCallback, useEffect, useRef, useState } from "react";

import { Platform } from "react-native";

import { type MicState, micState } from "./micPermission";
import { readAudio } from "./readAudio";
import { mimeOf } from "./voiceProtocol";

export const MAX_SECONDS = 20;
const OPTIONS = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64000 };

/** Press to start, press to stop. Nothing is recorded outside these two presses. */
export function useRecorder(onAudio: (base64: string, mime: string) => Promise<void>) {
  const recorder = useAudioRecorder(OPTIONS);
  const [recording, setRecording] = useState(false);
  const active = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stop = useCallback(async (keep = true) => {
    if (!active.current) return;
    active.current = false;
    if (timer.current) clearTimeout(timer.current);
    setRecording(false);
    await recorder.stop();
    // Give the speaker back: on iPhone a recording session plays through the earpiece.
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    if (keep && recorder.uri) {
      const uri = recorder.uri;
      await onAudio(await readAudio(uri), mimeOf(uri, Platform.OS === "web"));
    }
  }, [onAudio, recorder]);

  /** Where the microphone permission stands, without asking. */
  const permission = useCallback(async (): Promise<MicState> => micState(await getRecordingPermissionsAsync()), []);
  /** Shows the system's own question (the phone only ever shows it once per install, unless it was never answered). */
  const askPermission = useCallback(async (): Promise<MicState> => micState(await requestRecordingPermissionsAsync()), []);

  const start = useCallback(async () => {
    if ((await permission()) !== "granted" && (await askPermission()) !== "granted")
      throw new Error("Le micro n’est pas autorisé. Vous pouvez écrire votre demande.");
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
    active.current = true;
    setRecording(true);
    timer.current = setTimeout(() => void stop(), MAX_SECONDS * 1000);
  }, [recorder, stop]);

  useEffect(() => () => { void stop(false).catch(() => {}); }, [stop]);
  return { recording, start, stop, permission, askPermission };
}
