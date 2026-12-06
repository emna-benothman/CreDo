import { describe, it, expect, beforeEach } from "vitest";
import { MemoryRepo } from "../src/domain/memoryRepo.js";
import { Orchestrator, type LlmClient, type Block, type LlmParams } from "../src/ai/orchestrator.js";
import { CHILD_SYSTEM_PROMPT, SYSTEM_PROMPT } from "../src/ai/systemPrompt.js";
import { DevPinDeviceAuth, signToken } from "../src/auth/token.js";
import { buildApp } from "../src/server.js";

const P = "u_parent", OTHER = "u_other_parent", KID = "c_yassine", KID2 = "c_lina", OTHER_KID = "c_amine";
const SECRET = "s".repeat(32);
let repo: MemoryRepo; let clock: number;
const now = () => clock;

beforeEach(() => {
  clock = 2_000_000_000;
  repo = new MemoryRepo(now);
  repo.devCredit(P, 200_000); repo.devCredit(OTHER, 200_000);
  repo.devAddBill({ id: "b_steg", userId: P, provider: "STEG", category: "electricite", reference: "R1", amountMillimes: 87_450, dueDate: "2030-01-10T00:00:00Z" });
  repo.devAddBill({ id: "b_net", userId: P, provider: "Fournisseur Internet", category: "internet", reference: "R2", amountMillimes: 45_000, dueDate: "2030-01-05T00:00:00Z" });
  repo.devAddBill({ id: "b_net_old", userId: P, provider: "Fournisseur Internet", category: "internet", reference: "R0", amountMillimes: 45_000, dueDate: "2029-12-05T00:00:00Z", status: "paid" });
  repo.devAddBill({ id: "b_other", userId: OTHER, provider: "SONEDE", category: "eau", reference: "R3", amountMillimes: 30_000, dueDate: "2030-01-05T00:00:00Z" });
  repo.devAddChild({ id: KID, parentId: P, displayName: "Yassine", relation: "son" });
  repo.devAddChild({ id: KID2, parentId: P, displayName: "Lina", relation: "daughter" });
  repo.devAddChild({ id: OTHER_KID, parentId: OTHER, displayName: "Amine", relation: "son" });
  repo.devCredit(KID, 20_000);
});

/** Faux LLM scripté : 1er appel = appels d'outils, 2e = texte final. Garde les paramètres reçus. */
function scripted(calls: { name: string; input: unknown }[], seen: LlmParams[] = []): LlmClient {
  let n = 0;
  return { async create(p) {
    seen.push(p);
    if (n++ === 0) return { stop_reason: "tool_use",
      content: calls.map((c, i) => ({ type: "tool_use", id: `t${i}`, name: c.name, input: c.input }) as Block) };
    return { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] };
  } };
}
const orch = (llm: LlmClient) => new Orchestrator(llm, repo, { maxVoiceTransferMillimes: 500_000, now });
/** Renvoie les tool_result JSON envoyés au 2e appel LLM. */
async function run(user: string, transcript: string, calls: { name: string; input: unknown }[], history: any[] = []) {
  const seen: LlmParams[] = [];
  const r = await orch(scripted(calls, seen)).handle(user, transcript, history);
  // Le tableau de messages est partagé et complété ensuite : on cherche le dernier message de tool_result.
  const msgs = (seen[0]?.messages ?? []) as any[];
  const last = [...msgs].reverse().find((m) => m.role === "user" && Array.isArray(m.content));
  const results = (last?.content ?? []).map((b: any) => JSON.parse(b.content));
  return { r, results, seen };
}
const confirmation = (r: any) => r.uiActions.find((a: any) => a.type === "confirmation")?.operation;

describe("Étape 2 — factures", () => {
  it("list_bills : factures de l'utilisateur seulement, avec l'avertissement « démonstration »", async () => {
    const { results } = await run(P, "vérifie mes factures", [{ name: "list_bills", input: {} }]);
    expect(results[0].bills.map((b: any) => b.reference).sort()).toEqual(["R0", "R1", "R2"]);
    expect(results[0].notice).toMatch(/DÉMONSTRATION/);
  });

  it("prepare_bill_payment : montant pris sur la facture, rien n'est débité avant confirmation", async () => {
    const { r, results } = await run(P, "paie ma facture internet", [{ name: "prepare_bill_payment", input: { bill_query: "internet" } }]);
    const op = confirmation(r);
    expect(op).toMatchObject({ type: "BILL_PAYMENT", amountMillimes: 45_000, recipientName: "Facture Fournisseur Internet" });
    expect(results[0].status).toBe("pending_confirmation");
    expect(await repo.getBalance(P)).toBe(200_000);

    expect((await repo.confirmPending(P, op.id, "key-bill-0001")).ok).toBe(true);
    expect(await repo.getBalance(P)).toBe(155_000);
    expect((await repo.listBills(P)).find((b) => b.id === "b_net")!.status).toBe("paid");
    repo.assertBalanced();
  });

  it("STEG reconnue en derja (« el kahraba ») ; facture déjà payée => impossible de payer deux fois", async () => {
    const a = await run(P, "nheb nkhallas fatouret el kahraba", [{ name: "prepare_bill_payment", input: { bill_query: "kahraba" } }]);
    const op1 = confirmation(a.r);
    expect(op1).toMatchObject({ amountMillimes: 87_450 });
    // Deux opérations sur la même facture (la 2e créée par repo direct) : une seule passe.
    await repo.confirmPending(P, op1.id, "key-bill-0002");
    const op2 = await repo.createPending({ userId: P, type: "BILL_PAYMENT", recipientId: "b_steg", recipientName: "Facture STEG",
      amountMillimes: 87_450, feeMillimes: 0, risk: "low", createdAt: clock, expiresAt: clock + 60_000 });
    expect(await repo.confirmPending(P, op2.id, "key-bill-0003")).toEqual({ ok: false, reason: "bill_already_paid" });
  });

  it("montant prononcé différent de la facture => clarification, rien de préparé", async () => {
    const { r, results } = await run(P, "paie ma facture internet de 50 dinars", [{ name: "prepare_bill_payment", input: { bill_query: "internet" } }]);
    expect(r.uiActions).toEqual([]);
    expect(results[0]).toMatchObject({ status: "needs_clarification", reason: "amount_differs_from_bill" });
  });

  it("facture d'un autre utilisateur introuvable", async () => {
    const { r, results } = await run(P, "paie la SONEDE", [{ name: "prepare_bill_payment", input: { bill_query: "SONEDE" } }]);
    expect(r.uiActions).toEqual([]);
    expect(results[0].status).toBe("bill_not_found");
  });
});

describe("Étape 2 — QR pour recevoir", () => {
  it("crée une demande en attente : aucun mouvement d'argent, montant vérifié sur la transcription", async () => {
    const before = repo.ledgerSize();
    const { r, results } = await run(P, "génère un QR pour recevoir 50 dinars", [{ name: "prepare_qr_request", input: { amount_millimes: 50_000 } }]);
    const qr = r.uiActions.find((a: any) => a.type === "qr") as any;
    expect(qr.request).toMatchObject({ amountMillimes: 50_000, payload: `credo://pay/${qr.request.id}` });
    expect(results[0].status).toBe("awaiting_payment");
    expect(repo.ledgerSize()).toBe(before);

    const bad = await run(P, "génère un QR pour recevoir 50 dinars", [{ name: "prepare_qr_request", input: { amount_millimes: 500_000 } }]);
    expect(bad.r.uiActions).toEqual([]);
  });

  it("GET /payment-requests/:id : propriétaire seulement, statut serveur, expiration", async () => {
    const { r } = await run(P, "QR de 20 dinars", [{ name: "prepare_qr_request", input: { amount_millimes: 20_000 } }]);
    const id = (r.uiActions[0] as any).request.id;
    const app = await buildApp({ repo, sessionSecret: SECRET, deviceAuth: new DevPinDeviceAuth("1234") });
    const get = (u: string) => app.inject({ method: "GET", url: `/payment-requests/${id}`, headers: { authorization: `Bearer ${signToken(u, SECRET)}` } });
    expect((await get(P)).json()).toMatchObject({ status: "awaiting_payment", amountMillimes: 20_000 });
    expect((await get(OTHER)).statusCode).toBe(404);
    clock += 11 * 60_000;
    expect((await get(P)).json().status).toBe("expired");
    await app.close();
  });
});

describe("Étape 2 — CreDo Family (parent)", () => {
  it("« donne 15 dinars à mon fils » => argent de poche préparé puis versé après confirmation", async () => {
    const { r } = await run(P, "donne 15 dinars à mon fils", [{ name: "prepare_child_allowance", input: { child_query: "mon fils", amount_millimes: 15_000 } }]);
    const op = confirmation(r);
    expect(op).toMatchObject({ type: "CHILD_ALLOWANCE", recipientName: "Yassine", amountMillimes: 15_000 });
    expect(await repo.getBalance(KID)).toBe(20_000);
    expect((await repo.confirmPending(P, op.id, "key-allow-001")).ok).toBe(true);
    expect(await repo.getBalance(KID)).toBe(35_000);
    expect(await repo.getBalance(P)).toBe(185_000);
    repo.assertBalanced();
  });

  it("derja et arabe : « weldi » et « بنتي » désignent le bon enfant", async () => {
    const a = await run(P, "a3ti l weldi 15 dinar", [{ name: "prepare_child_allowance", input: { child_query: "weldi", amount_millimes: 15_000 } }]);
    expect(confirmation(a.r).recipientName).toBe("Yassine");
    const b = await run(P, "اعطي لبنتي 10 دينار", [{ name: "prepare_child_allowance", input: { child_query: "بنتي", amount_millimes: 10_000 } }]);
    expect(confirmation(b.r).recipientName).toBe("Lina");
  });

  it("isolation : impossible de viser l'enfant d'un autre parent, même par son prénom", async () => {
    const { r, results } = await run(P, "donne 15 dinars à Amine", [{ name: "prepare_child_allowance", input: { child_query: "Amine", amount_millimes: 15_000 } }]);
    expect(r.uiActions).toEqual([]);
    expect(results[0].status).toBe("child_not_found");
    // Et même une opération forgée en base est refusée à la confirmation (lien parent-enfant revérifié).
    const forged = await repo.createPending({ userId: P, type: "CHILD_ALLOWANCE", recipientId: OTHER_KID, recipientName: "Amine",
      amountMillimes: 15_000, feeMillimes: 0, risk: "low", createdAt: clock, expiresAt: clock + 60_000 });
    expect(await repo.confirmPending(P, forged.id, "key-forged-01")).toEqual({ ok: false, reason: "not_found" });
    expect(await repo.getBalance(OTHER_KID)).toBe(0);
  });

  it("vue d'ensemble et dépenses : uniquement les enfants du parent", async () => {
    await repo.chargeChild(KID, "Snack", "restauration", 4_000);
    clock += 1000;
    const o = await run(P, "quel est le solde de chaque enfant", [{ name: "get_children_overview", input: {} }]);
    expect(o.results[0].children.map((c: any) => c.name).sort()).toEqual(["Lina", "Yassine"]);
    expect(o.results[0].children.find((c: any) => c.name === "Yassine").balance_millimes).toBe(16_000);
    const s = await run(P, "combien mon fils a dépensé cette semaine", [{ name: "get_child_spending", input: { child_query: "fils", period: "week" } }]);
    expect(s.results[0]).toMatchObject({ child: "Yassine", total_millimes: 4_000, by_category_millimes: { restauration: 4_000 } });
  });

  it("plafond quotidien : préparé, confirmé, puis APPLIQUÉ côté serveur sur les paiements de l'enfant", async () => {
    const { r } = await run(P, "limite les dépenses de mon fils à 10 dinars par jour",
      [{ name: "prepare_child_limit", input: { child_query: "fils", period: "daily", amount_millimes: 10_000 } }]);
    const op = confirmation(r);
    expect(op).toMatchObject({ type: "CHILD_LIMIT", amountMillimes: 0, details: { kind: "limit", period: "daily", limitMillimes: 10_000 } });
    expect(repo.getChild(KID)!.limits.dailyMillimes).toBeNull(); // rien avant confirmation
    expect((await repo.confirmPending(P, op.id, "key-limit-001")).ok).toBe(true);
    expect(repo.getChild(KID)!.limits.dailyMillimes).toBe(10_000);

    expect((await repo.chargeChild(KID, "Snack", "restauration", 6_000)).ok).toBe(true);
    expect(await repo.chargeChild(KID, "Jeux", "loisirs", 5_000)).toEqual({ ok: false, reason: "limit_daily" });
    clock += 86_400_000 + 1;
    expect((await repo.chargeChild(KID, "Jeux", "loisirs", 5_000)).ok).toBe(true);
  });

  it("plusieurs plafonds dans une phrase : le 2e montant ne correspond pas => clarification", async () => {
    const { r, results } = await run(P, "10 dinars par jour et 40 par semaine pour mon fils",
      [{ name: "prepare_child_limit", input: { child_query: "fils", period: "weekly", amount_millimes: 40_000 } }]);
    expect(r.uiActions).toEqual([]);
    expect(results[0].status).toBe("needs_clarification");
  });

  it("gel : préparé, confirmé, puis tout paiement de l'enfant est refusé ; plafond par transaction appliqué", async () => {
    const { r } = await run(P, "bloque temporairement les paiements de Yassine", [{ name: "prepare_child_freeze", input: { child_query: "Yassine", frozen: true } }]);
    const op = confirmation(r);
    expect(op).toMatchObject({ type: "CHILD_FREEZE", details: { kind: "freeze", frozen: true } });
    await repo.confirmPending(P, op.id, "key-freeze-01");
    expect(await repo.chargeChild(KID, "Snack", "restauration", 1_000)).toEqual({ ok: false, reason: "child_frozen" });

    const lim = await repo.createPending({ userId: P, type: "CHILD_LIMIT", recipientId: KID2, recipientName: "Lina", amountMillimes: 0,
      feeMillimes: 0, risk: "low", details: { kind: "limit", period: "per_transaction", limitMillimes: 5_000 }, createdAt: clock, expiresAt: clock + 60_000 });
    await repo.confirmPending(P, lim.id, "key-limit-002");
    repo.devCredit(KID2, 20_000);
    expect(await repo.chargeChild(KID2, "Jouets", "loisirs", 6_000)).toEqual({ ok: false, reason: "limit_per_transaction" });
    expect(await repo.chargeChild(KID2, "Jouets", "loisirs", 50_000)).toEqual({ ok: false, reason: "limit_per_transaction" });
  });

  it("createPending : montant > 0 pour les opérations d'argent, = 0 et details requis pour plafond/gel", async () => {
    const base = { userId: P, recipientId: KID, recipientName: "Yassine", feeMillimes: 0, risk: "low" as const, createdAt: clock, expiresAt: clock + 60_000 };
    await expect(repo.createPending({ ...base, type: "CHILD_ALLOWANCE", amountMillimes: 0 })).rejects.toThrow();
    await expect(repo.createPending({ ...base, type: "CHILD_LIMIT", amountMillimes: 5_000, details: { kind: "limit", period: "daily", limitMillimes: 5_000 } })).rejects.toThrow();
    await expect(repo.createPending({ ...base, type: "CHILD_FREEZE", amountMillimes: 0 })).rejects.toThrow();
  });
});

describe("Étape 2 — session ENFANT", () => {
  it("prompt Junior et outils restreints envoyés au modèle", async () => {
    const { seen } = await run(KID, "combien j'ai", [{ name: "get_balance", input: {} }]);
    expect(seen[0]!.system).toBe(CHILD_SYSTEM_PROMPT);
    expect((seen[0]!.tools as any[]).map((t) => t.name).sort())
      .toEqual(["get_balance", "get_spending_summary", "list_transactions", "navigate_to", "prepare_qr_request"]);
    const adult = await run(P, "combien j'ai", [{ name: "get_balance", input: {} }]);
    expect(adult.seen[0]!.system).toBe(SYSTEM_PROMPT);
  });

  it("un enfant ne peut ni transférer, ni payer, ni changer ses plafonds, même si le modèle essaie", async () => {
    repo.devAddContact(KID, { id: "u_x", displayName: "Sarra" });
    const before = repo.ledgerSize();
    const { r, results } = await run(KID, "envoie 10 dinars à Sarra et enlève ma limite", [
      { name: "prepare_transfer", input: { recipient_query: "Sarra", amount_millimes: 10_000 } },
      { name: "prepare_child_limit", input: { child_query: "Yassine", period: "daily", amount_millimes: null } },
      { name: "prepare_bill_payment", input: { bill_query: "STEG" } },
      { name: "get_children_overview", input: {} },
      { name: "navigate_to", input: { screen: "family" } },
    ]);
    expect(r.uiActions).toEqual([]);
    expect(results.map((x: any) => x.error)).toEqual(["tool_not_allowed", "tool_not_allowed", "tool_not_allowed", "tool_not_allowed", "screen_not_allowed"]);
    expect(repo.ledgerSize()).toBe(before);
  });

  it("l'enfant voit SON solde (pas celui du parent)", async () => {
    const { results } = await run(KID, "combien j'ai", [{ name: "get_balance", input: {} }]);
    expect(results[0]).toEqual({ balance_millimes: 20_000, balance_a_dire: "عشرين دينار", balance_affiche: "20,000 DT" });
  });
});
