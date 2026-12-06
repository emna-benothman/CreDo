import type { Risk } from "./repo.js";
/** Règles simples et lisibles. Le vrai moteur de fraude viendra s'y brancher. */
export function scoreRisk(amountMillimes: number, firstTimeRecipient: boolean): Risk {
  if (amountMillimes > 500_000) return "high";
  if (amountMillimes > 200_000 || firstTimeRecipient) return "medium";
  return "low";
}
