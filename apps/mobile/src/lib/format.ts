/** Money is integer millimes everywhere. These helpers only turn it into text and back. */

export const MAX_MILLIMES = 5_000_000;

export function formatAmount(millimes: number): string {
  const absolute = Math.abs(Math.trunc(millimes));
  const dinars = Math.floor(absolute / 1000).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const rest = (absolute % 1000).toString().padStart(3, "0");
  return `${millimes < 0 ? "−" : ""}${dinars},${rest}`;
}

export const formatDT = (millimes: number) => `${formatAmount(millimes)} DT`;

/**
 * "12,5" -> 12500. Returns null for anything that is not a positive amount with at
 * most three decimals. Parsed as text so that no floating point rounding happens.
 */
export function parseAmount(text: string): number | null {
  const match = /^(\d{1,7})(?:[.,](\d{0,3}))?$/.exec(text.replace(/\s/g, ""));
  if (!match) return null;
  const value = Number(match[1]) * 1000 + Number((match[2] ?? "").padEnd(3, "0"));
  return value > 0 ? value : null;
}

export function amountError(text: string, balance?: number): string | null {
  const value = parseAmount(text);
  if (value === null) return "Saisissez un montant valide, par exemple 12,500.";
  if (value > MAX_MILLIMES) return "Maximum 5 000 DT par opération dans la démonstration.";
  if (balance !== undefined && value > balance) return "Solde insuffisant.";
  return null;
}

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const DAYS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const two = (n: number) => n.toString().padStart(2, "0");

export function formatDate(iso: string): string {
  const d = new Date(iso);
  return `${two(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return `${formatDate(iso)} · ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export const dayLetter = (isoDate: string) => DAYS[new Date(`${isoDate}T12:00:00`).getDay()];

/** The first day of the month `back` months ago, and the first day of the following one, minus one. */
export function monthRange(back: number, today = new Date()): { from: string; to: string; label: string } {
  const first = new Date(today.getFullYear(), today.getMonth() - back, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const iso = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  return { from: iso(first), to: iso(last), label: MONTHS[first.getMonth()] };
}

export function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("");
}
