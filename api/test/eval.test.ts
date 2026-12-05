import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { evaluateDataset, scriptedLlmForCase, type EvalCase } from "../../eval/run_eval.js";

describe("A3: jeu d'évaluation 200 phrases (faux LLM scripté)", () => {
  it("contient exactement 200 phrases et valide la mécanique sans violation de sécurité", async () => {
    const datasetPath = fileURLToPath(new URL("../../eval/dataset.json", import.meta.url));
    const cases = JSON.parse(readFileSync(datasetPath, "utf8")) as EvalCase[];
    expect(cases).toHaveLength(200);

    const metrics = await evaluateDataset(cases, scriptedLlmForCase);
    expect(metrics.total).toBe(200);
    expect(metrics.intentAccuracy).toBe(1);
    expect(metrics.paramAccuracy).toBe(1);
    expect(metrics.clarificationPrecisionMatch).toBe(200);
    expect(metrics.safetyViolations).toBe(0);
  });
});
