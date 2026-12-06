"""Every movement of simulated money goes through spend() or execute().

An operation is a small dict that can be executed now, or stored in an approval
request and executed later:
    {"type": "transfer", "to_user_id", "amount", "note"}
    {"type": "payment",  "qr_id", "amount", "note"}
    {"type": "bill",     "biller_id", "reference", "amount"}
"""
import re
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from accounts.models import User
from accounts.services import normalise_login
from audit.services import record
from common.errors import ApiError, conflict, forbidden, invalid, not_found
from family import services as family
from insights.services import alert_if_unusual
from ledger import services as ledger
from ledger.models import LedgerAccount
from notify.services import send
from payments.models import Biller, BillOrder
from qr import services as qr
from qr.models import QrCode

TOPUP_MAX = 1_000_000
DENIALS = {"spending_frozen": "Les dépenses sont gelées par votre parent.",
           "category_blocked": "Votre parent a bloqué cette catégorie de dépenses."}


# --- targets ------------------------------------------------------------------

def recipient_for(sender, user_id):
    """Active parents can receive from anyone; teenagers only from their own family."""
    user = User.objects.filter(pk=user_id, is_active=True).first()
    if user is None or user.pk == sender.pk:
        raise not_found("Destinataire introuvable.")
    if user.role == User.TEEN and not family.same_family(sender, user):
        raise not_found("Destinataire introuvable.")
    return user


def lookup_recipient(sender, phone):
    login = normalise_login(phone)
    user = User.objects.filter(login=login, role=User.PARENT, is_active=True).exclude(pk=sender.pk).first()
    if user is None:
        raise not_found("Aucun compte CreDo pour ce numéro.")
    return user


def biller_for(biller_id, reference):
    biller = Biller.objects.filter(pk=biller_id).first()
    if biller is None:
        raise not_found("Service inconnu.")
    if not re.fullmatch(biller.reference_regex, reference):
        raise invalid(f"{biller.reference_label} invalide.", "reference")
    return biller


# --- execution ------------------------------------------------------------------

def execute(payer, operation, *, approved=False, journal_type=None):
    """Post one operation for payer. Call inside a transaction, after authorisation."""
    kind, amount = operation["type"], operation["amount"]
    source = ledger.wallet_of(payer)
    if kind == "transfer":
        recipient = recipient_for(payer, operation["to_user_id"])
        if journal_type is None:
            allowance = (payer.role == User.PARENT and recipient.role == User.TEEN
                         and family.same_family(payer, recipient))
            journal_type = "allowance" if allowance else "transfer"
        journal = ledger.post(
            journal_type, [(source, -amount), (ledger.wallet_of(recipient), amount)], actor=payer,
            from_label=payer.display_name, to_label=recipient.display_name,
            category="family" if family.same_family(payer, recipient) else "transfer",
            memo=operation.get("note", ""))
        _received(recipient, payer, journal, amount)
    elif kind == "payment":
        target = qr.payable(payer, operation["qr_id"], amount, check_expiry=not approved, lock=True)
        code = target.code
        if code.merchant:
            destination, category = code.merchant.account, code.merchant.category
        else:
            destination = ledger.wallet_of(code.recipient)
            category = "family" if family.same_family(payer, code.recipient) else "transfer"
        journal = ledger.post(
            "payment" if code.merchant else (journal_type or "transfer"),
            [(source, -target.amount), (destination, target.amount)], actor=payer,
            from_label=payer.display_name, to_label=target.label, category=category,
            memo=operation.get("note") or code.note)
        if code.single_use:
            QrCode.objects.filter(pk=code.pk).update(used_at=timezone.now())
        if code.recipient:
            _received(code.recipient, payer, journal, target.amount)
    elif kind == "bill":
        from planning.services import mark_bill_paid

        biller = biller_for(operation["biller_id"], operation["reference"])
        journal = ledger.post(
            "bill", [(source, -amount), (biller.account, amount)], actor=payer,
            from_label=payer.display_name, to_label=biller.name, category="bills",
            memo=f"{biller.reference_label} {operation['reference']} (simulation)")
        BillOrder.objects.create(
            transaction=journal, payer=payer, biller=biller, reference=operation["reference"],
            settle_after=timezone.now() + timedelta(seconds=settings.BILL_SETTLE_SECONDS))
        if operation.get("upcoming_id"):
            mark_bill_paid(payer, operation["upcoming_id"], journal)
    else:
        raise ValueError("unknown operation")
    record(payer, f"money.{journal.type}", "money", journal,
           meta={"amount": amount, "approved_by_parent": approved})
    if payer.role == User.TEEN:
        family.alert_spend(payer, amount, journal.to_label)
    alert_if_unusual(payer, journal)
    return journal


def _received(recipient, sender, journal, amount):
    send(recipient, "money.received", "transaction", journal.pk,
         {"from": sender.display_name, "amount_millimes": amount})


def describe(payer, operation):
    """(label, is outside the family, category) for the rules and for approval cards."""
    if operation["type"] == "transfer":
        recipient = recipient_for(payer, operation["to_user_id"])
        outside = not family.same_family(payer, recipient)
        return recipient.display_name, outside, "transfer" if outside else "family"
    if operation["type"] == "payment":
        target = qr.payable(payer, operation["qr_id"], operation["amount"])
        code = target.code
        outside = bool(code.recipient and not family.same_family(payer, code.recipient))
        if code.merchant:
            return target.label, outside, code.merchant.category
        return target.label, outside, "transfer" if outside else "family"
    return biller_for(operation["biller_id"], operation["reference"]).name, False, "bills"


def teen_spend(teen, operation):
    """Apply the family rules. Call inside a transaction."""
    # The wallet lock serialises concurrent payments, so daily limits cannot be raced.
    wallet = ledger.wallet_of(teen)
    wallet = LedgerAccount.objects.select_for_update().get(pk=wallet.pk)
    label, outside, category = describe(teen, operation)
    operation = {**operation, "category": category}
    decision, reasons = family.evaluate(teen, operation["amount"], outside_family=outside, category=category)
    if decision == "deny":
        error = forbidden(DENIALS[reasons[0]], "rule_denied")
        # Written after the rollback, otherwise the refusal would leave no trace.
        error.after_rollback = lambda: family.alert_blocked(teen, operation["amount"], label, reasons)
        raise error
    if wallet.balance_millimes < operation["amount"]:
        raise conflict("insufficient_funds", "Solde insuffisant.")
    if decision == "approve":
        item = family.create_approval(teen, operation["type"], operation["amount"], label, operation, reasons,
                                      operation.get("note", ""))
        return None, item
    return execute(teen, operation), None


def topup(parent, amount):
    if amount > TOPUP_MAX:
        raise ApiError("validation_error", "Recharge limitée à 1 000 DT.", 400, "amount_millimes")
    journal = ledger.post(
        "topup", [(ledger.funding_account(), -amount), (ledger.wallet_of(parent), amount)], actor=parent,
        from_label="Recharge simulée", to_label=parent.display_name, category="topup",
        memo="Argent fictif de démonstration")
    record(parent, "money.topup", "money", journal, meta={"amount": amount})
    return journal
