import { describe, it, expect } from "vitest";
import { parseAmount, formatDT } from "../src/domain/amounts.js";

const ok = (s: string, m: number) =>
  it(`"${s}" -> ${m}`, () => expect(parseAmount(s)).toEqual({ status: "ok", millimes: m }));

describe("chiffres", () => {
  ok("envoie 20 dinars à Ahmed", 20000);
  ok("20 DT", 20000);
  ok("20dt", 20000);
  ok("125,500 dinars", 125500);
  ok("125.5 dinars", 125500);
  ok("0,5 dinar", 500);
  ok("500 millimes", 500);
  ok("3 fois 20 dinars", 20000);
  ok("20 dinars 3 fois", 20000);
  ok("20 dinars, oui 20 dinars", 20000);
});
describe("français en lettres", () => {
  ok("vingt dinars", 20000);
  ok("vingt et un dinars", 21000);
  ok("trente-deux dinars", 32000);
  ok("soixante-dix dinars", 70000);
  ok("quatre-vingts dinars", 80000);
  ok("quatre-vingt-dix dinars", 90000);
  ok("quatre-vingt-quinze dinars", 95000);
  ok("cent dinars", 100000);
  ok("cent vingt-cinq dinars", 125000);
  ok("deux cents dinars", 200000);
  ok("deux cent cinquante dinars", 250000);
  ok("cent vingt-cinq dinars cinq cents", 125500);
  ok("cent dinars cinquante millimes", 100050);
  ok("paye un dinar", 1000);
});
describe("derja romanisé", () => {
  ok("zouz dinar", 2000);
  ok("arba3a dinar", 4000);
  ok("3echrin dinar", 20000);
  ok("khamsin dinar", 50000);
  ok("zouz w 3echrin dinar", 22000);
  ok("khamsa w thlathin dinar", 35000);
  ok("mitine dinar", 200000);
  ok("tlet miya dinar", 300000);
  ok("tlet miya w khamsin dinar", 350000);
});
describe("prudence", () => {
  it("mille = ambigu", () => expect(parseAmount("mille dinars").status).toBe("ambiguous"));
  it("auto-correction = ambigu", () =>
    expect(parseAmount("envoie 20 dinars non 30 dinars").status).toBe("ambiguous"));
  it("pas de montant", () => expect(parseAmount("combien me reste-t-il").status).toBe("none"));
  it("nombre sans unité ignoré", () => expect(parseAmount("envoie vingt à Ahmed").status).toBe("none"));
  it("arabe non géré => none", () => expect(parseAmount("ابعث عشرين دينار").status).toBe("none"));
  it("millimes décimaux = ambigu", () => expect(parseAmount("1,5 millimes").status).toBe("ambiguous"));
});
describe("formatDT", () => {
  it("formate", () => { expect(formatDT(125500)).toBe("125,500 DT"); expect(formatDT(20000)).toBe("20,000 DT"); });
});
