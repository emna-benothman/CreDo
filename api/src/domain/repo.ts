export interface Contact { id: string; displayName: string }
export interface Tx {
  id: string; at: string; direction: "in" | "out"; counterparty: string;
  amountMillimes: number; category: string; status: "completed";
}
export type Risk = "low" | "medium" | "high";
export interface PendingOp {
  id: string; userId: string; type: "TRANSFER";
  recipientId: string; recipientName: string;
  amountMillimes: number; feeMillimes: number; risk: Risk;
  createdAt: number; expiresAt: number;
  status: "pending" | "confirmed" | "cancelled" | "expired";
}
export type ConfirmResult =
  | { ok: true; txId: string; newBalanceMillimes: number }
  | { ok: false; reason: string };

/** Contrat que l'implémentation PostgreSQL doit respecter (voir schema.sql). */
export interface Repo {
  getBalance(userId: string): Promise<number>;
  listTransactions(userId: string, limit: number): Promise<Tx[]>;
  spendingSince(userId: string, sinceMs: number): Promise<{ totalMillimes: number; byCategory: Record<string, number> }>;
  findContacts(userId: string, query: string): Promise<Contact[]>;
  hasPaidBefore(userId: string, recipientId: string): Promise<boolean>;
  /** Annule les opérations en attente précédentes de l'utilisateur puis crée la nouvelle. */
  createPending(op: Omit<PendingOp, "id" | "status">): Promise<PendingOp>;
  getPending(userId: string, id: string): Promise<PendingOp | undefined>;
  cancelPending(userId: string): Promise<number>;
  /** Atomique : verrou, vérifications, écritures du ledger. Idempotent par (userId, key). */
  confirmPending(userId: string, id: string, idempotencyKey: string): Promise<ConfirmResult>;
  /** Compteur monotone incrémenté à chaque création, confirmation ou annulation d'opération. */
  getOpEpoch?(userId: string): Promise<number>;
  /** Noms des contacts pour biais lexical STT / correction contextuelle. */
  listContactNames?(userId: string): Promise<string[]>;
}
