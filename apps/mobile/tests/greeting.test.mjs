import assert from "node:assert/strict";
import { test } from "node:test";

import { runGreeting } from "../src/features/greeting/flow.ts";

const greeting = (over = {}) => ({
  id: "g1", session_id: "s1", provider: "steg", provider_name: "STEG", amount_millimes: 47800, amount: "47.800 TND", icon: "bolt",
  title: "Ya weldi, facturek! 😂", body: "STEG: 47.800 TND. Mazelt ma khallasthech!", display: "…47.800 TND…", spoken: "…سبعة و أربعين دينار…", ...over,
});

/** Fake ports that record what happened, in order. */
function ports(over = {}) {
  const log = [];
  const p = {
    claim: async () => { log.push("claim"); return greeting(); },
    audio: async () => { log.push("audio"); return { mime: "audio/wav", data: "UklGRg==" }; },
    play: async () => { log.push("play"); },
    speak: async (text) => { log.push(`speak:${text}`); },
    announce: (g) => { log.push(`announce:${g.amount}`); },
    ...over,
  };
  return { p, log };
}

test("a parent's greeting shows the toast and plays the server voice, with the same amount", async () => {
  const { p, log } = ports();
  assert.equal(await runGreeting(p), "server_voice");
  assert.deepEqual(log, ["claim", "announce:47.800 TND", "audio", "play"]);
});

test("nothing happens when the server has no greeting (a teenager, a second ask, a reopened session)", async () => {
  const { p, log } = ports({ claim: async () => null });
  assert.equal(await runGreeting(p), "none");
  assert.deepEqual(log, []);
});

test("a refused or unreachable claim shows and says nothing, and does not throw", async () => {
  const { p, log } = ports({ claim: async () => { throw new Error("403 forbidden"); } });
  assert.equal(await runGreeting(p), "none");
  assert.deepEqual(log, []);
});

test("when the server voice is unavailable, the phone reads the same text and the toast stays", async () => {
  const { p, log } = ports({ audio: async () => null });
  assert.equal(await runGreeting(p), "phone_voice");
  assert.deepEqual(log, ["claim", "announce:47.800 TND", `speak:${greeting().spoken}`]);
});

test("audio failure (request fails, or playing fails): the toast is shown and the phone voice reads the text", async () => {
  for (const failing of [{ audio: async () => { throw new Error("502"); } }, { play: async () => { throw new Error("decode"); } }]) {
    const { p, log } = ports(failing);
    assert.equal(await runGreeting(p), "phone_voice");
    assert.ok(log.includes("announce:47.800 TND") && log.includes(`speak:${greeting().spoken}`));
  }
});

test("every voice fails: silent, but the toast was shown and nothing throws", async () => {
  const { p, log } = ports({ audio: async () => null, speak: async () => { throw new Error("no voice installed"); } });
  assert.equal(await runGreeting(p), "silent");
  assert.ok(log.includes("announce:47.800 TND"));
});

test("toast failure: the voice is still played", async () => {
  const { p, log } = ports({ announce: () => { throw new Error("render failed"); } });
  assert.equal(await runGreeting(p), "server_voice");
  assert.deepEqual(log, ["claim", "audio", "play"]);
});

test("SONEDE greeting: the same flow, with its own amount", async () => {
  const sonede = greeting({ provider: "sonede", provider_name: "SONEDE", amount: "23.600 TND", amount_millimes: 23600, icon: "drop" });
  const { p, log } = ports({ claim: async () => sonede });
  assert.equal(await runGreeting(p), "server_voice");
  assert.equal(log[0], "announce:23.600 TND");
});
