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
  current = (await storage.get(KEY)) || defaultApiOrigin();
  return current;
}

export const apiOrigin = () => current ?? defaultApiOrigin();

export async function saveApiOrigin(value: string): Promise<void> {
  const clean = value.trim().replace(/\/+$/, "");
  if (clean) await storage.set(KEY, clean);
  else await storage.remove(KEY);
  current = clean || defaultApiOrigin();
}
