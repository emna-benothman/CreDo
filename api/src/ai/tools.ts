import { z } from "zod";
import type { Repo } from "../domain/repo.js";
import { parseAmount, formatDT } from "../domain/amounts.js";
import { scoreRisk } from "../domain/risk.js";

export type UiAction =
  | { type: "navigate"; screen: string }
  | { type: "confirmation"; operation: { id: string; recipientName: string; amountMillimes: number; feeMillimes: number; risk: string; expiresAt: number } };

export interface ToolContext {
  userId: string;            // vient de la SESSION authentifiée, jamais du modèle
  transcript: string;        // dernière phrase de l'utilisateur (donnée non fiable)
  userTranscripts?: string[]; // jusqu'à 3 derniers messages UTILISATEUR bruts (le courant inclus)
  repo: Repo;
  maxVoiceTransferMillimes: number;
  now: () => number;
  uiActions: UiAction[];
}

const SCREENS = ["wallet", "history", "bills", "family", "goals", "stats", "qr"] as const;
const OP_TTL_MS = 2 * 60 * 1000;
const sanitizeLabel = (s: string) => s.replace(/[\u0000-\u001F\u007F]+/g, " ").trim().slice(0, 60);

/** Liste FERMÉE. Aucun outil d'exécution financière n'existe ici : seulement "prepare_*". */
export const TOOL_DEFS = [
  { name: "get_balance", description: "Solde actuel du wallet de l'utilisateur.", input_schema: { type: "object", properties: {} } },
  { name: "list_transactions", description: "Dernières transactions de l'utilisateur.",
    input_schema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 10 } } } },
  { name: "get_spending_summary", description: "Total dépensé par catégorie sur la période.",
    input_schema: { type: "object", properties: { period: { enum: ["week", "month"] } }, required: ["period"] } },
  { name: "navigate_to", description: "Ouvre un écran de l'application.",
    input_schema: { type: "object", properties: { screen: { enum: [...SCREENS] } }, required: ["screen"] } },
  { name: "prepare_transfer",
    description: "PRÉPARE un transfert. N'EXÉCUTE RIEN : l'utilisateur doit confirmer sur l'écran avec l'authentification de son appareil. Le montant est en millimes (1 DT = 1000).",
    input_schema: { type: "object", properties: { recipient_query: { type: "string" }, amount_millimes: { type: "integer", minimum: 100 } },
      required: ["recipient_query", "amount_millimes"] } },
  { name: "cancel_pending", description: "Annule l'opération en attente de l'utilisateur.", input_schema: { type: "object", properties: {} } },
] as const;

const schemas = {
  get_balance: z.object({}).strip(),
  list_transactions: z.object({ limit: z.number().int().min(1).max(10).default(5) }).strip(),
  get_spending_summary: z.object({ period: z.enum(["week", "month"]) }).strip(),
  navigate_to: z.object({ screen: z.enum(SCREENS) }).strip(),
  prepare_transfer: z.object({ recipient_query: z.string().min(1).max(80), amount_millimes: z.number().int() }).strip(),
  cancel_pending: z.object({}).strip(),
} as const;

export async function executeTool(ctx: ToolContext, name: string, rawInput: unknown): Promise<unknown> {
  if (!(name in schemas)) return { error: "unknown_tool" };
  const key = name as keyof typeof schemas;
  const parsed = schemas[key].safeParse(rawInput ?? {});
  if (!parsed.success) return { error: "invalid_arguments" };
  const input = parsed.data as any;

  switch (key) {
    case "get_balance":
      return { balance_millimes: await ctx.repo.getBalance(ctx.userId) };
    case "list_transactions": {
      const txs = await ctx.repo.listTransactions(ctx.userId, input.limit);
      return { transactions: txs.map((t) => ({ ...t, counterparty: sanitizeLabel(t.counterparty) })) };
    }
    case "get_spending_summary": {
      const days = input.period === "week" ? 7 : 30;
      const s = await ctx.repo.spendingSince(ctx.userId, ctx.now() - days * 86_400_000);
      return { period: input.period, total_millimes: s.totalMillimes, by_category_millimes: s.byCategory };
    }
    case "navigate_to":
      ctx.uiActions.push({ type: "navigate", screen: input.screen });
      return { status: "navigating" };
    case "cancel_pending":
      return { cancelled: await ctx.repo.cancelPending(ctx.userId) };
    case "prepare_transfer":
      return prepareTransfer(ctx, input.recipient_query, input.amount_millimes);
  }
}

async function prepareTransfer(ctx: ToolContext, recipientQuery: string, amount: number) {
  if (amount < 100 || amount > ctx.maxVoiceTransferMillimes)
    return { status: "refused", reason: "amount_out_of_voice_range",
      max_millimes: ctx.maxVoiceTransferMillimes, hint: "Proposer d'utiliser l'écran de transfert classique." };

  // Contre-vérification déterministe du montant sur les 3 derniers messages utilisateur (courant inclus).
  const userMessages = (ctx.userTranscripts?.length ? ctx.userTranscripts : [ctx.transcript]).slice(-3);
  const okAmounts: number[] = [];
  for (const msg of userMessages) {
    const heard = parseAmount(msg);
    if (heard.status === "ambiguous")
      return { status: "needs_clarification", reason: `amount_${heard.reason}`, hint: "Redemander le montant exact, en dinars." };
    if (heard.status === "ok") okAmounts.push(heard.millimes);
  }
  if (okAmounts.length === 0)
    return { status: "needs_clarification", reason: "no_amount_heard", hint: "Redemander le montant exact, en dinars." };
  const uniqueAmounts = new Set(okAmounts);
  if (uniqueAmounts.size > 1)
    return { status: "needs_clarification", reason: "amount_multiple_in_history", hint: "Redemander le montant exact, en dinars." };
  if (okAmounts[0] !== amount)
    return { status: "needs_clarification", reason: "amount_mismatch_with_transcript",
      heard_amount: formatDT(okAmounts[0]!), hint: "Demander à l'utilisateur de confirmer le montant." };

  const contacts = await ctx.repo.findContacts(ctx.userId, recipientQuery);
  if (contacts.length === 0) return { status: "recipient_not_found" };
  if (contacts.length > 1)
    return { status: "needs_clarification", reason: "ambiguous_recipient", options: contacts.map((c) => sanitizeLabel(c.displayName)) };
  const rcpt = contacts[0]!;

  const balance = await ctx.repo.getBalance(ctx.userId);
  if (balance < amount) return { status: "insufficient_funds", balance_millimes: balance };

  const first = !(await ctx.repo.hasPaidBefore(ctx.userId, rcpt.id));
  const risk = scoreRisk(amount, first);
  const op = await ctx.repo.createPending({
    userId: ctx.userId, type: "TRANSFER", recipientId: rcpt.id, recipientName: rcpt.displayName,
    amountMillimes: amount, feeMillimes: 0, risk, createdAt: ctx.now(), expiresAt: ctx.now() + OP_TTL_MS,
  });
  ctx.uiActions.push({ type: "confirmation", operation: {
    id: op.id, recipientName: op.recipientName, amountMillimes: op.amountMillimes,
    feeMillimes: op.feeMillimes, risk: op.risk, expiresAt: op.expiresAt } });
  return { status: "pending_confirmation", recipient: sanitizeLabel(rcpt.displayName), amount: formatDT(amount), risk,
    note: "NON EXÉCUTÉ. En attente de la confirmation de l'utilisateur sur l'écran." };
}
