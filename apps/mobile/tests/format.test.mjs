import assert from "node:assert/strict";
import { test } from "node:test";

import { amountError, formatAmount, monthRange, parseAmount } from "../src/lib/format.ts";

test("amounts are parsed as text, without floating point", () => {
  const cases = { "12,5": 12500, "12.500": 12500, "0,001": 1, "1 250": 1250000, "7": 7000, "0.100": 100 };
  for (const [text, millimes] of Object.entries(cases)) assert.equal(parseAmount(text), millimes, text);
});

test("anything doubtful is refused", () => {
  for (const text of ["", "0", "0,000", "-5", "1,2345", "abc", "1e3", "12,5,0", " "]) assert.equal(parseAmount(text), null, text);
});

test("formatting", () => {
  assert.equal(formatAmount(1250000), "1 250,000");
  assert.equal(formatAmount(-6500), "−6,500");
  assert.equal(formatAmount(5), "0,005");
});

test("limits and balance", () => {
  assert.match(amountError("6000"), /5 000/);
  assert.equal(amountError("10", 5000), "Solde insuffisant.");
  assert.equal(amountError("5", 5000), null);
});

test("month ranges cross the year", () => {
  assert.deepEqual(monthRange(1, new Date(2027, 0, 15)), { from: "2026-12-01", to: "2026-12-31", label: "déc." });
});
