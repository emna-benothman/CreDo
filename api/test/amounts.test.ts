import { describe, it, expect } from "vitest";
import { parseAmount, formatDT } from "../src/domain/amounts.js";

const ok = (s: string, m: number) =>
  it(`"${s}" -> ${m}`, () => expect(parseAmount(s)).toEqual({ status: "ok", millimes: m }));
const amb = (s: string) =>
  it(`ambigu: "${s}"`, () => expect(parseAmount(s).status).toBe("ambiguous"));
const none = (s: string) =>
  it(`aucun: "${s}"`, () => expect(parseAmount(s).status).toBe("none"));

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
  ok("ابعث عشرين دينار", 20000);
  it("millimes décimaux = ambigu", () => expect(parseAmount("1,5 millimes").status).toBe("ambiguous"));
});
describe("formatDT", () => {
  it("formate", () => { expect(formatDT(125500)).toBe("125,500 DT"); expect(formatDT(20000)).toBe("20,000 DT"); });
});

describe("A3: 100+ variantes derja, français, mélange, décimales et cas ambigus", () => {
  // --- Chiffres, TND, décimales, millimes (30) ---
  ok("1 DT", 1000);
  ok("5 tnd", 5000);
  ok("10tnd", 10000);
  ok("15 dinnar", 15000);
  ok("42 dinars", 42000);
  ok("99 dinars", 99000);
  ok("100dt", 100000);
  ok("250 DT", 250000);
  ok("499 dinars", 499000);
  ok("500 dt", 500000);
  ok("1,2 dinar", 1200);
  ok("1.25 dinars", 1250);
  ok("3,750 DT", 3750);
  ok("0,1 dinar", 100);
  ok("0.050 dt", 50);
  ok("0,005 dt", 5);
  ok("12,345 tnd", 12345);
  ok("99.999 dinars", 99999);
  ok("100 millimes", 100);
  ok("250millimes", 250);
  ok("750 millim", 750);
  ok("1500 millimes", 1500);
  ok("50 dinars deux cent cinquante millimes", 50250);
  ok("10 dinars cent millimes", 10100);
  ok("5 dinars cinq cents", 5500);
  ok("20 dinars deux cents millimes", 20200);
  ok("30 dt trois cents", 30300);
  ok("1 dinar cinquante millimes", 1050);
  ok("75,5 dinars", 75500);
  ok("0,250 dinar", 250);

  // --- Derja romanisé & formulations avec "w" / "wa" / "we" (35) ---
  ok("wahed dinar", 1000);
  ok("wahd dinar", 1000);
  ok("zouj dinar", 2000);
  ok("tleta dinar", 3000);
  ok("tlata dinars", 3000);
  ok("thlatha dt", 3000);
  ok("arbaa dinar", 4000);
  ok("khamsa dinar", 5000);
  ok("sitta dinar", 6000);
  ok("sab3a dinar", 7000);
  ok("sabaa dinar", 7000);
  ok("thmanya dinar", 8000);
  ok("tmanya dt", 8000);
  ok("tes3a dinar", 9000);
  ok("tis3a dinar", 9000);
  ok("achra dinar", 10000);
  ok("ashra dinar", 10000);
  ok("hdhech dinar", 11000);
  ok("hdech dinar", 11000);
  ok("tnech dinar", 12000);
  ok("tnach dt", 12000);
  ok("thlatach dinar", 13000);
  ok("arba3tach dinar", 14000);
  ok("khamstach dinar", 15000);
  ok("stach dinar", 16000);
  ok("sabatach dinar", 17000);
  ok("tmantach dinar", 18000);
  ok("tsa3tach dinar", 19000);
  ok("wahed w 3echrin dinar", 21000);
  ok("thletha wa thlathin dinar", 33000);
  ok("arba3a we arba3in dinar", 44000);
  ok("sab3a w khamsin dinar", 57000);
  ok("thmanya w sittin dt", 68000);
  ok("tes3a w sab3in dinar", 79000);
  ok("khamsa w thmanin dinar", 85000);

  // --- Centaines derja + français + mélanges derja/français (25) ---
  ok("sitta w tes3in dinar", 96000);
  ok("miya dinar", 100000);
  ok("mia dinar", 100000);
  ok("miyya dt", 100000);
  ok("miya w khamsin dinar", 150000);
  ok("miya w 3echrin dinar", 120000);
  ok("mitin dinar", 200000);
  ok("mitine w khamsa dinar", 205000);
  ok("arba3a miya dinar", 400000);
  ok("khamsa miya dinar", 500000);
  ok("ab3ath vingt dinars l Sarra", 20000);
  ok("envoie khamsin dinar à Sarra", 50000);
  ok("paye 3echrin dinar pour STEG", 20000);
  ok("soixante-douze dinars", 72000);
  ok("soixante-quinze dinars", 75000);
  ok("quatre-vingt-un dinars", 81000);
  ok("quatre-vingt-douze dinars", 92000);
  ok("cent un dinars", 101000);
  ok("cent cinquante dinars", 150000);
  ok("deux cent trente-quatre dinars", 234000);
  ok("trois cents dinars", 300000);
  ok("quatre cent quatre-vingts dinars", 480000);
  ok("cinq cents dinars", 500000);
  ok("tlet miya w khamsa w 3echrin dinar", 325000);
  ok("miya w sab3in dinar khamsa miya millime", 170500);

  // --- Cas ambigus : auto-corrections, mille/alf, trop de décimales (22) ---
  amb("envoie 20 dinars... non 30 dinars");
  amb("ab3ath 20 dt non 30 dt");
  amb("zouz dinar la la thletha dinar");
  amb("3echrin dinar non khamsin dinar");
  amb("vingt dinars ou trente dinars");
  amb("10 DT ou 15 DT");
  amb("50 dinars... pardon 60 dinars");
  amb("khamsa dinar non achra dinar");
  amb("12,5 dinars ou 15 dinars");
  amb("mille dt");
  amb("deux mille dinars");
  amb("alf dinar");
  amb("elf dt");
  amb("alef dinar");
  amb("zouz alf dinar");
  amb("12,3456 dinars");
  amb("0,1234 dt");
  amb("2,5 millimes");
  amb("10.25 millimes");
  amb("20 dinars ou 10,5 dt");
  amb("50 dinars 250 millimes");
  amb("10 dinars et 20 dinars");
  amb("cent dinars ou deux cents dinars");

  // --- Cas sans montant exploitable ("none") (8) ---
  none("qaddech 3andi flous");
  none("montre mes dépenses de la semaine");
  none("envoie de l'argent à Sarra");
  none("ab3ath flous l Ahmed");
  none("3ayyet el opération");
  none("ابعث فلوس لسارة");
  none("envoie 20 à Sarra");
  none("ouvre mon historique");
});

describe("P5: montants en alphabet arabe (MSA et derja tunisien)", () => {
  ok("واحد دينار", 1000);
  ok("زوز دينار", 2000);
  ok("ثلاثة دنانير", 3000);
  ok("خمسة دينار", 5000);
  ok("عشرة دينار", 10000);
  ok("خمسطاش دينار", 15000);
  ok("عشرين دينار", 20000);
  ok("زوز وعشرين دينار", 22000);
  ok("خمسة وثلاثين دينار", 35000);
  ok("خمسين دينار", 50000);
  ok("مية دينار", 100000);
  ok("مية وخمسين دينار", 150000);
  ok("ميتين دينار", 200000);
  ok("ثلاثمية وخمسين دينار", 350000);
  ok("خمسمية دينار", 500000);
  ok("مية وخمسة وعشرين دينار وخمسمية", 125500);
  ok("٢٠ دينار", 20000);
  ok("٥٠٠ مليم", 500);
  ok("١٢٫٥٠٠ دينار", 12500);
  ok("نص دينار", 500);
  ok("عشرين دينار ونص", 20500);
  ok("خَمْسِينْ دِينَار", 50000);
  amb("ألف دينار");
  amb("عشرين دينار لا ثلاثين دينار");
  amb("١٠ دينار أو ١٥ دينار");
  none("قداش عندي فلوس");
  none("ابعث خمسة لسارة");
});
