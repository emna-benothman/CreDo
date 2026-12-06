import { describe, it, expect } from "vitest";
import { endsWithQuestion, isWakeWord, parseWake, skeleton } from "../src/voice/wake.js";

describe("mot déclencheur « Credo »", () => {
  it.each(["Credo", "credo", "crédit", "Crido", "Credit,", "CREDO", "Crédo", "Kredo", "Kridou", "cridou", "Credo,", "credo.", "كريدو", "كريدّو", "كريدوا", "قريدو", "كرديو", "كريدي", "كريدو،"])(
    "reconnaît %s", (word) => expect(isWakeWord(word)).toBe(true));

  it.each(["card", "Kurd", "cord", "كارد", "كرد", "creditor", "cadeau", "oui", "qaddech", "قداش", "شنوة", "radio", "کریم", "Sarra"])(
    "ignore %s", (word) => expect(isWakeWord(word)).toBe(false));

  it("réduit les variantes au même squelette", () => {
    expect(new Set(["credo", "kridou", "كريدو", "قريدو"].map(skeleton))).toEqual(new Set(["krd"]));
  });

  it("sépare le mot déclencheur de la commande", () => {
    expect(parseWake("Credo, qaddech 3andi flous ?")).toEqual({ heard: true, command: "qaddech 3andi flous ?" });
    expect(parseWake("كريدو قداش عندي فلوس")).toEqual({ heard: true, command: "قداش عندي فلوس" });
    expect(parseWake("Crédo : ab3ath 20 dinar l Sarra")).toEqual({ heard: true, command: "ab3ath 20 dinar l Sarra" });
    expect(parseWake("credo")).toEqual({ heard: true, command: "" });
  });

  it("accepte un mot d'appel et un mot coupé en deux", () => {
    expect(parseWake("hey Credo solde").heard).toBe(true);
    expect(parseWake("يا كريدو رصيدي").command).toBe("رصيدي");
    expect(parseWake("Cre do solde")).toEqual({ heard: true, command: "solde" });
    expect(parseWake("كري دو رصيدي")).toEqual({ heard: true, command: "رصيدي" });
  });

  it("refuse une commande qui ne commence pas par Credo", () => {
    expect(parseWake("qaddech 3andi flous").heard).toBe(false);
    expect(parseWake("dis credo solde").heard).toBe(false); // le mot doit être le PREMIER
    expect(parseWake("").heard).toBe(false);
  });

  it("repère une question de l'assistant", () => {
    expect(endsWithQuestion("آنهي أحمد؟")).toBe(true);
    expect(endsWithQuestion("Quel Ahmed ?")).toBe(true);
    expect(endsWithQuestion("حضّرتلك تحويل.")).toBe(false);
  });
});
