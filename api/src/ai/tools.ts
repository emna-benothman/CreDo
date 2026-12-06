import { z } from "zod";
import { RepoRefusal, type Repo, type PendingOp, type Child, type Bill, type AccountKind, type OpDetails } from "../domain/repo.js";
import { parseAmount, formatDT } from "../domain/amounts.js";
import { scoreRisk } from "../domain/risk.js";

export type UiAction =
  | { type: "navigate"; screen: string }
  | { type: "confirmation"; operation: {
      id: string; type: PendingOp["type"]; recipientName: string; amountMillimes: number; feeMillimes: number;
      risk: string; expiresAt: number; details?: OpDetails; proposal?: unknown } }
  | { type: "qr"; request: { id: string; amountMillimes: number; expiresAt: number; payload: string } }
  | { type: "cancelled"; count: number }; // l'écran retire la carte de confirmation

export interface ToolContext {
  userId: string;            // vient de la SESSION authentifiée, jamais du modèle
  accountKind?: AccountKind; // vient du backend, jamais du modèle (défaut : adult)
  transcript: string;        // dernière phrase de l'utilisateur (donnée non fiable)
  userTranscripts?: string[]; // jusqu'à 3 derniers messages UTILISATEUR bruts (le courant inclus)
  repo: Repo;
  maxVoiceTransferMillimes: number;
  now: () => number;
  uiActions: UiAction[];
  /** Origine du message : une dictée (STT) ou un texte tapé. */
  source?: "voice" | "text";
}

const SCREENS = ["wallet", "history", "bills", "family", "goals", "stats", "qr"] as const;
const CHILD_SCREENS: ReadonlySet<string> = new Set(["wallet", "history", "goals", "qr"]);
const OP_TTL_MS = 2 * 60 * 1000;
const QR_TTL_MS = 10 * 60 * 1000;
const sanitizeLabel = (s: string) => s.replace(/[\u0000-\u001F\u007F]+/g, " ").trim().slice(0, 60);
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const childQuery = { type: "string", description: "Prénom de l'enfant, ou « fils » / « fille » s'il n'y en a qu'un." };

/** Liste FERMÉE. Aucun outil d'exécution financière n'existe ici : seulement "prepare_*" (confirmation humaine requise). */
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
  { name: "list_bills", description: "Factures connues de l'utilisateur (montant, échéance, statut, source des données).",
    input_schema: { type: "object", properties: {} } },
  { name: "prepare_bill_payment",
    description: "PRÉPARE le paiement d'une facture impayée. N'EXÉCUTE RIEN. Le montant vient de la facture, pas de toi.",
    input_schema: { type: "object", properties: { bill_query: { type: "string", description: "Fournisseur ou type : STEG, SONEDE, internet, téléphone…" } },
      required: ["bill_query"] } },
  { name: "prepare_qr_request",
    description: "Crée une demande de paiement QR pour RECEVOIR de l'argent. Afficher le QR ne veut pas dire que l'argent est reçu.",
    input_schema: { type: "object", properties: { amount_millimes: { type: "integer", minimum: 100 } }, required: ["amount_millimes"] } },
  { name: "get_children_overview", description: "Solde, plafonds et état (gelé ou non) de chaque enfant du parent.",
    input_schema: { type: "object", properties: {} } },
  { name: "get_child_spending", description: "Dépenses d'un enfant par catégorie sur la période.",
    input_schema: { type: "object", properties: { child_query: childQuery, period: { enum: ["week", "month"] } },
      required: ["child_query", "period"] } },
  { name: "prepare_child_allowance",
    description: "PRÉPARE un versement d'argent de poche du parent vers un enfant. N'EXÉCUTE RIEN. Montant en millimes.",
    input_schema: { type: "object", properties: { child_query: childQuery, amount_millimes: { type: "integer", minimum: 100 } },
      required: ["child_query", "amount_millimes"] } },
  { name: "prepare_child_limit",
    description: "PRÉPARE la modification d'UN plafond de dépense d'un enfant (un seul plafond par appel). amount_millimes null = supprimer le plafond. N'EXÉCUTE RIEN.",
    input_schema: { type: "object", properties: {
      child_query: childQuery, period: { enum: ["daily", "weekly", "monthly", "per_transaction"] },
      amount_millimes: { type: ["integer", "null"], minimum: 100 } },
      required: ["child_query", "period", "amount_millimes"] } },
  { name: "prepare_child_freeze",
    description: "PRÉPARE le gel (frozen=true) ou le dégel (frozen=false) des paiements d'un enfant. N'EXÉCUTE RIEN.",
    input_schema: { type: "object", properties: { child_query: childQuery, frozen: { type: "boolean" } },
      required: ["child_query", "frozen"] } },
] as const;

export type ToolName = (typeof TOOL_DEFS)[number]["name"];
/** Un enfant ne peut que consulter ses propres données, naviguer et recevoir (QR). Jamais payer ni transférer par la voix. */
const CHILD_TOOLS: ReadonlySet<string> = new Set(["get_balance", "list_transactions", "get_spending_summary", "navigate_to", "prepare_qr_request"]);
export const toolDefsFor = (kind: AccountKind) => kind === "child" ? TOOL_DEFS.filter((t) => CHILD_TOOLS.has(t.name)) : TOOL_DEFS;

const childQ = z.string().min(1).max(60);
const schemas = {
  get_balance: z.object({}).strip(),
  list_transactions: z.object({ limit: z.number().int().min(1).max(10).default(5) }).strip(),
  get_spending_summary: z.object({ period: z.enum(["week", "month"]) }).strip(),
  navigate_to: z.object({ screen: z.enum(SCREENS) }).strip(),
  prepare_transfer: z.object({ recipient_query: z.string().min(1).max(80), amount_millimes: z.number().int() }).strip(),
  cancel_pending: z.object({}).strip(),
  list_bills: z.object({}).strip(),
  prepare_bill_payment: z.object({ bill_query: z.string().min(1).max(60) }).strip(),
  prepare_qr_request: z.object({ amount_millimes: z.number().int() }).strip(),
  get_children_overview: z.object({}).strip(),
  get_child_spending: z.object({ child_query: childQ, period: z.enum(["week", "month"]) }).strip(),
  prepare_child_allowance: z.object({ child_query: childQ, amount_millimes: z.number().int() }).strip(),
  prepare_child_limit: z.object({ child_query: childQ, period: z.enum(["daily", "weekly", "monthly", "per_transaction"]),
    amount_millimes: z.number().int().nullable() }).strip(),
  prepare_child_freeze: z.object({ child_query: childQ, frozen: z.boolean() }).strip(),
} as const;

export async function executeTool(ctx: ToolContext, name: string, rawInput: unknown): Promise<unknown> {
  if (!(name in schemas)) return { error: "unknown_tool" };
  const kind = ctx.accountKind ?? "adult";
  // Autorisation par rôle côté serveur : la liste envoyée au modèle ne suffit pas.
  if (kind === "child" && !CHILD_TOOLS.has(name)) return { error: "tool_not_allowed" };
  const key = name as keyof typeof schemas;
  const parsed = schemas[key].safeParse(rawInput ?? {});
  if (!parsed.success) return { error: "invalid_arguments" };
  try {
    return await runTool(ctx, key, parsed.data as any, kind);
  } catch (e) {
    if (e instanceof RepoRefusal) return { status: "refused", reason: e.reason, hint: "Expliquer simplement pourquoi, sans insister." };
    throw e;
  }
}

async function runTool(ctx: ToolContext, key: keyof typeof schemas, input: any, kind: AccountKind): Promise<unknown> {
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
      if (kind === "child" && !CHILD_SCREENS.has(input.screen)) return { error: "screen_not_allowed" };
      ctx.uiActions.push({ type: "navigate", screen: input.screen });
      return { status: "navigating" };
    case "cancel_pending": {
      const cancelled = await ctx.repo.cancelPending(ctx.userId);
      if (cancelled > 0) ctx.uiActions.push({ type: "cancelled", count: cancelled });
      return { cancelled };
    }
    case "prepare_transfer":
      return prepareTransfer(ctx, input.recipient_query, input.amount_millimes);
    case "list_bills":
      return listBills(ctx);
    case "prepare_bill_payment":
      return prepareBillPayment(ctx, input.bill_query);
    case "prepare_qr_request":
      return prepareQrRequest(ctx, input.amount_millimes);
    case "get_children_overview":
      return childrenOverview(ctx);
    case "get_child_spending":
      return childSpending(ctx, input.child_query, input.period);
    case "prepare_child_allowance":
      return prepareChildAllowance(ctx, input.child_query, input.amount_millimes);
    case "prepare_child_limit":
      return prepareChildLimit(ctx, input.child_query, input.period, input.amount_millimes);
    case "prepare_child_freeze":
      return prepareChildFreeze(ctx, input.child_query, input.frozen);
  }
}

// ---------------------------------------------------------------------------
// Vérifications déterministes des montants (le modèle ne fait jamais foi)
// ---------------------------------------------------------------------------
const CLARIFY_AMOUNT = "Redemander le montant exact, en dinars.";

/** Montants entendus dans les 3 derniers messages utilisateur (courant inclus). */
function heardAmounts(ctx: ToolContext): { ok: number[] } | { clarification: object } {
  const userMessages = (ctx.userTranscripts?.length ? ctx.userTranscripts : [ctx.transcript]).slice(-3);
  const ok: number[] = [];
  for (const msg of userMessages) {
    const heard = parseAmount(msg);
    if (heard.status === "ambiguous")
      return { clarification: { status: "needs_clarification", reason: `amount_${heard.reason}`, hint: CLARIFY_AMOUNT } };
    if (heard.status === "ok") ok.push(heard.millimes);
  }
  if (new Set(ok).size > 1)
    return { clarification: { status: "needs_clarification", reason: "amount_multiple_in_history", hint: CLARIFY_AMOUNT } };
  return { ok };
}

/** Le montant proposé par le modèle DOIT avoir été prononcé par l'utilisateur. */
function requireHeardAmount(ctx: ToolContext, amount: number): object | null {
  const h = heardAmounts(ctx);
  if ("clarification" in h) return h.clarification;
  if (h.ok.length === 0) return { status: "needs_clarification", reason: "no_amount_heard", hint: CLARIFY_AMOUNT };
  if (h.ok[0] !== amount)
    return { status: "needs_clarification", reason: "amount_mismatch_with_transcript",
      heard_amount: formatDT(h.ok[0]!), hint: "Demander à l'utilisateur de confirmer le montant." };
  return null;
}

/** Montant fixé par le backend (facture) : si l'utilisateur a prononcé un montant, il doit être identique. */
function rejectConflictingAmount(ctx: ToolContext, expected: number): object | null {
  const h = heardAmounts(ctx);
  if ("clarification" in h) return h.clarification;
  if (h.ok.length > 0 && h.ok[0] !== expected)
    return { status: "needs_clarification", reason: "amount_differs_from_bill",
      bill_amount: formatDT(expected), heard_amount: formatDT(h.ok[0]!), hint: "Dire le montant réel de la facture et demander si on continue." };
  return null;
}

function voiceRange(ctx: ToolContext, amount: number): object | null {
  if (amount < 100 || amount > ctx.maxVoiceTransferMillimes)
    return { status: "refused", reason: "amount_out_of_voice_range",
      max_millimes: ctx.maxVoiceTransferMillimes, hint: "Proposer d'utiliser l'écran classique." };
  return null;
}

async function createAndShow(ctx: ToolContext, op: Omit<PendingOp, "id" | "status" | "userId" | "createdAt" | "expiresAt">) {
  const created = await ctx.repo.createPending({ ...op, userId: ctx.userId, createdAt: ctx.now(), expiresAt: ctx.now() + OP_TTL_MS,
    ...(ctx.source ? { source: ctx.source } : {}) });
  showConfirmation(ctx, created);
  return created;
}
function showConfirmation(ctx: ToolContext, created: PendingOp) {
  ctx.uiActions.push({ type: "confirmation", operation: {
    id: created.id, type: created.type, recipientName: created.recipientName, amountMillimes: created.amountMillimes,
    feeMillimes: created.feeMillimes, risk: created.risk, expiresAt: created.expiresAt,
    ...(created.details ? { details: created.details } : {}), ...(created.proposal ? { proposal: created.proposal } : {}) } });
}
const NOT_EXECUTED = "NON EXÉCUTÉ. En attente de la confirmation de l'utilisateur sur l'écran.";

// ---------------------------------------------------------------------------
// Transfert
// ---------------------------------------------------------------------------
async function prepareTransfer(ctx: ToolContext, recipientQuery: string, amount: number) {
  const refused = voiceRange(ctx, amount) ?? requireHeardAmount(ctx, amount);
  if (refused) return refused;

  const contacts = await ctx.repo.findContacts(ctx.userId, recipientQuery);
  if (contacts.length === 0) return { status: "recipient_not_found" };
  if (contacts.length > 1)
    return { status: "needs_clarification", reason: "ambiguous_recipient", options: contacts.map((c) => sanitizeLabel(c.displayName)) };
  const rcpt = contacts[0]!;

  const balance = await ctx.repo.getBalance(ctx.userId);
  if (balance < amount) return { status: "insufficient_funds", balance_millimes: balance };

  const first = !(await ctx.repo.hasPaidBefore(ctx.userId, rcpt.id));
  const risk = scoreRisk(amount, first);
  await createAndShow(ctx, { type: "TRANSFER", recipientId: rcpt.id, recipientName: rcpt.displayName,
    amountMillimes: amount, feeMillimes: 0, risk });
  return { status: "pending_confirmation", recipient: sanitizeLabel(rcpt.displayName), amount: formatDT(amount), risk, note: NOT_EXECUTED };
}

// ---------------------------------------------------------------------------
// Factures
// ---------------------------------------------------------------------------
const BILL_WORDS: Record<Bill["category"], string[]> = {
  electricite: ["steg", "electricite", "electricité", "courant", "kahraba", "الكهرباء", "ضو", "dhaw"],
  eau: ["sonede", "eau", "water", "الماء"],
  internet: ["internet", "wifi", "fibre", "adsl", "انترنت"],
  telephone: ["telephone", "mobile", "tel", "portable", "هاتف"],
  autre: [],
};
const DEV_NOTICE = "Factures de DÉMONSTRATION (fictives) : aucune connexion réelle à STEG, SONEDE ou un opérateur n'existe encore. Le dire à l'utilisateur.";

const billView = (b: Bill) => ({ provider: sanitizeLabel(b.provider), category: b.category, amount: formatDT(b.amountMillimes),
  amount_millimes: b.amountMillimes, due_date: b.dueDate.slice(0, 10), status: b.status, reference: sanitizeLabel(b.reference) });

async function listBills(ctx: ToolContext) {
  if (!ctx.repo.listBills) return { status: "unavailable", reason: "no_bill_provider" };
  const bills = await ctx.repo.listBills(ctx.userId);
  return { bills: bills.map(billView), ...(bills.some((b) => b.source === "dev") ? { notice: DEV_NOTICE } : {}) };
}

function matchBills(bills: Bill[], query: string): Bill[] {
  const q = norm(query);
  const tokens = q.split(/[\s,.'’-]+/).filter(Boolean);
  return bills.filter((b) => {
    const p = norm(b.provider);
    if (q.includes(p) || p.includes(q) || norm(b.reference) === q) return true;
    return BILL_WORDS[b.category].some((w) => tokens.includes(norm(w)) || (w.length > 3 && q.includes(norm(w))));
  });
}

async function prepareBillPayment(ctx: ToolContext, billQuery: string) {
  if (!ctx.repo.listBills) return { status: "unavailable", reason: "no_bill_provider" };
  const all = await ctx.repo.listBills(ctx.userId);
  const unpaid = all.filter((b) => b.status === "unpaid");
  const matches = matchBills(unpaid, billQuery);
  if (matches.length === 0)
    return { status: "bill_not_found", unpaid: unpaid.map(billView), ...(all.some((b) => b.source === "dev") ? { notice: DEV_NOTICE } : {}) };
  if (matches.length > 1) return { status: "needs_clarification", reason: "ambiguous_bill", options: matches.map(billView) };
  const bill = matches[0]!;

  const refused = voiceRange(ctx, bill.amountMillimes) ?? rejectConflictingAmount(ctx, bill.amountMillimes);
  if (refused) return refused;
  const balance = await ctx.repo.getBalance(ctx.userId);
  if (balance < bill.amountMillimes) return { status: "insufficient_funds", balance_millimes: balance };

  const risk = scoreRisk(bill.amountMillimes, false);
  await createAndShow(ctx, { type: "BILL_PAYMENT", recipientId: bill.id, recipientName: `Facture ${bill.provider}`,
    amountMillimes: bill.amountMillimes, feeMillimes: 0, risk });
  return { status: "pending_confirmation", bill: billView(bill), risk, note: NOT_EXECUTED,
    ...(bill.source === "dev" ? { notice: DEV_NOTICE } : {}) };
}

// ---------------------------------------------------------------------------
// QR (recevoir)
// ---------------------------------------------------------------------------
async function prepareQrRequest(ctx: ToolContext, amount: number) {
  if (!ctx.repo.createPaymentRequest) return { status: "unavailable", reason: "qr_not_supported" };
  const refused = voiceRange(ctx, amount) ?? requireHeardAmount(ctx, amount);
  if (refused) return refused;
  const r = await ctx.repo.createPaymentRequest(ctx.userId, amount, ctx.now() + QR_TTL_MS);
  if (r.pending) {
    // Le backend veut un appui de l'utilisateur avant de créer le QR : même carte de confirmation que pour un paiement.
    showConfirmation(ctx, r.pending);
    return { status: "pending_confirmation", amount: formatDT(amount), note: "NON CRÉÉ. Le QR s'affichera après la confirmation de l'utilisateur sur l'écran." };
  }
  ctx.uiActions.push({ type: "qr", request: { id: r.id, amountMillimes: r.amountMillimes, expiresAt: r.expiresAt, payload: `credo://pay/${r.id}` } });
  return { status: "awaiting_payment", amount: formatDT(amount), expires_in_minutes: QR_TTL_MS / 60_000,
    note: "QR affiché. L'argent n'est PAS reçu tant que le paiement n'est pas confirmé par le serveur. Ne jamais dire « reçu »." };
}

// ---------------------------------------------------------------------------
// Famille (parent uniquement : listChildren ne renvoie que les enfants de CE parent)
// ---------------------------------------------------------------------------
const SON_WORDS = ["fils", "garcon", "weldi", "wildi", "ibni", "son", "ولدي", "ابني"];
const DAUGHTER_WORDS = ["fille", "benti", "binti", "daughter", "بنتي", "ابنتي"];

async function resolveChild(ctx: ToolContext, query: string): Promise<{ child: Child } | { error: object }> {
  if (!ctx.repo.listChildren) return { error: { status: "unavailable", reason: "family_not_supported" } };
  const kids = await ctx.repo.listChildren(ctx.userId);
  if (kids.length === 0) return { error: { status: "no_children" } };
  const q = norm(query);
  const tokens = q.split(/[\s,.'’-]+/).filter(Boolean);
  let matches = kids.filter((c) => { const n = norm(c.displayName); return n === q || tokens.includes(n) || n.includes(q); });
  if (matches.length === 0) {
    const son = SON_WORDS.some((w) => tokens.includes(norm(w)) || q.includes(norm(w)));
    const daughter = DAUGHTER_WORDS.some((w) => tokens.includes(norm(w)) || q.includes(norm(w)));
    if (son !== daughter) matches = kids.filter((c) => c.relation === (son ? "son" : "daughter"));
  }
  if (matches.length === 0) return { error: { status: "child_not_found", children: kids.map((c) => sanitizeLabel(c.displayName)) } };
  if (matches.length > 1)
    return { error: { status: "needs_clarification", reason: "ambiguous_child", options: matches.map((c) => sanitizeLabel(c.displayName)) } };
  return { child: matches[0]! };
}

const limitsView = (c: Child) => ({
  daily: c.limits.dailyMillimes === null ? null : formatDT(c.limits.dailyMillimes),
  weekly: c.limits.weeklyMillimes === null ? null : formatDT(c.limits.weeklyMillimes),
  monthly: c.limits.monthlyMillimes === null ? null : formatDT(c.limits.monthlyMillimes),
  per_transaction: c.limits.perTransactionMillimes === null ? null : formatDT(c.limits.perTransactionMillimes),
});

async function childrenOverview(ctx: ToolContext) {
  if (!ctx.repo.listChildren) return { status: "unavailable", reason: "family_not_supported" };
  const kids = await ctx.repo.listChildren(ctx.userId);
  return { children: await Promise.all(kids.map(async (c) => ({
    name: sanitizeLabel(c.displayName), relation: c.relation, balance_millimes: await ctx.repo.getBalance(c.id),
    frozen: c.frozen, limits: limitsView(c) }))) };
}

async function childSpending(ctx: ToolContext, query: string, period: "week" | "month") {
  const r = await resolveChild(ctx, query);
  if ("error" in r) return r.error;
  const days = period === "week" ? 7 : 30;
  const s = await ctx.repo.spendingSince(r.child.id, ctx.now() - days * 86_400_000);
  return { child: sanitizeLabel(r.child.displayName), period, total_millimes: s.totalMillimes, by_category_millimes: s.byCategory };
}

async function prepareChildAllowance(ctx: ToolContext, query: string, amount: number) {
  const refused = voiceRange(ctx, amount) ?? requireHeardAmount(ctx, amount);
  if (refused) return refused;
  const r = await resolveChild(ctx, query);
  if ("error" in r) return r.error;
  const balance = await ctx.repo.getBalance(ctx.userId);
  if (balance < amount) return { status: "insufficient_funds", balance_millimes: balance };
  const risk = scoreRisk(amount, false);
  await createAndShow(ctx, { type: "CHILD_ALLOWANCE", recipientId: r.child.id, recipientName: r.child.displayName,
    amountMillimes: amount, feeMillimes: 0, risk });
  return { status: "pending_confirmation", child: sanitizeLabel(r.child.displayName), amount: formatDT(amount), risk, note: NOT_EXECUTED };
}

async function prepareChildLimit(ctx: ToolContext, query: string, period: "daily" | "weekly" | "monthly" | "per_transaction", amount: number | null) {
  if (amount !== null) {
    const refused = (amount < 100 ? { status: "refused", reason: "limit_too_low" } : null) ?? requireHeardAmount(ctx, amount);
    if (refused) return refused;
  }
  const r = await resolveChild(ctx, query);
  if ("error" in r) return r.error;
  await createAndShow(ctx, { type: "CHILD_LIMIT", recipientId: r.child.id, recipientName: r.child.displayName,
    amountMillimes: 0, feeMillimes: 0, risk: "low", details: { kind: "limit", period, limitMillimes: amount } });
  return { status: "pending_confirmation", child: sanitizeLabel(r.child.displayName), period,
    new_limit: amount === null ? "aucun plafond" : formatDT(amount), note: NOT_EXECUTED };
}

async function prepareChildFreeze(ctx: ToolContext, query: string, frozen: boolean) {
  const r = await resolveChild(ctx, query);
  if ("error" in r) return r.error;
  if (r.child.frozen === frozen) return { status: "no_change", child: sanitizeLabel(r.child.displayName), frozen };
  await createAndShow(ctx, { type: "CHILD_FREEZE", recipientId: r.child.id, recipientName: r.child.displayName,
    amountMillimes: 0, feeMillimes: 0, risk: "low", details: { kind: "freeze", frozen } });
  return { status: "pending_confirmation", child: sanitizeLabel(r.child.displayName), frozen, note: NOT_EXECUTED };
}
