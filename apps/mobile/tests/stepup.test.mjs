import assert from "node:assert/strict";
import { test } from "node:test";

import { OwnerNotConfirmed, readOwnerCheck, runStepUp } from "../src/security/stepupFlow.ts";

const steps = (check) => {
  const signed = [];
  return {
    signed,
    challenge: async () => ({ challenge_id: "c1", message: "credo.v1|c1" }),
    confirmOwner: async () => check,
    sign: async (message) => { signed.push(message); return "signature"; },
  };
};

test("the key signs only after the owner is confirmed", async () => {
  const s = steps("confirmed");
  assert.deepEqual(await runStepUp(s), { challenge_id: "c1", signature: "signature" });
  assert.deepEqual(s.signed, ["credo.v1|c1"]);
});

for (const check of ["cancelled", "failed", "no_lock"]) {
  test(`biometric or passcode ${check}: nothing is signed`, async () => {
    const s = steps(check);
    await assert.rejects(runStepUp(s), (error) => error instanceof OwnerNotConfirmed && error.check === check);
    assert.equal(s.signed.length, 0);
  });
}

test("the system answer is read strictly", () => {
  assert.equal(readOwnerCheck(true, { success: true }), "confirmed");
  assert.equal(readOwnerCheck(true, { success: false, error: "user_cancel" }), "cancelled");
  assert.equal(readOwnerCheck(true, { success: false, error: "lockout" }), "failed");
  assert.equal(readOwnerCheck(true, { success: "true" }), "failed");
  assert.equal(readOwnerCheck(true, undefined), "failed");
  assert.equal(readOwnerCheck(false, { success: true }), "no_lock");
});
