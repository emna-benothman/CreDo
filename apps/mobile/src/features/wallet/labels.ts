import type { Approval, NotificationItem, Transaction, TransactionStatus } from "@/api/types";
import { formatDT } from "@/lib/format";
import type { IconName } from "@/ui/Icon";

export const CATEGORY: Record<string, string> = {
  topup: "Recharges", family: "Famille", transfer: "Transferts", bills: "Factures", food: "Cafés et repas",
  education: "Études", groceries: "Courses", savings: "Épargne", other: "Autre",
};

/** Categories a parent may block. Money inside the family can never be blocked. */
export const RESTRICTABLE = ["food", "education", "groceries", "bills", "transfer"] as const;

export const FREQUENCY = { daily: "chaque jour", weekly: "chaque semaine", monthly: "chaque mois" } as const;

export const TYPE: Record<Transaction["type"], string> = {
  topup: "Recharge simulée", allowance: "Argent de poche", transfer: "Transfert", payment: "Paiement",
  bill: "Facture", money_request: "Demande d’argent", reversal: "Remboursement",
  savings_in: "Mis de côté", savings_out: "Retiré de l’épargne",
};

export const STATUS: Record<TransactionStatus, { label: string; tone: "ok" | "warn" | "err" | "info" }> = {
  completed: { label: "Terminé", tone: "ok" }, processing: { label: "En cours", tone: "warn" },
  failed: { label: "Échoué", tone: "err" }, reversed: { label: "Remboursé", tone: "info" },
};

export const APPROVAL_STATUS: Record<Approval["status"], { label: string; tone: "ok" | "warn" | "err" | "info" }> = {
  pending: { label: "En attente", tone: "warn" }, executed: { label: "Acceptée", tone: "ok" },
  rejected: { label: "Refusée", tone: "err" }, cancelled: { label: "Annulée", tone: "info" },
  expired: { label: "Expirée", tone: "info" },
};

export const REASON: Record<string, string> = {
  over_per_payment_limit: "dépasse la limite par paiement",
  over_daily_limit: "dépasse la limite du jour",
  outside_family: "destinataire hors de la famille",
  spending_frozen: "dépenses gelées",
  category_blocked: "catégorie bloquée",
};

export const reasonText = (reasons: string[]) => reasons.map((r) => REASON[r] ?? r).join(", ");

export function transactionIcon(t: Pick<Transaction, "type" | "category" | "direction">): IconName {
  if (t.type === "topup") return "plus";
  if (t.type === "savings_in" || t.type === "savings_out") return "wallet";
  if (t.type === "bill") return "bolt";
  if (t.type === "reversal") return "down";
  if (t.type === "payment") return "bag";
  return t.direction === "in" ? "down" : "send";
}

export function billerIcon(name: string): IconName {
  return (["bolt", "drop", "doc", "road", "phone"].includes(name) ? name : "doc") as IconName;
}

export function notificationText(n: NotificationItem): { title: string; body: string; icon: IconName } {
  const p = n.params;
  const amount = p.amount_millimes !== undefined ? formatDT(p.amount_millimes) : "";
  switch (n.kind) {
    case "money.received": return { title: "Argent reçu", body: `${amount} de ${p.from} (simulation).`, icon: "down" };
    case "approval.requested": return { title: "Demande à valider", body: `${p.teen} : ${amount} · ${p.label}.`, icon: "clock" };
    case "approval.decided": return p.decision === "executed"
      ? { title: "Demande acceptée", body: `${amount} · ${p.label}.`, icon: "check" }
      : { title: "Demande refusée", body: `${amount} · ${p.label}.`, icon: "x" };
    // The playful login reminder (simulated, never a real bill): the server wrote the sentence and picked the icon.
    case "bill.demo_reminder": return { title: String(p.title ?? "Rappel de démo"), body: String(p.body ?? ""), icon: p.icon === "drop" ? "drop" : "bolt" };
    case "bill.completed": return { title: "Facture réglée (simulation)", body: `${p.biller} : ${amount}.`, icon: "bolt" };
    case "bill.failed": return { title: "Facture refusée, montant remboursé", body: `${p.biller} : ${amount}.`, icon: "bolt" };
    case "device.new_login": return { title: "Connexion depuis un nouvel appareil", body: `${p.device} (${p.platform}). Si ce n’est pas vous, changez de mot de passe et vérifiez la sécurité.`, icon: "shield" };
    case "device.enrollment_requested": return { title: "Un appareil demande l’accès", body: `${p.device}. N’acceptez que si vous l’avez devant vous.`, icon: "shield" };
    case "device.recovered": return { title: "Code de récupération utilisé", body: `${p.device} est désormais reconnu.`, icon: "shield" };
    case "security.stepup_failed": return { title: "Confirmation refusée", body: "Une signature invalide a été rejetée.", icon: "shield" };
    case "security.face_failed": return { title: "Visage non reconnu", body: "Une vérification du visage a échoué sur votre compte. Si ce n’est pas vous, changez de mot de passe et vérifiez vos appareils.", icon: "shield" };
    case "security.session_revoked": return { title: "Session fermée par sécurité", body: "Un ancien jeton a été réutilisé.", icon: "shield" };
    case "rules.changed": return { title: "Vos règles ont changé", body: "Consultez ce qu’il vous reste aujourd’hui.", icon: "users" };
    case "rules.frozen": return { title: "Dépenses gelées", body: "Votre parent a mis vos dépenses en pause.", icon: "snow" };
    case "rules.unfrozen": return { title: "Dépenses réactivées", body: "Vous pouvez de nouveau payer.", icon: "check" };
    case "family.spent": return { title: `Dépense de ${p.teen}`, body: `${amount} · ${p.label}.`, icon: "bag" };
    case "family.blocked": return { title: `Paiement refusé à ${p.teen}`, body: `${amount} · ${p.label} : ${REASON[p.reason] ?? p.reason}.`, icon: "shield" };
    case "limit.near": return { title: "Limite du jour presque atteinte", body: `${p.teen} : ${formatDT(p.spent_millimes)} sur ${formatDT(p.daily_max_millimes)}.`, icon: "clock" };
    case "allowance.paid": return { title: "Argent de poche reçu", body: `${amount} (simulation).`, icon: "down" };
    case "allowance.sent": return { title: "Argent de poche versé", body: `${amount} à ${p.teen}.`, icon: "send" };
    case "allowance.failed": return { title: "Argent de poche non versé", body: `Solde insuffisant pour ${amount} à ${p.teen}.`, icon: "x" };
    case "allowance.changed": return { title: "Argent de poche programmé", body: `${amount} ${FREQUENCY[p.frequency as keyof typeof FREQUENCY] ?? ""}.`, icon: "users" };
    case "allowance.stopped": return { title: "Argent de poche arrêté", body: "Les versements automatiques sont arrêtés.", icon: "users" };
    case "savings.progress": return { title: p.percent >= 100 ? "Objectif atteint" : "Objectif à moitié", body: `${p.name} : ${p.percent} %.`, icon: "wallet" };
    case "savings.child_progress": return { title: `Épargne de ${p.owner}`, body: `${p.name} : ${p.percent} %.`, icon: "wallet" };
    case "bill.due": return { title: p.overdue ? "Facture en retard" : "Facture à payer bientôt", body: `${p.biller} : ${amount}, échéance ${p.due_date}.`, icon: "bolt" };
    case "spending.unusual": return { title: "Dépense inhabituelle", body: `${amount} · ${p.label}.`, icon: "eye" };
    case "spending.unusual_child": return { title: `Dépense inhabituelle de ${p.owner}`, body: `${amount} · ${p.label}.`, icon: "eye" };
    case "device.teen_paired": return { title: "Téléphone associé", body: `${p.device} est maintenant associé à ${p.teen}.`, icon: "shield" };
    case "device.revoked": case "security.device_revoked": return { title: "Appareil retiré", body: `${p.device}.`, icon: "shield" };
    case "security.device_trusted": return { title: "Nouvel appareil autorisé", body: `${p.device}.`, icon: "shield" };
    case "security.failed_logins": return { title: "Essais de mot de passe", body: "Plusieurs mots de passe erronés sur votre compte. Si ce n’est pas vous, vérifiez la sécurité.", icon: "shield" };
    case "security.password_changed": return { title: "Mot de passe modifié", body: "Les autres sessions ont été fermées. Si ce n’est pas vous, utilisez un code de récupération.", icon: "shield" };
    case "security.settings_changed": return { title: "Réglage de sécurité modifié", body: ({ recovery_codes: "Nouveaux codes de récupération.", face_required_on: "Vérification du visage exigée.", face_required_off: "Vérification du visage désactivée.", face_erased: "Données du visage effacées.", voice_enrolled: "Voix enregistrée pour l’assistant.", voice_replaced: "Voix de l’assistant remplacée.", voice_erased: "Empreinte vocale effacée." } as Record<string, string>)[p.what] ?? "", icon: "shield" };
    default: return { title: "Notification", body: n.kind, icon: "bell" };
  }
}
