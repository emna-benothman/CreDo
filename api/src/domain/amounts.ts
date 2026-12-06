/**
 * Extraction DÉTERMINISTE d'un montant à partir d'une transcription.
 * Sert de contre-vérification du LLM : jamais de flottants, tout en millimes entiers.
 * Gère chiffres, français en lettres, derja romanisé et arabe (alphabet arabe).
 * Politique : en cas de doute, on renvoie "ambiguous" (l'assistant redemande).
 */
export type AmountParse =
  | { status: "ok"; millimes: number }
  | { status: "ambiguous"; reason: string }
  | { status: "none" };

const AR_DIACRITICS = /[\u064B-\u065F\u0670\u0640]/g;
const HINDU_DIGITS: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
};

const strip = (s: string) =>
  s
    .replace(/[٠-٩]/g, (d) => HINDU_DIGITS[d]!)
    .replace(/٫/g, ".")
    .replace(AR_DIACRITICS, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/(\d)[\u060C]/g, "$1,")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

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
  // arabe (MSA & derja)
  "صفر": 0, "واحد": 1, "واحدة": 1, "احد": 1, "اثنين": 2, "اثنان": 2, "زوز": 2, "زوج": 2,
  "ثلاثة": 3, "ثلاث": 3, "تلاثة": 3, "تلاتة": 3, "تلات": 3,
  "اربعة": 4, "اربع": 4, "خمسة": 5, "خمس": 5, "ستة": 6, "ست": 6,
  "سبعة": 7, "سبع": 7, "ثمانية": 8, "ثمان": 8, "تمنية": 8,
  "تسعة": 9, "تسع": 9, "عشرة": 10, "عشر": 10,
  "احداش": 11, "حداش": 11, "اثناش": 12, "ثناش": 12, "تلطاش": 13, "ثلاثطاش": 13,
  "اربعطاش": 14, "خمسطاش": 15, "ستطاش": 16, "ستاش": 16, "سبعطاش": 17, "ثمنطاش": 18, "تمنطاش": 18, "تسعطاش": 19,
  "عشرين": 20, "عشرون": 20, "ثلاثين": 30, "ثلاثون": 30, "تلاتين": 30,
  "اربعين": 40, "اربعون": 40, "خمسين": 50, "خمسون": 50,
  "ستين": 60, "ستون": 60, "سبعين": 70, "سبعون": 70,
  "ثمانين": 80, "ثمانون": 80, "تمنين": 80, "تسعين": 90, "تسعون": 90,
  "ثلاثمية": 300, "تلاتمية": 300, "ثلاثمائة": 300, "ثلثمائة": 300, "ثلاثمئة": 300,
  "اربعمية": 400, "اربعمائة": 400, "اربعمئة": 400,
  "خمسمية": 500, "خمسمائة": 500, "خمسمئة": 500,
  "ستمية": 600, "ستمائة": 600, "ستمئة": 600,
  "سبعمية": 700, "سبعمائة": 700, "سبعمئة": 700,
  "ثمانمية": 800, "تمنمية": 800, "ثمانمائة": 800, "ثمانمئة": 800,
  "تسعمية": 900, "تسعمائة": 900, "تسعمئة": 900,
};
const MULT100 = new Set(["cent", "cents", "miya", "mia", "miyya", "مية", "ميه", "مائة", "مئة"]);
const TWO_HUNDRED = new Set(["mitine", "mitin", "ميتين", "مئتين", "مائتين"]);
const THOUSAND = new Set(["mille", "milles", "alf", "elf", "alef", "الف", "الاف", "الفين"]);
const CONJ = new Set(["et", "w", "wa", "we", "و"]);
const DINAR = new Set(["dinar", "dinars", "dt", "tnd", "dinnar", "دينار", "دنانير", "دت"]);
const MILLIME = new Set(["millime", "millimes", "millim", "مليم", "مليمات"]);
const HALF = new Set(["نص", "نصف"]);
const DEC = /^\d+[.,]\d+$/;
const INT = /^\d+$/;

const isNumTok = (t: string) =>
  t in NUM || MULT100.has(t) || TWO_HUNDRED.has(t) || THOUSAND.has(t) || INT.test(t) || DEC.test(t);

const isHalfTok = (t: string) => HALF.has(t);

function tokenize(text: string): string[] {
  const t = strip(text).replace(/(\d)(dt|tnd|dinars?|millimes?|دينار|دنانير|مليم|مليمات|دت)\b/g, "$1 $2");
  const raw = t.match(/\d+[.,]\d+|[a-z0-9\u0600-\u06FF]+/g) ?? [];
  const out: string[] = [];
  for (const tk of raw) {
    if (
      tk.length > 1 &&
      tk.startsWith("و") &&
      !isNumTok(tk) &&
      !isHalfTok(tk) &&
      (isNumTok(tk.slice(1)) || isHalfTok(tk.slice(1)))
    ) {
      out.push("و", tk.slice(1));
    } else {
      out.push(tk);
    }
  }
  return out;
}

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
  const tokens = tokenize(text);
  const found = new Set<number>();
  let i = 0;
  while (i < tokens.length) {
    if (isHalfTok(tokens[i]!) && i + 1 < tokens.length && DINAR.has(tokens[i + 1]!)) {
      found.add(500);
      i += 2;
      continue;
    }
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
      if (j + 1 < tokens.length && CONJ.has(tokens[j]!) && isHalfTok(tokens[j + 1]!)) {
        millimes += 500;
        j += 2;
      } else {
        // partie millimes : "125 dinars cinq cents", "100 dinars cinquante millimes", "عشرين دينار وخمسمية"
        let k = j;
        const run2: string[] = [];
        while (k < tokens.length) {
          const tk = tokens[k]!;
          if (isNumTok(tk) && !INT.test(tk) && !DEC.test(tk)) { run2.push(tk); k++; }
          else if (CONJ.has(tk) && k + 1 < tokens.length && isNumTok(tokens[k + 1]!) && !INT.test(tokens[k + 1]!) && !DEC.test(tokens[k + 1]!)) {
            run2.push(tk); k++;
          } else break;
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

// ---------------------------------------------------------------------------
// Montants en lettres, en derja tunisienne (écriture arabe), pour la voix.
// Déterministe : le modèle de langage recopie ce texte au lieu de convertir lui-même (il se trompait,
// ex. « اثنين و تسعين » pour 72). Aucune valeur n'est arrondie.
const UNITS = ["", "واحد", "اثنين", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمنية", "تسعة", "عشرة",
  "حداش", "اثناش", "ثلطاش", "أربعطاش", "خمسطاش", "سطاش", "سبعطاش", "ثمنطاش", "تسعطاش"];
const TENS = ["", "", "عشرين", "ثلاثين", "أربعين", "خمسين", "ستين", "سبعين", "ثمانين", "تسعين"];
const HUNDREDS = ["", "مية", "ميتين", "ثلاثمية", "أربعمية", "خمسمية", "ستمية", "سبعمية", "ثمنمية", "تسعمية"];

function below1000(n: number): string {
  const h = Math.floor(n / 100), r = n % 100;
  const parts: string[] = [];
  if (h) parts.push(HUNDREDS[h]!);
  if (r) parts.push(r < 20 ? UNITS[r]! : (r % 10 ? `${UNITS[r % 10]} و ${TENS[Math.floor(r / 10)]}` : TENS[r / 10]!));
  return parts.join(" و ");
}

/** Entier positif -> derja (ex. 772 -> « سبعمية و اثنين و سبعين »). */
export function numberToDerja(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("entier positif attendu");
  if (n === 0) return "صفر";
  const parts: string[] = [];
  const millions = Math.floor(n / 1_000_000), thousands = Math.floor((n % 1_000_000) / 1000), rest = n % 1000;
  if (millions) parts.push(millions === 1 ? "مليون" : millions === 2 ? "زوز ملاين" : `${numberToDerja(millions)} ${millions <= 10 ? "ملاين" : "مليون"}`);
  if (thousands) parts.push(thousands === 1 ? "ألف" : thousands === 2 ? "ألفين" : `${below1000(thousands)} ${thousands <= 10 ? "آلاف" : "ألف"}`);
  if (rest) parts.push(below1000(rest));
  return parts.join(" و ");
}

/** Millimes -> montant prononçable : 772500 -> « سبعمية و اثنين و سبعين دينار و خمسمية مليم ». */
export function millimesToDerja(millimes: number): string {
  const neg = millimes < 0;
  const a = Math.abs(Math.trunc(millimes));
  const d = Math.floor(a / 1000), m = a % 1000;
  const dinars = d === 1 ? "دينار واحد" : d === 2 ? "زوز دينارات" : d ? `${numberToDerja(d)} دينار` : "";
  const mill = m ? `${numberToDerja(m)} مليم` : "";
  const txt = [dinars, mill].filter(Boolean).join(" و ") || "صفر دينار";
  return neg ? `ناقص ${txt}` : txt;
}

/**
 * Ajoute à un résultat d'outil, pour chaque champ « …_millimes » numérique, un champ « …_a_dire » avec le
 * montant déjà écrit en derja (objets de montants compris, ex. by_category_millimes). Ne modifie pas l'entrée.
 */
export function withSpokenAmounts<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => withSpokenAmounts(v)) as T;
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = withSpokenAmounts(v);
    if (!/_?millimes$/i.test(k)) continue;
    const spokenKey = k.replace(/_?millimes$/i, "") + "_a_dire";
    const shownKey = k.replace(/_?millimes$/i, "") + "_affiche"; // ex. « 772,500 DT », pour le texte à l'écran
    if (typeof v === "number" && Number.isFinite(v)) { out[spokenKey] = millimesToDerja(v); out[shownKey] = formatDT(v); }
    else if (v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every((x) => typeof x === "number"))
      out[spokenKey] = Object.fromEntries(Object.entries(v as Record<string, number>).map(([c, x]) => [c, millimesToDerja(x)]));
  }
  return out as T;
}
