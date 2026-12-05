/**
 * Extraction DÉTERMINISTE d'un montant à partir d'une transcription.
 * Sert de contre-vérification du LLM : jamais de flottants, tout en millimes entiers.
 * Politique : en cas de doute, on renvoie "ambiguous" (l'assistant redemande).
 * Limite connue : l'alphabet arabe n'est pas encore géré (=> "none").
 * À étendre avec VOS enregistrements réels (voir ml/README.md).
 */
export type AmountParse =
  | { status: "ok"; millimes: number }
  | { status: "ambiguous"; reason: string }
  | { status: "none" };

const strip = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const NUM: Record<string, number> = {
  zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9,
  dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16,
  vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60,
  septante: 70, huitante: 80, nonante: 90,
  // derja romanisé
  wahed: 1, wahd: 1, zouz: 2, zouj: 2, thletha: 3, tleta: 3, tlata: 3, thlatha: 3, tlet: 3, thlet: 3, tlat: 3,
  arba3a: 4, arbaa: 4, khamsa: 5, sitta: 6, sab3a: 7, sabaa: 7, thmanya: 8, tmanya: 8,
  tes3a: 9, tis3a: 9, tesaa: 9, achra: 10, ashra: 10,
  hdhech: 11, hdech: 11, tnech: 12, tnach: 12, thlatach: 13, tlatach: 13, arba3tach: 14,
  khamstach: 15, khamestach: 15, stach: 16, sabatach: 17, tmantach: 18, tsa3tach: 19,
  "3echrin": 20, achrin: 20, ashrin: 20, thlathin: 30, tlatin: 30, thalathin: 30,
  arba3in: 40, arbain: 40, khamsin: 50, sittin: 60, sab3in: 70, thmanin: 80, tmanin: 80,
  tes3in: 90, tis3in: 90,
};
const MULT100 = new Set(["cent", "cents", "miya", "mia", "miyya"]);
const TWO_HUNDRED = new Set(["mitine", "mitin"]);
const THOUSAND = new Set(["mille", "milles", "alf", "elf", "alef"]);
const CONJ = new Set(["et", "w", "wa", "we"]);
const DINAR = new Set(["dinar", "dinars", "dt", "tnd", "dinnar"]);
const MILLIME = new Set(["millime", "millimes", "millim"]);
const DEC = /^\d+[.,]\d+$/;
const INT = /^\d+$/;

const isNumTok = (t: string) =>
  t in NUM || MULT100.has(t) || TWO_HUNDRED.has(t) || THOUSAND.has(t) || INT.test(t) || DEC.test(t);

type Run = { value: number } | { ambiguous: string };

function evalRun(run: string[]): Run {
  let chunk = 0;
  let prev = "";
  for (const tok of run) {
    if (CONJ.has(tok)) continue;
    if (THOUSAND.has(tok)) return { ambiguous: "thousand_word" };
    if (DEC.test(tok)) return { ambiguous: "decimal_in_run" };
    if (INT.test(tok)) chunk += Number(tok);
    else if (MULT100.has(tok)) chunk = (chunk === 0 ? 1 : chunk) * 100;
    else if (TWO_HUNDRED.has(tok)) chunk += 200;
    else if ((tok === "vingt" || tok === "vingts") && prev === "quatre") chunk = chunk - 4 + 80;
    else chunk += NUM[tok] ?? 0;
    prev = tok;
  }
  return { value: chunk };
}

function decimalToMillimes(tok: string): number | null {
  const [i = "0", f = ""] = tok.replace(",", ".").split(".");
  if (f.length > 3) return null;
  return Number(i) * 1000 + Number(f.padEnd(3, "0"));
}

export function parseAmount(text: string): AmountParse {
  const t = strip(text).replace(/(\d)(dt|tnd|dinars?|millimes?)\b/g, "$1 $2");
  const tokens = t.match(/\d+[.,]\d+|[a-z0-9]+/g) ?? [];
  const found = new Set<number>();
  let i = 0;
  while (i < tokens.length) {
    if (!isNumTok(tokens[i]!)) { i++; continue; }
    let j = i;
    const run: string[] = [];
    while (j < tokens.length) {
      const tk = tokens[j]!;
      if (isNumTok(tk)) { run.push(tk); j++; }
      else if (CONJ.has(tk) && j + 1 < tokens.length && isNumTok(tokens[j + 1]!)) { run.push(tk); j++; }
      else break;
    }
    const unit = tokens[j];
    const isDinar = unit !== undefined && DINAR.has(unit);
    const isMillime = unit !== undefined && MILLIME.has(unit);
    if (!isDinar && !isMillime) { i = j; continue; } // nombre sans unité : ignoré

    let millimes: number;
    if (run.length === 1 && DEC.test(run[0]!)) {
      if (isMillime) return { status: "ambiguous", reason: "decimal_millimes" };
      const m = decimalToMillimes(run[0]!);
      if (m === null) return { status: "ambiguous", reason: "too_many_decimals" };
      millimes = m;
    } else {
      const r = evalRun(run);
      if ("ambiguous" in r) return { status: "ambiguous", reason: r.ambiguous };
      millimes = isDinar ? r.value * 1000 : r.value;
    }
    j++; // consomme l'unité

    if (isDinar) {
      // partie millimes : "125 dinars cinq cents" ou "100 dinars cinquante millimes"
      let k = j;
      const run2: string[] = [];
      while (k < tokens.length && isNumTok(tokens[k]!) && !INT.test(tokens[k]!) && !DEC.test(tokens[k]!)) {
        run2.push(tokens[k]!); k++;
      }
      if (run2.length) {
        const r2 = evalRun(run2);
        const explicit = k < tokens.length && MILLIME.has(tokens[k]!);
        if ("value" in r2 && ((explicit && r2.value < 1000) || (r2.value >= 100 && r2.value < 1000))) {
          millimes += r2.value;
          j = explicit ? k + 1 : k;
        }
      }
    }
    found.add(millimes);
    i = j;
  }
  if (found.size === 0) return { status: "none" };
  if (found.size > 1) return { status: "ambiguous", reason: "multiple_amounts" };
  return { status: "ok", millimes: [...found][0]! };
}

export function formatDT(millimes: number): string {
  const sign = millimes < 0 ? "-" : "";
  const a = Math.abs(millimes);
  return `${sign}${Math.floor(a / 1000)},${String(a % 1000).padStart(3, "0")} DT`;
}
