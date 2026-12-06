import {
  RepoRefusal,
  type Repo, type Contact, type Tx, type PendingOp, type ConfirmResult,
  type Bill, type PaymentRequest, type Child, type AccountKind,
} from "./repo.js";

type Call = (userId: string, op: string, args?: Record<string, unknown>) => Promise<any>;

/**
 * Le grand livre, les familles et les factures sont ceux de l'application (Django, PostgreSQL).
 * Ce service ne détient aucune donnée : il pose des questions au backend, qui applique les mêmes
 * règles que les écrans. Il ne peut PAS exécuter d'opération : `confirmPending` est refusé,
 * la confirmation se fait dans l'application (appui, montant retapé, signature de l'appareil)
 * sur `POST /assistant/actions/:id/confirm` du backend.
 */
export class DjangoRepo implements Repo {
  private call: Call;
  constructor(private baseUrl: string, private secret: string, fetchImpl: typeof fetch = fetch) {
    if (secret.length < 32) throw new Error("VOICE_SERVICE_SECRET : 32 caractères minimum");
    this.call = async (userId, op, args = {}) => {
      const res = await fetchImpl(`${this.baseUrl.replace(/\/$/, "")}/api/v1/internal/voice/repo`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-voice-secret": this.secret },
        body: JSON.stringify({ user_id: userId, op, args }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`backend ${op} HTTP ${res.status}`);
      return res.json();
    };
  }

  async getBalance(userId: string) { return (await this.call(userId, "balance")).millimes as number; }
  async listTransactions(userId: string, limit: number): Promise<Tx[]> { return (await this.call(userId, "transactions", { limit })).items; }
  async spendingSince(userId: string, sinceMs: number) {
    return this.call(userId, "spending", { since_ms_ago: Math.max(0, Date.now() - sinceMs) });
  }
  async findContacts(userId: string, query: string): Promise<Contact[]> { return (await this.call(userId, "contacts", { query })).items; }
  async hasPaidBefore(userId: string, recipientId: string) { return (await this.call(userId, "paid_before", { recipient_id: recipientId })).value as boolean; }
  async listContactNames(userId: string): Promise<string[]> { return (await this.call(userId, "contact_names")).items; }
  async getAccountKind(userId: string): Promise<AccountKind> { return (await this.call(userId, "account_kind")).value; }
  async getOpEpoch(userId: string) { return (await this.call(userId, "op_epoch")).value as number; }
  async listBills(userId: string): Promise<Bill[]> { return (await this.call(userId, "bills")).items; }
  async listChildren(parentId: string): Promise<Child[]> { return (await this.call(parentId, "children")).items; }

  async createPending(op: Omit<PendingOp, "id" | "status">): Promise<PendingOp> {
    const r = await this.call(op.userId, "create_pending", {
      type: op.type, recipientId: op.recipientId, amountMillimes: op.amountMillimes, details: op.details ?? null,
      source: op.source ?? "voice", language: "aeb",
    });
    if (r.refused) throw new RepoRefusal(String(r.refused));
    return { ...op, id: r.id, status: "pending", expiresAt: r.expiresAt, proposal: r.proposal,
      amountMillimes: r.amountMillimes || op.amountMillimes };
  }
  async getPending(userId: string, id: string): Promise<PendingOp | undefined> {
    const r = await this.call(userId, "get_pending", { id });
    if (!r.found) return undefined;
    return { id, userId, type: "TRANSFER", recipientId: "", recipientName: "", amountMillimes: 0, feeMillimes: 0, risk: "low",
      createdAt: 0, expiresAt: 0, status: r.status };
  }
  async cancelPending(userId: string) { return (await this.call(userId, "cancel_pending")).count as number; }
  async confirmPending(): Promise<ConfirmResult> { return { ok: false, reason: "confirm_in_app" }; }

  /** Un QR pour recevoir passe aussi par une confirmation dans l'application, puis le backend crée le QR. */
  async createPaymentRequest(userId: string, amountMillimes: number, expiresAt: number): Promise<PaymentRequest> {
    const pending = await this.createPending({ userId, type: "QR_REQUEST", recipientId: userId, recipientName: "QR",
      amountMillimes, feeMillimes: 0, risk: "low", createdAt: Date.now(), expiresAt });
    return { id: pending.id, userId, amountMillimes, createdAt: Date.now(), expiresAt, status: "awaiting_payment", pending };
  }
}
