import { randomUUID } from "node:crypto";
import type { Repo, Contact, Tx, PendingOp, ConfirmResult } from "./repo.js";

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
  assertBalanced() {
    const byTx = new Map<string, number>();
    for (const e of this.entries) byTx.set(e.txId, (byTx.get(e.txId) ?? 0) + e.amount);
    for (const [id, sum] of byTx) if (sum !== 0) throw new Error(`ledger déséquilibré: ${id}`);
  }
  ledgerSize() { return this.entries.length; }

  // ---- Repo ----
  async getBalance(userId: string) { return this.bal(userId); }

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
    if (!Number.isSafeInteger(op.amountMillimes) || op.amountMillimes <= 0)
      throw new Error("amountMillimes invalide");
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
      if (this.bal(userId) < op.amountMillimes + op.feeMillimes) return { ok: false, reason: "insufficient_funds" };
      const txId = this.post(userId, op.recipientId, userId, op.recipientName, op.amountMillimes, "transfert");
      op.status = "confirmed";
      this.bumpOpEpoch(userId);
      const result: ConfirmResult = { ok: true, txId, newBalanceMillimes: this.bal(userId) };
      userIdem.set(key, { opId: id, result });
      return result;
    });
  }
}
