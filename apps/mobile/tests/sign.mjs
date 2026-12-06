// Used by server/tests/test_interop.py: sign a message with the app's own key code.
import { webcrypto } from "node:crypto";
import { createSecretKey, publicKeySpki, signMessage } from "../src/security/keys.ts";

const messages = JSON.parse(process.argv[2]);
const secret = createSecretKey(webcrypto.getRandomValues(new Uint8Array(48)));
console.log(JSON.stringify({ public_key: publicKeySpki(secret), signatures: messages.map((m) => signMessage(secret, m)) }));
