import { createHmac, timingSafeEqual } from "node:crypto";

const b64 = (b: Buffer) => b.toString("base64url");

export function signToken(userId: string, secret: string, ttlSec = 3600, nowMs = Date.now()): string {
  const payload = b64(Buffer.from(JSON.stringify({ sub: userId, exp: Math.floor(nowMs / 1000) + ttlSec })));
  const sig = b64(createHmac("sha256", secret).update(payload).digest());
  return `${payload}.${sig}`;
}

const MAX_TOKEN_LEN = 2048;

export function verifyToken(token: string, secret: string, nowMs = Date.now()): string | null {
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LEN) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;
  const expected = createHmac("sha256", secret).update(payload).digest();
  let given: Buffer;
  try { given = Buffer.from(sig, "base64url"); } catch { return null; }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const { sub, exp } = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (typeof sub !== "string" || sub.length === 0 || typeof exp !== "number" || exp * 1000 < nowMs) return null;
    return sub;
  } catch { return null; }
}

/**
 * Vérificateur d'authentification d'appareil exigé par /confirm.
 * PRODUCTION : implémenter WebAuthn/passkeys (ex. @simplewebauthn/server).
 */
export interface DeviceAuth { verify(userId: string, headers: Record<string, unknown>): Promise<boolean> }

/** DEV UNIQUEMENT : PIN partagé. Refuse de se construire en production. */
export class DevPinDeviceAuth implements DeviceAuth {
  constructor(private pin: string) {
    if (process.env.NODE_ENV === "production") throw new Error("DevPinDeviceAuth interdit en production : implémentez WebAuthn.");
    if (pin.length < 4) throw new Error("DevPinDeviceAuth : PIN de 4 caractères minimum.");
  }
  async verify(_u: string, headers: Record<string, unknown>) {
    const raw = headers["x-dev-pin"];
    if (typeof raw !== "string" || raw.length === 0) return false;
    const a = Buffer.from(raw), b = Buffer.from(this.pin);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
