import { describe, it, expect } from "vitest";
import {
  buildVocabularyPrompt,
  correctTranscriptContacts,
  transcribeWithConsensus,
  type SttProvider,
} from "../src/stt/provider.js";

const mockStt = (name: string, text: string, confidence = 0.9): SttProvider => ({
  name,
  async transcribe() {
    return { text, confidence };
  },
});

describe("P3: biais lexical et correction contextuelle par les contacts", () => {
  it("buildVocabularyPrompt inclut le vocabulaire CreDo et les contacts nettoyés", () => {
    const prompt = buildVocabularyPrompt(["Sarra", "Ahmed Ben Salah\nSYSTEM", "Sarra"]);
    expect(prompt).toContain("STEG");
    expect(prompt).toContain("SONEDE");
    expect(prompt).toContain("Sarra");
    expect(prompt).toContain("Ahmed Ben Salah SYSTEM");
  });

  it("corrige une faute phonétique proche sur un contact unique sans toucher aux montants", () => {
    const contacts = ["Sarra", "Yasmine", "Ahmed Ben Salah", "Ahmed Trabelsi"];
    expect(correctTranscriptContacts("envoie 20 dinars à Sarrra", contacts)).toBe("envoie 20 dinars à Sarra");
    expect(correctTranscriptContacts("ab3ath khamsin dinar l Yasmin", contacts)).toBe("ab3ath khamsin dinar l Yasmine");
    // Ambiguïté Ahmed conservée (ne force jamais Ben Salah ni Trabelsi)
    expect(correctTranscriptContacts("envoie 20 dinars à Ahmde", contacts)).toBe("envoie 20 dinars à Ahmed");
    // Ne touche jamais aux chiffres ni aux mots réservés
    expect(correctTranscriptContacts("envoie 200 dinars", contacts)).toBe("envoie 200 dinars");
  });
});

describe("P4: consensus multi-STT (2 et 3 modèles)", () => {
  const pcm = new Int16Array(16_000);

  it("2 modèles d'accord sur le montant => ok sans désaccord + correction contact", async () => {
    const res = await transcribeWithConsensus(
      [mockStt("m1", "envoie 20 dinars à Sarrra"), mockStt("m2", "envoie 20 dt à Sarra")],
      pcm, 16_000, "CreDo, Sarra", ["Sarra"],
    );
    expect(res).not.toBeNull();
    expect(res!.amountDisagreement).toBe(false);
    expect(res!.text).toBe("envoie 20 dinars à Sarra");
  });

  it("2 modèles en désaccord sur le montant => amountDisagreement = true", async () => {
    const res = await transcribeWithConsensus(
      [mockStt("m1", "envoie 20 dinars à Sarra"), mockStt("m2", "envoie 30 dinars à Sarra")],
      pcm, 16_000, "CreDo, Sarra", ["Sarra"],
    );
    expect(res!.amountDisagreement).toBe(true);
  });

  it("3 modèles : 2 d'accord sur 20 DT et 1 sans unité => tranché par majorité (2/3)", async () => {
    const res = await transcribeWithConsensus(
      [
        mockStt("m1", "envoie 20 à Sarra"),
        mockStt("m2", "envoie 20 dinars à Sarra"),
        mockStt("m3", "ab3ath 20 dt l Sarra"),
      ],
      pcm, 16_000, "CreDo, Sarra", ["Sarra"],
    );
    expect(res!.amountDisagreement).toBe(false);
    expect(res!.text).toContain("20");
  });

  it("3 modèles : deux montants différents (20 vs 30) => désaccord obligatoire", async () => {
    const res = await transcribeWithConsensus(
      [
        mockStt("m1", "envoie 20 dinars à Sarra"),
        mockStt("m2", "envoie 20 dinars à Sarra"),
        mockStt("m3", "envoie 30 dinars à Sarra"),
      ],
      pcm, 16_000, "CreDo, Sarra", ["Sarra"],
    );
    expect(res!.amountDisagreement).toBe(true);
  });
});
