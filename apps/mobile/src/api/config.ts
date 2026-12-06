import Constants from "expo-constants";

import { storage } from "@/security/storage";

const KEY = "credo.api";
let current: string | null = null;

/** The computer running Expo usually also runs the backend, on port 8000. */
export function defaultApiOrigin(): string {
  if (process.env.EXPO_PUBLIC_API_URL) return process.env.EXPO_PUBLIC_API_URL;
  const host = Constants.expoConfig?.hostUri?.split(":")[0];
  return `http://${host || "localhost"}:8000`;
}

export async function loadApiOrigin(): Promise<string> {
  let saved = await storage.get(KEY);
  // Port 8081 is Expo's bundler, never the CreDo backend: a saved address ending in it is a mistake, so forget it.
  if (saved && /:8081$/.test(saved.trim().replace(/\/+$/, ""))) { await storage.remove(KEY); saved = null; }
  current = saved || defaultApiOrigin();
  return current;
}

export const apiOrigin = () => current ?? defaultApiOrigin();

export async function saveApiOrigin(value: string): Promise<void> {
  const clean = value.trim().replace(/\/+$/, "");
  if (/:8081$/.test(clean)) throw new Error("Le port 8081 est celui d’Expo. L’adresse du serveur CreDo se termine par :8000.");
  if (clean) await storage.set(KEY, clean);
  else await storage.remove(KEY);
  current = clean || defaultApiOrigin();
}
