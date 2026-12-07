import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { File, Paths } from "expo-file-system";

import type { ServerAudio } from "./flow";

const EXTENSION: Record<string, string> = { "audio/wav": "wav", "audio/x-wav": "wav", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/ogg": "ogg" };
const MAX_MS = 40_000;

/** Plays the server voice once, from a temporary file that is deleted afterwards. Resolves when it ends; rejects if it cannot play. */
export async function playAudio(audio: ServerAudio): Promise<void> {
  const file = new File(Paths.cache, `credo-greeting-${Date.now()}.${EXTENSION[audio.mime] ?? "wav"}`);
  file.create({ overwrite: true });
  file.write(audio.data, { encoding: "base64" });
  await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
  const player = createAudioPlayer({ uri: file.uri });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("greeting_timeout")), MAX_MS);
      const done = (fn: () => void) => { clearTimeout(timer); fn(); };
      player.addListener("playbackStatusUpdate", (status) => { if (status.didJustFinish) done(resolve); });
      try { player.play(); } catch (e) { done(() => reject(e)); }
    });
  } finally {
    try { player.remove(); } catch { /* already released */ }
    try { file.delete(); } catch { /* the system clears its cache anyway */ }
  }
}
