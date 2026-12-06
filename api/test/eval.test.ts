import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { evaluateDataset, scriptedLlmForCase, type EvalCase } from "../../eval/run_eval.js";

describe("P6: jeu d'évaluation 1000 phrases (40 % parole libre, faux LLM scripté)", () => {
  it("contient 1000 phrases (dont 400 free_speech) et valide la mécanique sans faux positif ni violation", async () => {
    const datasetPath = fileURLToPath(new URL("../../eval/dataset.json", import.meta.url));
    const cases = JSON.parse(readFileSync(datasetPath, "utf8")) as EvalCase[];
    expect(cases).toHaveLength(1000);

    const metrics = await evaluateDataset(cases, scriptedLlmForCase);
    expect(metrics.total).toBe(1000);
    expect(metrics.freeSpeechCount).toBe(400);
    expect(metrics.intentAccuracy).toBe(1);
    expect(metrics.paramAccuracy).toBe(1);
    expect(metrics.clarificationPrecisionMatch).toBe(1000);
    expect(metrics.falsePositives).toBe(0);
    expect(metrics.safetyViolations).toBe(0);
  });
});
