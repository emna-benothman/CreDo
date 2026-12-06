import { randomUUID } from "node:crypto";
import {
  MONETARY_OPS,
  type Repo, type Contact, type Tx, type PendingOp, type ConfirmResult,
  type Bill, type PaymentRequest, type Child, type ChildLimits, type AccountKind,
} from "./repo.js";

export type ChargeResult = { ok: true; txId: string; newBalanceMillimes: number } | { ok: false; reason: string };
const DAY = 86_400_000;

interface Entry { txId: string; account: string; amount: number } // amount signé, somme par tx = 0
interface TxRec { id: string; at: number; fromId: string; toId: string; fromName: string; toName: string; amount: number; category: string }

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/**
 * Implémentation EN MÉMOIRE (développement et tests uniquement).
 * Même sémantique que la version PostgreSQL attendue : ledger en partie double,
 * solde dérivé des écritures, exécution exclusive (équivalent d'un verrou de ligne).
 */
export class MemoryRepo implements Repo {
  private entries: Entry[] = [];
  private txs: TxRec[] = [];
  private pending = new Map<string, PendingOp>();
  private idem = new Map<string, Map<string, { opId: string; result: ConfirmResult }>>();
  private contacts = new Map<string, Contact[]>();
  private opEpochs = new Map<string, number>();
  private bills = new Map<string, Bill>();
  private requests = new Map<string, PaymentRequest>();
  private children = new Map<string, Child>();
  private lock: Promise<unknown> = Promise.resolve();
  constructor(private now: () => number = Date.now) {}

  private bumpOpEpoch(userId: string) {
    this.opEpochs.set(userId, (this.opEpochs.get(userId) ?? 0) + 1);
  }
  async getOpEpoch(userId: string) {
    return this.opEpochs.get(userId) ?? 0;
  }
  async listContactNames(userId: string) {
    return (this.contacts.get(userId) ?? []).map((c) => c.displayName);
  }

  private exclusive<T>(fn: () => T): Promise<T> {
    const run = this.lock.then(() => fn());
    this.lock = run.catch(() => undefined);
    return run;
  }
  private bal(account: string) {
    return this.entries.reduce((s, e) => (e.account === account ? s + e.amount : s), 0);
  }
  private post(fromId: string, toId: string, fromName: string, toName: string, amount: number, category: string, at = this.now()) {
    const id = `tx_${randomUUID()}`;
    this.entries.push({ txId: id, account: fromId, amount: -amount }, { txId: id, account: toId, amount });
    this.txs.push({ id, at, fromId, toId, fromName, toName, amount, category });
    return id;
  }

  // ---- amorçage DEV/TEST (jamais utilisé en production) ----
  devCredit(userId: string, amount: number) { this.post("SYSTEM_FUNDING", userId, "Rechargement", userId, amount, "recharge"); }
  devSpend(userId: string, amount: number, merchant: string, category: string, atMs: number) {
    this.post(userId, `merchant:${merchant}`, userId, merchant, amount, category, atMs);
  }
  devAddContact(userId: string, c: Contact) { this.contacts.set(userId, [...(this.contacts.get(userId) ?? []), c]); }
  /** Facture FICTIVE (source "dev") : aucune intégration STEG/SONEDE réelle n'existe ici. */
  devAddBill(b: Omit<Bill, "status" | "source"> & Partial<Pick<Bill, "status">>) {
    this.bills.set(b.id, { status: "unpaid", ...b, source: "dev" });
  }
  devAddChild(c: Omit<Child, "frozen" | "limits"> & Partial<Pick<Child, "frozen" | "limits">>) {
    const limits: ChildLimits = { dailyMillimes: null, weeklyMillimes: null, monthlyMillimes: null, perTransactionMillimes: null };
    this.children.set(c.id, { frozen: false, limits, ...c });
  }
  getChild(id: string) { return this.children.get(id); }
  assertBalanced() {
    const byTx = new Map<string, number>();
    for (const e of this.entries) byTx.set(e.txId, (byTx.get(e.txId) ?? 0) + e.amount);
    for (const [id, sum] of byTx) if (sum !== 0) throw new Error(`ledger déséquilibré: ${id}`);
  }
  ledgerSize() { return this.entries.length; }

  // ---- Repo ----
  async getBalance(userId: string) { return this.bal(userId); }

  async getAccountKind(userId: string): Promise<AccountKind> { return this.children.has(userId) ? "child" : "adult"; }

  async listBills(userId: string) {
    return [...this.bills.values()].filter((b) => b.userId === userId).map((b) => ({ ...b }));
  }

  async createPaymentRequest(userId: string, amountMillimes: number, expiresAt: number): Promise<PaymentRequest> {
    if (!Number.isSafeInteger(amountMillimes) || amountMillimes <= 0) throw new Error("amountMillimes invalide");
    const r: PaymentRequest = { id: `req_${randomUUID()}`, userId, amountMillimes, createdAt: this.now(), expiresAt, status: "awaiting_payment" };
    this.requests.set(r.id, r);
    return { ...r };
  }
  async getPaymentRequest(id: string) {
    const r = this.requests.get(id);
    if (r && r.status === "awaiting_payment" && this.now() > r.expiresAt) r.status = "expired";
    return r ? { ...r } : undefined;
  }

  async listChildren(parentId: string) {
    return [...this.children.values()].filter((c) => c.parentId === parentId)
      .map((c) => ({ ...c, limits: { ...c.limits } }));
  }

  /**
   * Paiement par un ENFANT (futur écran QR marchand). Toutes les restrictions parentales sont appliquées
   * ICI, côté serveur : gel, plafond par transaction, plafonds glissants 24 h / 7 j / 30 j, solde alloué.
   */
  async chargeChild(childId: string, merchant: string, category: string, amount: number): Promise<ChargeResult> {
    if (!Number.isSafeInteger(amount) || amount <= 0) return { ok: false, reason: "invalid_amount" };
    return this.exclusive((): ChargeResult => {
      const c = this.children.get(childId);
      if (!c) return { ok: false, reason: "not_found" };
      if (c.frozen) return { ok: false, reason: "child_frozen" };
      const L = c.limits;
      if (L.perTransactionMillimes !== null && amount > L.perTransactionMillimes) return { ok: false, reason: "limit_per_transaction" };
      const spent = (ms: number) => this.txs
        .filter((t) => t.fromId === childId && t.at >= this.now() - ms).reduce((s, t) => s + t.amount, 0);
      if (L.dailyMillimes !== null && spent(DAY) + amount > L.dailyMillimes) return { ok: false, reason: "limit_daily" };
      if (L.weeklyMillimes !== null && spent(7 * DAY) + amount > L.weeklyMillimes) return { ok: false, reason: "limit_weekly" };
      if (L.monthlyMillimes !== null && spent(30 * DAY) + amount > L.monthlyMillimes) return { ok: false, reason: "limit_monthly" };
      if (this.bal(childId) < amount) return { ok: false, reason: "insufficient_funds" };
      const txId = this.post(childId, `merchant:${merchant}`, c.displayName, merchant, amount, category);
      return { ok: true, txId, newBalanceMillimes: this.bal(childId) };
    });
  }

  async listTransactions(userId: string, limit: number): Promise<Tx[]> {
    return this.txs
      .filter((t) => t.fromId === userId || t.toId === userId)
      .sort((a, b) => b.at - a.at)
      .slice(0, limit)
      .map((t) => {
        const out = t.fromId === userId;
        return { id: t.id, at: new Date(t.at).toISOString(), direction: out ? "out" : "in",
          counterparty: out ? t.toName : t.fromName, amountMillimes: t.amount, category: t.category, status: "completed" as const };
      });
  }

  async spendingSince(userId: string, sinceMs: number) {
    const byCategory: Record<string, number> = {};
    let total = 0;
    for (const t of this.txs) {
      if (t.fromId !== userId || t.at < sinceMs) continue;
      total += t.amount;
      byCategory[t.category] = (byCategory[t.category] ?? 0) + t.amount;
    }
    return { totalMillimes: total, byCategory };
  }

  async findContacts(userId: string, query: string) {
    const q = norm(query);
    if (!q) return [];
    const all = this.contacts.get(userId) ?? [];
    const exact = all.filter((c) => norm(c.displayName) === q);
    if (exact.length === 1) return exact;
    return all.filter((c) => norm(c.displayName).includes(q));
  }

  async hasPaidBefore(userId: string, recipientId: string) {
    return this.txs.some((t) => t.fromId === userId && t.toId === recipientId);
  }

  async createPending(op: Omit<PendingOp, "id" | "status">) {
    const monetary = MONETARY_OPS.has(op.type);
    if (!Number.isSafeInteger(op.amountMillimes) || (monetary ? op.amountMillimes <= 0 : op.amountMillimes !== 0))
      throw new Error("amountMillimes invalide");
    if (!monetary && !op.details) throw new Error("details requis");
    if (!Number.isSafeInteger(op.feeMillimes) || op.feeMillimes < 0)
      throw new Error("feeMillimes invalide");
    return this.exclusive(() => {
      for (const p of this.pending.values()) if (p.userId === op.userId && p.status === "pending") p.status = "cancelled";
      const full: PendingOp = { ...op, id: `op_${randomUUID()}`, status: "pending" };
      this.pending.set(full.id, full);
      this.bumpOpEpoch(op.userId);
      return full;
    });
  }

  async getPending(userId: string, id: string) {
    const p = this.pending.get(id);
    return p && p.userId === userId ? p : undefined;
  }

  async cancelPending(userId: string) {
    return this.exclusive(() => {
      let n = 0;
      for (const p of this.pending.values()) if (p.userId === userId && p.status === "pending") { p.status = "cancelled"; n++; }
      if (n > 0) this.bumpOpEpoch(userId);
      return n;
    });
  }

  async confirmPending(userId: string, id: string, key: string): Promise<ConfirmResult> {
    return this.exclusive((): ConfirmResult => {
      let userIdem = this.idem.get(userId);
      if (!userIdem) {
        userIdem = new Map();
        this.idem.set(userId, userIdem);
      }
      const prior = userIdem.get(key);
      if (prior) return prior.opId === id ? prior.result : { ok: false, reason: "idempotency_key_reuse" };
      const op = this.pending.get(id);
      if (!op || op.userId !== userId) return { ok: false, reason: "not_found" };
      if (op.status !== "pending") return { ok: false, reason: `already_${op.status}` };
      if (this.now() > op.expiresAt) { op.status = "expired"; return { ok: false, reason: "expired" }; }
      const exec = this.execute(op);
      if (!exec.ok) return exec;
      const txId = exec.txId;
      op.status = "confirmed";
      this.bumpOpEpoch(userId);
      const result: ConfirmResult = { ok: true, txId, newBalanceMillimes: this.bal(userId) };
      userIdem.set(key, { opId: id, result });
      return result;
    });
  }

  /** Exécution par type, sous le verrou. Re-vérifie tout ce qui a pu changer depuis la préparation. */
  private execute(op: PendingOp): { ok: true; txId: string | null } | { ok: false; reason: string } {
    const userId = op.userId;
    const needsFunds = MONETARY_OPS.has(op.type);
    if (needsFunds && this.bal(userId) < op.amountMillimes + op.feeMillimes) return { ok: false, reason: "insufficient_funds" };
    switch (op.type) {
      case "TRANSFER":
        return { ok: true, txId: this.post(userId, op.recipientId, userId, op.recipientName, op.amountMillimes, "transfert") };
      case "BILL_PAYMENT": {
        const b = this.bills.get(op.recipientId);
        if (!b || b.userId !== userId) return { ok: false, reason: "not_found" };
        if (b.status !== "unpaid") return { ok: false, reason: "bill_already_paid" };
        if (b.amountMillimes !== op.amountMillimes) return { ok: false, reason: "bill_amount_changed" };
        const txId = this.post(userId, `biller:${b.provider}`, userId, b.provider, op.amountMillimes, "factures");
        b.status = "paid";
        return { ok: true, txId };
      }
      case "CHILD_ALLOWANCE":
      case "CHILD_LIMIT":
      case "CHILD_FREEZE": {
        const c = this.children.get(op.recipientId);
        if (!c || c.parentId !== userId) return { ok: false, reason: "not_found" };
        if (op.type === "CHILD_ALLOWANCE")
          return { ok: true, txId: this.post(userId, c.id, userId, c.displayName, op.amountMillimes, "argent_de_poche") };
        if (op.type === "CHILD_LIMIT" && op.details?.kind === "limit") {
          const key = { daily: "dailyMillimes", weekly: "weeklyMillimes", monthly: "monthlyMillimes",
            per_transaction: "perTransactionMillimes" } as const;
          c.limits[key[op.details.period]] = op.details.limitMillimes;
          return { ok: true, txId: null };
        }
        if (op.type === "CHILD_FREEZE" && op.details?.kind === "freeze") {
          c.frozen = op.details.frozen;
          return { ok: true, txId: null };
        }
        return { ok: false, reason: "invalid_operation" };
      }
      case "QR_REQUEST":
        return { ok: false, reason: "invalid_operation" }; // la démo autonome crée le QR sans confirmation
    }
  }
}
