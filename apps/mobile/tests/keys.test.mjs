// Signs with the app's own key code; the backend's verifier checks it (see server/tests/test_interop.py).
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { test } from "node:test";

import { createSecretKey, fromBase64, publicKeySpki, signMessage, toBase64 } from "../src/security/keys.ts";

test("base64 round trip", () => {
  for (const length of [0, 1, 2, 3, 31, 32, 65, 91]) {
    const bytes = webcrypto.getRandomValues(new Uint8Array(length));
    assert.equal(toBase64(bytes), Buffer.from(bytes).toString("base64"));
    assert.deepEqual(fromBase64(toBase64(bytes)), bytes);
  }
});

test("public key is a P-256 SPKI the platform accepts, and signatures are DER", async () => {
  const secret = createSecretKey(webcrypto.getRandomValues(new Uint8Array(48)));
  const spki = Buffer.from(publicKeySpki(secret), "base64");
  const key = await webcrypto.subtle.importKey("spki", spki, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(key);
  const signature = Buffer.from(signMessage(secret, "credo.v1|auth|x"), "base64");
  assert.equal(signature[0], 0x30);
});
