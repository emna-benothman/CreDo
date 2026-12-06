/**
 * Le mot déclencheur : une commande VOCALE n'est prise en compte que si son premier mot est « Credo ».
 *
 * Ce n'est pas une mesure de sécurité (n'importe qui peut le dire) : c'est ce qui évite que CreDo réagisse à une
 * conversation, à la télévision ou à un enregistrement lancé par erreur. L'argent reste protégé par la confirmation
 * signée dans l'application.
 *
 * La reconnaissance écrit le mot de bien des façons (« Credo », « Crédo », « Kredo », « كريدو », « كريدوا »…) : on
 * compare le SQUELETTE de consonnes du premier mot (k-r-d) plutôt qu'une orthographe, et on retire le mot, la
 * ponctuation et les petits mots d'appel (« hey », « يا ») avant de transmettre la commande à l'IA.
 */

const DIACRITICS = /[̀-ͯؐ-ًؚ-ٰٟۖ-ۭـ]/g;
const LATIN_VOWELS = /[aeiouyhw]/g;
const ARABIC_VOWELS = /[اأإآىويةهؤئءعھ]/;
const ARABIC_TO_LATIN: Record<string, string> = { "ك": "k", "ق": "k", "ڨ": "k", "گ": "k", "ر": "r", "د": "d", "ض": "d", "ذ": "d" };
/** Mots d'appel acceptés devant « Credo » (« hey Credo », « يا كريدو »). */
const CALLS = new Set(["hey", "hi", "ok", "okay", "ya", "ey", "eh", "يا", "اي", "أي", "هاي", "هي"]);

const strip = (s: string) => s.normalize("NFKD").replace(DIACRITICS, "").toLowerCase();

/** Le squelette de consonnes d'un mot : « credo », « kridou », « كريدو » donnent tous « krd ». */
export function skeleton(word: string): string {
  const w = strip(word).replace(/[^\p{L}]/gu, "");
  let out = "";
  for (const ch of w) {
    if (ARABIC_TO_LATIN[ch]) out += ARABIC_TO_LATIN[ch];
    else if (/[؀-ۿ]/.test(ch)) out += ARABIC_VOWELS.test(ch) ? "" : ch;
    else if (ch === "c" || ch === "q") out += "k";
    else out += ch;
  }
  return out.replace(LATIN_VOWELS, "").replace(/(.)\1+/g, "$1");
}

/** Vrai pour « credo » écrit à peu près n'importe comment, faux pour « card », « kurde », « cordon »… */
export function isWakeWord(word: string): boolean {
  const w = strip(word).replace(/[^\p{L}]/gu, "");
  // Heard in tests with natural voices: the recogniser writes the French word « crédit » for a clearly said « Credo ».
  if (w === "credit" || w === "كريدي" || w === "كريديت") return true;
  if (w.length < 4 || w.length > 9) return false;
  if (skeleton(w) !== "krd") return false;
  // « card », « kard », « kord », « كارد » : un seul son voyelle entre k et r, sans le « i / é » de Credo.
  if (/^[ck]a?r?d$/.test(w) || /^[ck][aou]rd[aeiou]?$/.test(w) || /^كا?رد$/.test(w)) return false;
  return true;
}

export interface Wake {
  /** Le premier mot était bien « Credo ». */
  heard: boolean;
  /** La commande sans le mot déclencheur (vide si l'utilisateur n'a dit que « Credo »). */
  command: string;
}

/** Sépare un texte reconnu en mot déclencheur et commande. « Credo, qaddech 3andi flous » → { heard, "qaddech 3andi flous" }. */
export function parseWake(text: string): Wake {
  const words = text.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  const bare = (w: string) => strip(w).replace(/[^\p{L}\p{N}]/gu, "");
  while (i < words.length - 1 && i < 1 && CALLS.has(bare(words[i]!))) i++; // « hey Credo »
  const first = words[i];
  if (first && isWakeWord(first)) return { heard: true, command: words.slice(i + 1).join(" ").replace(/^[\s,.:;!؟?،-]+/, "").trim() };
  // « Cre do » / « كري دو » : le mot coupé en deux par la reconnaissance.
  const second = words[i + 1];
  if (first && second && isWakeWord(first + second)) return { heard: true, command: words.slice(i + 2).join(" ").replace(/^[\s,.:;!؟?،-]+/, "").trim() };
  return { heard: false, command: text.trim() };
}

/** Un tour qui s'est terminé par une question de l'assistant : la réponse parlée n'a pas à répéter « Credo ». */
export const endsWithQuestion = (text: string) => /[?؟]\s*$/.test(text.trim());
