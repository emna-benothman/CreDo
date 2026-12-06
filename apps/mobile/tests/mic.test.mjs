import test from "node:test";
import assert from "node:assert/strict";

import { micState } from "../src/features/assistant/micPermission.ts";

test("the microphone question is shown until it is granted, and Settings is offered once the phone stops asking", () => {
  assert.equal(micState({ granted: true, status: "granted", canAskAgain: true }), "granted");
  assert.equal(micState({ granted: false, status: "undetermined", canAskAgain: true }), "ask");
  assert.equal(micState({ granted: false, status: "denied", canAskAgain: true }), "ask");
  assert.equal(micState({ granted: false, status: "denied", canAskAgain: false }), "blocked");
  assert.equal(micState({ granted: false }), "ask");
});
