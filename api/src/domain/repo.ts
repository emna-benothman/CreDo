export interface Contact { id: string; displayName: string }
export interface Tx {
  id: string; at: string; direction: "in" | "out"; counterparty: string;
  amountMillimes: number; category: string; status: "completed";
}
export type Risk = "low" | "medium" | "high";

/**
 * Types d'opérations que l'IA peut PRÉPARER (jamais exécuter).
 * - TRANSFER        : vers un contact (recipientId = utilisateur)
 * - BILL_PAYMENT    : paiement d'une facture (recipientId = id de facture)
 * - CHILD_ALLOWANCE : argent de poche parent -> enfant (recipientId = id de l'enfant)
 * - CHILD_LIMIT     : modification d'un plafond enfant (montant = 0, détail dans `details`)
 * - CHILD_FREEZE    : gel / dégel des paiements d'un enfant (montant = 0)
 */
export type OpType = "TRANSFER" | "BILL_PAYMENT" | "CHILD_ALLOWANCE" | "CHILD_LIMIT" | "CHILD_FREEZE" | "QR_REQUEST";
export const MONETARY_OPS: ReadonlySet<OpType> = new Set(["TRANSFER", "BILL_PAYMENT", "CHILD_ALLOWANCE"]);

export type LimitPeriod = "daily" | "weekly" | "monthly" | "per_transaction";
export type OpDetails =
  | { kind: "limit"; period: LimitPeriod; limitMillimes: number | null } // null = supprimer le plafond
  | { kind: "freeze"; frozen: boolean };

export interface PendingOp {
  id: string; userId: string; type: OpType;
  recipientId: string; recipientName: string;
  amountMillimes: number; feeMillimes: number; risk: Risk;
  details?: OpDetails;
  /** "voice" : le texte vient d'une dictée (le backend peut exiger de retaper le montant). */
  source?: "voice" | "text";
  /** Présentation de l'opération fournie par le backend (carte de confirmation de l'application). */
  proposal?: unknown;
  createdAt: number; expiresAt: number;
  status: "pending" | "confirmed" | "cancelled" | "expired";
}
export type ConfirmResult =
  | { ok: true; txId: string | null; newBalanceMillimes: number }
  | { ok: false; reason: string };

// ---- Factures ----
export interface Bill {
  id: string; userId: string;
  provider: string;          // ex. « STEG », « SONEDE », « Fournisseur Internet »
  category: "electricite" | "eau" | "internet" | "telephone" | "autre";
  reference: string;
  amountMillimes: number; dueDate: string;  // ISO
  status: "unpaid" | "paid";
  /** Source des données. "dev" = facture FICTIVE de démonstration, jamais présentée comme réelle. */
  source: "dev" | string;
}

// ---- Demandes de paiement (QR) ----
export interface PaymentRequest {
  id: string; userId: string; amountMillimes: number;
  createdAt: number; expiresAt: number;
  status: "awaiting_payment" | "paid" | "expired";
  /** Le backend demande d'abord une confirmation : l'opération préparée remplace l'affichage direct du QR. */
  pending?: PendingOp;
}

/** Le backend refuse de PRÉPARER l'opération (règles, solde...). Le modèle reçoit la raison, jamais une erreur. */
export class RepoRefusal extends Error {
  constructor(public reason: string) { super(reason); }
}

// ---- Famille ----
export interface ChildLimits {
  dailyMillimes: number | null; weeklyMillimes: number | null; monthlyMillimes: number | null;
  perTransactionMillimes: number | null;
}
export interface Child {
  id: string; parentId: string; displayName: string;
  relation: "son" | "daughter";
  frozen: boolean; limits: ChildLimits;
}
export type AccountKind = "adult" | "child";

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
  /**
   * Atomique : verrou, RE-vérifications (solde, facture impayée, lien parent-enfant), écritures.
   * Idempotent par (userId, key).
   */
  confirmPending(userId: string, id: string, idempotencyKey: string): Promise<ConfirmResult>;
  /** Compteur monotone incrémenté à chaque création, confirmation ou annulation d'opération. */
  getOpEpoch?(userId: string): Promise<number>;
  /** Noms des contacts pour biais lexical STT / correction contextuelle. */
  listContactNames?(userId: string): Promise<string[]>;

  /** Type de compte : un enfant n'a accès qu'à un jeu d'outils restreint. Défaut : adult. */
  getAccountKind?(userId: string): Promise<AccountKind>;

  listBills?(userId: string): Promise<Bill[]>;
  createPaymentRequest?(userId: string, amountMillimes: number, expiresAt: number): Promise<PaymentRequest>;
  getPaymentRequest?(id: string): Promise<PaymentRequest | undefined>;

  /** Enfants rattachés à CE parent uniquement. */
  listChildren?(parentId: string): Promise<Child[]>;
}
