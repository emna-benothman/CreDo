/** Browser build (testing only). */
import type { ServerAudio } from "./flow";

export async function playAudio(audio: ServerAudio): Promise<void> {
  const element = new Audio(`data:${audio.mime};base64,${audio.data}`);
  await new Promise<void>((resolve, reject) => {
    element.onended = () => resolve();
    element.onerror = () => reject(new Error("greeting_audio_error"));
    element.play().catch(reject);
  });
}
