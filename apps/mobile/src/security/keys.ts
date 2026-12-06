/**
 * ECDSA P-256 device key operations (pure functions, shared with the Node tests).
 *
 * This is the "software" tier of SECURITY_AND_PRIVACY.md: the key is generated in
 * JavaScript and kept in SecureStore. It is not a Secure Enclave key.
 */
import { p256 } from "@noble/curves/nist.js";

// DER header of a SubjectPublicKeyInfo for an uncompressed P-256 point.
const SPKI_HEADER = "3059301306072a8648ce3d020106082a8648ce3d030107034200";
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    out += ALPHABET[a >> 2] + ALPHABET[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? "=" : ALPHABET[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? "=" : ALPHABET[c & 63];
  }
  return out;
}

export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0, bits = 0, index = 0;
  for (const char of clean) {
    buffer = (buffer << 6) | ALPHABET.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[index++] = (buffer >> bits) & 255;
    }
  }
  return out;
}

const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16));

/** `seed` must be at least 48 cryptographically random bytes. */
export function createSecretKey(seed: Uint8Array): Uint8Array {
  return p256.utils.randomSecretKey(seed);
}

export function publicKeySpki(secret: Uint8Array): string {
  const header = fromHex(SPKI_HEADER);
  const point = p256.getPublicKey(secret, false);
  const spki = new Uint8Array(header.length + point.length);
  spki.set(header);
  spki.set(point, header.length);
  return toBase64(spki);
}

/** DER signature over SHA-256 of the UTF-8 message, base64. */
export function signMessage(secret: Uint8Array, message: string): string {
  const bytes = new TextEncoder().encode(message);
  return toBase64(p256.sign(bytes, secret, { format: "der" }));
}
