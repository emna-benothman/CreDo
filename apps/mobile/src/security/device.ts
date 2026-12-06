import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";

import { createSecretKey, fromBase64, publicKeySpki, signMessage, toBase64 } from "./keys";
import { storage } from "./storage";

const KEY = "credo.devicekey";
let cached: Uint8Array | null = null;

async function secretKey(): Promise<Uint8Array> {
  if (cached) return cached;
  const stored = await storage.get(KEY);
  if (stored) return (cached = fromBase64(stored));
  const secret = createSecretKey(await Crypto.getRandomBytesAsync(48));
  await storage.set(KEY, toBase64(secret));
  return (cached = secret);
}

export async function deviceDescription() {
  return {
    name: (Constants.deviceName ?? (Platform.OS === "web" ? "Navigateur de test" : "Téléphone")).slice(0, 80),
    platform: Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : "web",
    public_key: publicKeySpki(await secretKey()),
    key_tier: "software" as const,
  };
}

export const sign = async (message: string) => signMessage(await secretKey(), message);
