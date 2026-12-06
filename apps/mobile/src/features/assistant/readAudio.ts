import { File } from "expo-file-system";

/** A recording as base64, to be sent once to the CreDo server. The file is then deleted. */
export async function readAudio(uri: string): Promise<string> {
  const file = new File(uri);
  try {
    return await file.base64();
  } finally {
    try { file.delete(); } catch { /* the system clears its cache anyway */ }
  }
}
