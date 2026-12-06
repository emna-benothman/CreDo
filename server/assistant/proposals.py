"""Actions the assistant prepares, and their execution after the user confirms.

execute() is the tool called « execute_transfer » and its siblings: the language model
cannot reach it. It runs only from the confirmation endpoint, through the same services,
rules and device signatures as the buttons of the app.
"""
from datetime import timedelta

from django.utils import timezone

from accounts.models import User
from assistant.models import AssistantAction
from assistant.templates import FREQUENCIES, Money, label, money, text
from audit.services import record
from common.errors import ApiError, conflict, forbidden, not_found
from devices.services import require_stepup
from family import services as family
from ledger.services import wallet_of
from payments import services as payments
from payments.views import receipt
from planning import services as planning
from qr import services as qr

MINUTES = 5
MONEY_REQUEST_MAX = 500_000
ROWS = {
    "recipient": {"fr": "Destinataire", "en": "Recipient", "ar": "المستفيد", "aeb": "لشكون"},
    "amount": {"fr": "Montant", "en": "Amount", "ar": "المبلغ", "aeb": "المبلغ"},
    "teen": {"fr": "Adolescent", "en": "Teenager", "ar": "الطفل", "aeb": "الصغير"},
    "frequency": {"fr": "Fréquence", "en": "Frequency", "ar": "التكرار", "aeb": "كل قداش"},
    "biller": {"fr": "Service (simulation)", "en": "Biller (simulated)", "ar": "الخدمة (محاكاة)",
               "aeb": "الخدمة (محاكاة)"},
    "reference": {"fr": "Référence", "en": "Reference", "ar": "المرجع", "aeb": "المرجع"},
    "per": {"fr": "Par paiement", "en": "Per payment", "ar": "لكل عملية", "aeb": "في المرة"},
    "daily": {"fr": "Par jour", "en": "Per day", "ar": "يوميا", "aeb": "في النهار"},
    "type": {"fr": "Action", "en": "Action", "ar": "العملية", "aeb": "العملية"},
    "freeze": {"fr": "Geler les dépenses", "en": "Freeze spending", "ar": "تجميد المصاريف", "aeb": "تجميد المصروف"},
}


class Refused(Exception):
    """A proposal that the rules would refuse is not offered at all."""

    def __init__(self, key, **values):
        super().__init__(key)
        self.key, self.values = key, values


def _rows(language, pairs):
    return [[ROWS[k][language], v] for k, v in pairs]


def _check_funds(user, amount):
    balance = wallet_of(user).balance_millimes
    if balance < amount:
        raise Refused("insufficient", balance=Money(balance), amount=Money(amount))


def _teen_preview(user, operation):
    """What the family rules would say now. They are applied again, with locks, at execution."""
    if user.role != User.TEEN:
        return []
    _, outside, category = payments.describe(user, operation)
    decision, reasons = family.evaluate(user, operation["amount"], outside_family=outside, category=category)
    if decision == "deny":
        raise Refused("rule_denied", reason=f"reason_{reasons[0]}")
    return ["needs_approval"] if decision == "approve" else []


def view(user, kind, data, language):
    """Rows, sentence, signature requirement and warnings for a proposal, from current records."""
    warnings, stepup, rows, key, values = [], None, [], "", {}
    amount = data.get("amount")
    if kind == "transfer":
        recipient = payments.recipient_for(user, data["to_user_id"])
        _check_funds(user, amount)
        warnings += _teen_preview(user, {"type": "transfer", "to_user_id": data["to_user_id"], "amount": amount})
        if not family.same_family(user, recipient):
            warnings.append("outside_family")
        rows = _rows(language, [("recipient", recipient.display_name), ("amount", money(amount, language))])
        key, values = "confirm_transfer", {"amount": Money(amount), "name": recipient.display_name}
        stepup = ("transfer.send", {"to_user_id": data["to_user_id"], "amount_millimes": amount})
    elif kind == "bill":
        item = planning.upcoming_bill_of(user, data["bill_id"])
        amount = item.amount_millimes
        _check_funds(user, amount)
        warnings += _teen_preview(user, {"type": "bill", "biller_id": item.biller_id, "reference": item.reference,
                                         "amount": amount})
        rows = _rows(language, [("biller", item.biller.name), ("reference", item.reference),
                                ("amount", money(amount, language))])
        key, values = "confirm_bill", {"biller": item.biller.name, "amount": Money(amount)}
        stepup = ("bill.parent", {"biller_id": item.biller_id, "reference": item.reference,
                                  "amount_millimes": amount})
    elif kind in ("payment_request", "money_request"):
        rows = _rows(language, [("amount", money(amount, language))])
        key, values = ("confirm_request_qr" if kind == "payment_request" else "confirm_money_request",
                       {"amount": Money(amount)})
    elif kind == "allowance_schedule":
        teen = family.teen_of_parent(user, data["teen_id"])
        today = timezone.localdate().isoformat()
        rows = _rows(language, [("teen", teen.display_name), ("amount", money(amount, language)),
                                ("frequency", label(FREQUENCIES, data["frequency"], language))])
        key, values = "confirm_allowance", {"amount": Money(amount), "name": teen.display_name,
                                            "frequency": label(FREQUENCIES, data["frequency"], language)}
        stepup = ("allowance.set", {"teen_id": data["teen_id"], "amount_millimes": amount,
                                    "frequency": data["frequency"], "first_date": today})
    elif kind == "limits":
        teen = family.teen_of_parent(user, data["teen_id"])
        rows = _rows(language, [("teen", teen.display_name), ("per", money(data["per"], language)),
                                ("daily", money(data["daily"], language))])
        key, values = "confirm_limits", {"name": teen.display_name, "per": Money(data["per"]),
                                         "daily": Money(data["daily"])}
        stepup = ("rules.update", {"teen_id": data["teen_id"], "per_payment_max_millimes": data["per"],
                                   "daily_max_millimes": data["daily"], "version": data["version"]})
        amount = None
    elif kind == "freeze":
        teen = family.teen_of_parent(user, data["teen_id"])
        rows = _rows(language, [("teen", teen.display_name), ("type", ROWS["freeze"][language])])
        key, values = "confirm_freeze", {"name": teen.display_name}
    else:
        raise ValueError("unknown proposal")
    if amount and amount > 100_000:
        warnings.append("large_amount")
    if user.role != User.PARENT:
        stepup = None
    return {"rows": rows, "key": key, "values": values, "warnings": warnings, "stepup": stepup,
            "amount": amount}


def create(user, kind, data, language, source, *, unchecked_voice=False):
    shown = view(user, kind, data, language)
    action = AssistantAction.objects.create(
        user=user, kind=kind, data=data, language=language, source=source,
        # A dictated amount that nobody corrected must be typed again before it can be confirmed.
        requires_retype=unchecked_voice and shown["amount"] is not None and kind != "bill",
        expires_at=timezone.now() + timedelta(minutes=MINUTES))
    record(user, f"assistant.prepared_{kind}", "assistant", action, meta={"amount": shown["amount"], "source": source})
    return action, shown


def payload(action, shown=None):
    shown = shown or view(action.user, action.kind, action.data, action.language)
    warnings = list(shown["warnings"]) + (["dictated"] if action.source == "voice" else [])
    return {
        "id": action.pk, "kind": action.kind, "status": action.status, "rows": shown["rows"],
        "confirm_text": text(shown["key"], action.language, **shown["values"]),
        "amount_millimes": shown["amount"], "warnings": warnings, "requires_retype": action.requires_retype,
        "editable_amount": action.kind in ("transfer", "payment_request", "money_request", "allowance_schedule"),
        "stepup": None if shown["stepup"] is None else {"action": shown["stepup"][0], "params": shown["stepup"][1]},
        "expires_at": action.expires_at,
    }


def mine(user, action_id, *, lock=False):
    rows = AssistantAction.objects.select_related("user")
    if lock:
        rows = rows.select_for_update(of=("self",))
    action = rows.filter(pk=action_id, user=user).first()
    if action is None:
        raise not_found()
    if action.status != AssistantAction.PENDING:
        raise conflict("state_conflict", "Cette proposition n'est plus en attente.")
    if action.expires_at <= timezone.now():
        raise conflict("state_conflict", "Cette proposition a expiré. Redemandez-la.")
    return action


def revise(user, action_id, amount):
    """A corrected amount makes a new proposal; the old one can no longer be confirmed."""
    action = mine(user, action_id, lock=True)
    if action.kind not in ("transfer", "payment_request", "money_request", "allowance_schedule"):
        raise conflict("state_conflict", "Le montant de cette proposition n'est pas modifiable.")
    if action.kind == "money_request" and amount > MONEY_REQUEST_MAX:
        raise ApiError("validation_error", "Maximum 500 DT par demande.", 400, "amount_millimes")
    fresh, shown = create(user, action.kind, {**action.data, "amount": amount}, action.language, "text")
    action.status = "replaced"
    action.save(update_fields=["status"])
    return fresh, shown


def execute(request, action_id):
    """Call inside the idempotent transaction. Returns (status, body, message key, values)."""
    user = request.user
    action = mine(user, action_id, lock=True)
    if action.requires_retype and request.data.get("retyped_millimes") != action.data.get("amount"):
        raise ApiError("amount_mismatch", "Retapez le montant exact pour confirmer une commande dictée.", 400,
                       "retyped_millimes")
    try:
        shown = view(user, action.kind, action.data, action.language)
    except Refused as refusal:
        if refusal.key == "insufficient":
            raise conflict("insufficient_funds", "Solde insuffisant.")
        raise forbidden("Cette dépense est refusée par les règles de votre parent.", "rule_denied")
    if shown["stepup"]:
        require_stepup(request, *shown["stepup"])
    kind, data = action.kind, action.data
    status, body, key, values = 200, {"status": "done"}, "", {}
    if kind in ("transfer", "bill"):
        if kind == "transfer":
            operation = {"type": "transfer", "to_user_id": data["to_user_id"], "amount": data["amount"], "note": ""}
        else:
            from planning.views import bill_operation

            operation = bill_operation(user, data["bill_id"])
        approval = journal = None
        if user.role == User.PARENT:
            journal = payments.execute(user, operation)
        else:
            journal, approval = payments.teen_spend(user, operation)
        if approval:
            status, body, key = 202, {"status": "needs_approval", "approval_id": approval.pk}, "needs_approval"
        else:
            status, body = 201, receipt(user, journal)
            balance = body["balance_after_millimes"]
            if kind == "transfer":
                key, values = "done_transfer", {"amount": Money(operation["amount"]), "name": journal.to_label,
                                                "balance": Money(balance)}
            else:
                key, values = "done_bill", {"biller": journal.to_label, "amount": Money(operation["amount"])}
    elif kind == "payment_request":
        code, secret = qr.request_code(user, data["amount"], "")
        status, key, values = 201, "done_request_qr", {"amount": Money(data["amount"])}
        body = {"status": "done", "qr": {"qr_id": code.pk, "code": secret, "amount_millimes": data["amount"],
                                         "expires_at": code.expires_at}}
    elif kind == "money_request":
        if user.role != User.TEEN:
            raise forbidden()
        item = family.create_approval(user, "money_request", data["amount"], "Demande d'argent",
                                      {"type": "money_request"}, [])
        status, key, values = 201, "done_money_request", {"amount": Money(data["amount"])}
        body = {"status": "needs_approval", "approval_id": item.pk}
    elif kind == "allowance_schedule":
        teen = family.teen_of_parent(user, data["teen_id"])
        planning.set_allowance(user, teen, data["amount"], data["frequency"], timezone.localdate())
        key, values = "done_allowance", {"amount": Money(data["amount"]), "name": teen.display_name,
                                         "frequency": label(FREQUENCIES, data["frequency"], action.language)}
    elif kind == "limits":
        teen = family.teen_of_parent(user, data["teen_id"])
        family.update_rules(user, teen, data["per"], data["daily"], data["version"])
        key, values = "done_limits", {"name": teen.display_name}
    elif kind == "freeze":
        teen = family.teen_of_parent(user, data["teen_id"])
        family.set_frozen(user, teen, True)
        key, values = "done_freeze", {"name": teen.display_name}
    action.status = "executed"
    action.save(update_fields=["status"])
    record(user, f"assistant.executed_{kind}", "assistant", action, meta={"amount": shown["amount"]}, request=request)
    return status, body, key, values


