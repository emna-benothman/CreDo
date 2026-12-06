"""CreDo Family: members, pairing, spending rules and approvals."""
import secrets
from datetime import datetime, time, timedelta

from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone

from accounts.models import Session, User
from audit.services import record
from common.crypto import sha256_hex
from common.errors import ApiError, conflict, forbidden, invalid, not_found
from family.models import ApprovalRequest, ChildRules, Family, FamilyMember, PairingCode
from ledger import services as ledger
from ledger.models import LedgerAccount, Posting
from ledger.services import wallet_of
from notify.models import Notification
from notify.services import send

TEEN_AGES = range(13, 18)
PAIRING_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
APPROVAL_HOURS = 24
SPEND_TYPES = ["payment", "transfer", "bill"]
# What a parent may block. Money moving inside the family can never be blocked.
RESTRICTABLE = ["food", "education", "groceries", "bills", "transfer"]
NEAR_LIMIT = 0.8


def create_family(parent, name):
    family = Family.objects.create(name=name.strip()[:60])
    FamilyMember.objects.create(family=family, user=parent, role=User.PARENT)
    return family


def family_of(user):
    member = FamilyMember.objects.select_related("family").filter(user=user).first()
    return member.family if member else None


def teens_of(parent):
    if parent.role != User.PARENT:
        return User.objects.none()
    return User.objects.filter(role=User.TEEN, is_active=True,
                               membership__family__members__user=parent).order_by("created_at")


def parents_of(teen):
    return User.objects.filter(role=User.PARENT, is_active=True,
                               membership__family__members__user=teen)


def same_family(a, b):
    return FamilyMember.objects.filter(user=a, family__members__user=b).exists()


def teen_of_parent(parent, teen_id):
    teen = teens_of(parent).filter(pk=teen_id).first()
    if teen is None:
        raise not_found()
    return teen


# --- children and pairing ---------------------------------------------------

def add_child(parent, display_name, birth_year):
    if timezone.localdate().year - birth_year not in TEEN_AGES:
        raise invalid("CreDo Famille accueille les adolescents de 13 à 17 ans.", "birth_year")
    if teens_of(parent).count() >= 6:
        raise conflict("state_conflict", "Nombre maximal d'adolescents atteint.")
    teen = User.objects.create_user(role=User.TEEN, display_name=display_name.strip(), birth_year=birth_year)
    FamilyMember.objects.create(family=family_of(parent), user=teen, role=User.TEEN)
    ChildRules.objects.create(teen=teen)
    wallet_of(teen)
    record(parent, "family.child_added", "rules", teen)
    return teen


def new_pairing_code(parent, teen):
    PairingCode.objects.filter(teen=teen, used_at__isnull=True).update(used_at=timezone.now())
    raw = "".join(secrets.choice(PAIRING_ALPHABET) for _ in range(8))
    item = PairingCode.objects.create(family=family_of(parent), teen=teen, code_hash=sha256_hex(raw),
                                      expires_at=timezone.now() + timedelta(minutes=10))
    record(parent, "family.pairing_code", "device", teen)
    return f"{raw[:4]}-{raw[4:]}", item.expires_at


def consume_pairing_code(text):
    """Call inside a transaction."""
    raw = text.upper().replace("-", "").replace(" ", "").removeprefix("CREDO://PAIR/1/")
    item = (PairingCode.objects.select_for_update().select_related("teen")
            .filter(code_hash=sha256_hex(raw), used_at__isnull=True, expires_at__gt=timezone.now()).first())
    if item is None:
        raise ApiError("pairing_invalid", "Code d'association invalide ou expiré.", 400, "pairing_code")
    item.used_at = timezone.now()
    item.save(update_fields=["used_at"])
    return item.teen


# --- rules --------------------------------------------------------------------

def spent_today(teen):
    start = timezone.make_aware(datetime.combine(timezone.localdate(), time.min))
    rows = Posting.objects.filter(account__owner=teen, transaction__occurred_at__gte=start).filter(
        Q(transaction__type__in=SPEND_TYPES)
        | Q(transaction__type="reversal", transaction__reverses__occurred_at__gte=start))
    return max(0, -(rows.aggregate(total=Sum("amount_millimes"))["total"] or 0))


def evaluate(teen, amount, *, outside_family=False, category=None):
    """Deterministic. Call after locking the teen's wallet. Returns (decision, reasons)."""
    rules = ChildRules.objects.get(teen=teen)
    if rules.spending_frozen:
        return "deny", ["spending_frozen"]
    if category in rules.blocked_categories:
        return "deny", ["category_blocked"]
    reasons = []
    if amount > rules.per_payment_max_millimes:
        reasons.append("over_per_payment_limit")
    if spent_today(teen) + amount > rules.daily_max_millimes:
        reasons.append("over_daily_limit")
    if outside_family:
        reasons.append("outside_family")
    return ("approve" if reasons else "allow"), reasons


def rules_payload(teen):
    rules = ChildRules.objects.get(teen=teen)
    spent = spent_today(teen)
    return {"teen_id": teen.pk, "per_payment_max_millimes": rules.per_payment_max_millimes,
            "daily_max_millimes": rules.daily_max_millimes, "spending_frozen": rules.spending_frozen,
            "blocked_categories": rules.blocked_categories, "spent_today_millimes": spent,
            "remaining_today_millimes": max(0, rules.daily_max_millimes - spent), "version": rules.version}


def update_rules(parent, teen, per_payment, daily, version, blocked=None):
    rules = ChildRules.objects.select_for_update().get(teen=teen)
    if rules.version != version:
        raise conflict("state_conflict", "Les règles ont changé entre-temps. Rechargez la page.")
    before = {"per_payment": rules.per_payment_max_millimes, "daily": rules.daily_max_millimes,
              "blocked": rules.blocked_categories}
    rules.per_payment_max_millimes, rules.daily_max_millimes = per_payment, daily
    if blocked is not None:
        rules.blocked_categories = sorted(set(blocked))
    rules.version += 1
    rules.save()
    record(parent, "rules.updated", "rules", teen, meta={"before": before, "after": {
        "per_payment": per_payment, "daily": daily, "blocked": rules.blocked_categories}})
    send(teen, "rules.changed", "teen", teen.pk)


def set_frozen(parent, teen, frozen):
    rules = ChildRules.objects.select_for_update().get(teen=teen)
    if rules.spending_frozen != frozen:
        rules.spending_frozen, rules.version = frozen, rules.version + 1
        rules.save()
        record(parent, "rules.frozen" if frozen else "rules.unfrozen", "rules", teen)
        send(teen, "rules.frozen" if frozen else "rules.unfrozen", "teen", teen.pk)


# --- activity alerts ------------------------------------------------------------

def alert_spend(teen, amount, label):
    """Tell the parents what was spent, and once a day when the daily limit is nearly used."""
    rules = ChildRules.objects.get(teen=teen)
    spent = spent_today(teen)
    for parent in parents_of(teen):
        send(parent, "family.spent", "teen", teen.pk,
             {"teen": teen.display_name, "amount_millimes": amount, "label": label})
    if not rules.daily_max_millimes or spent < NEAR_LIMIT * rules.daily_max_millimes:
        return
    start = timezone.make_aware(datetime.combine(timezone.localdate(), time.min))
    for user in [teen, *parents_of(teen)]:
        if not Notification.objects.filter(user=user, kind="limit.near", ref_id=str(teen.pk),
                                           created_at__gte=start).exists():
            send(user, "limit.near", "teen", teen.pk,
                 {"teen": teen.display_name, "spent_millimes": spent, "daily_max_millimes": rules.daily_max_millimes})


def alert_blocked(teen, amount, label, reasons):
    record(teen, "money.denied", "money", outcome="denied", meta={"reasons": reasons, "amount": amount})
    for parent in parents_of(teen):
        send(parent, "family.blocked", "teen", teen.pk,
             {"teen": teen.display_name, "amount_millimes": amount, "label": label, "reason": reasons[0]})


# --- managing a child ------------------------------------------------------------

def rename_child(parent, teen, display_name):
    teen.display_name = display_name.strip()
    teen.save(update_fields=["display_name"])
    record(parent, "family.child_renamed", "rules", teen)


def remove_child(parent, teen):
    """Close a teenager's account. Call inside the step-up transaction. Money goes back to the parent."""
    from devices.models import Device
    from planning.services import close_everything

    close_everything(parent, teen)
    wallet = LedgerAccount.objects.select_for_update().get(pk=wallet_of(teen).pk)
    if wallet.balance_millimes:
        ledger.post("transfer", [(wallet, -wallet.balance_millimes), (wallet_of(parent), wallet.balance_millimes)],
                    actor=parent, from_label=teen.display_name, to_label=parent.display_name, category="family",
                    memo="Fermeture du compte adolescent")
    ApprovalRequest.objects.filter(teen=teen, status="pending").update(status="cancelled")
    PairingCode.objects.filter(teen=teen, used_at__isnull=True).update(used_at=timezone.now())
    now = timezone.now()
    Device.objects.filter(user=teen).update(status=Device.REVOKED, revoked_at=now)
    Session.objects.filter(user=teen, revoked_at__isnull=True).update(revoked_at=now)
    teen.is_active, teen.pin_hash = False, ""
    teen.save(update_fields=["is_active", "pin_hash"])
    record(parent, "family.child_removed", "rules", teen)


# --- approvals ------------------------------------------------------------------

def expire_due():
    ApprovalRequest.objects.filter(status="pending", expires_at__lte=timezone.now()).update(status="expired")


def approvals_visible_to(user):
    expire_due()
    rows = ApprovalRequest.objects.select_related("teen").order_by("-created_at")
    if user.role == User.PARENT:
        return rows.filter(family__members__user=user)
    return rows.filter(teen=user)


def approval_payload(item):
    return {"id": item.pk, "teen_id": item.teen_id, "teen": item.teen.display_name, "kind": item.kind,
            "amount_millimes": item.amount_millimes, "label": item.label, "note": item.note,
            "reasons": item.reasons, "status": item.status, "created_at": item.created_at,
            "expires_at": item.expires_at, "transaction_id": item.transaction_id}


def create_approval(teen, kind, amount, label, operation, reasons, note=""):
    if ApprovalRequest.objects.filter(teen=teen, status="pending").count() >= 10:
        raise conflict("state_conflict", "Trop de demandes en attente.")
    item = ApprovalRequest.objects.create(
        family=family_of(teen), teen=teen, kind=kind, amount_millimes=amount, label=label[:80],
        note=note[:140], operation=operation, reasons=reasons,
        expires_at=timezone.now() + timedelta(hours=APPROVAL_HOURS))
    for parent in parents_of(teen):
        send(parent, "approval.requested", "approval", item.pk,
             {"teen": teen.display_name, "amount_millimes": amount, "label": item.label})
    record(teen, "approval.requested", "money", item, meta={"amount": amount, "reasons": reasons})
    return item


def approval_for_parent(parent, approval_id):
    expire_due()
    item = approvals_visible_to(parent).filter(pk=approval_id).first() if parent.role == User.PARENT else None
    if item is None:
        raise not_found()
    if item.status != "pending":
        raise conflict("state_conflict", "Cette demande n'est plus en attente.")
    return item


def approve(parent, approval_id):
    """Call inside the step-up transaction. Rules and funds are checked again now."""
    from payments.services import execute

    item = (ApprovalRequest.objects.select_for_update(of=("self",)).select_related("teen")
            .filter(pk=approval_id, family__members__user=parent).first())
    if item is None:
        raise not_found()
    if item.status != "pending" or item.expires_at <= timezone.now():
        raise conflict("state_conflict", "Cette demande n'est plus en attente.")
    if item.kind != "money_request":
        rules = ChildRules.objects.get(teen=item.teen)
        if rules.spending_frozen:
            raise forbidden("Les dépenses de cet adolescent sont gelées.", "rule_denied")
        if item.operation.get("category") in rules.blocked_categories:
            raise forbidden("Cette catégorie est désormais bloquée pour cet adolescent.", "rule_denied")
    if item.kind == "money_request":
        journal = execute(parent, {"type": "transfer", "to_user_id": str(item.teen_id),
                                   "amount": item.amount_millimes, "note": item.note},
                          journal_type="money_request")
    else:
        journal = execute(item.teen, item.operation, approved=True)
    item.status, item.decided_by, item.decided_at, item.transaction = "executed", parent, timezone.now(), journal
    item.save(update_fields=["status", "decided_by", "decided_at", "transaction"])
    send(item.teen, "approval.decided", "approval", item.pk,
         {"decision": "executed", "amount_millimes": item.amount_millimes, "label": item.label})
    record(parent, "approval.executed", "money", item)
    return item


@transaction.atomic
def close(user, approval_id, outcome):
    """outcome: rejected (parent) or cancelled (the teen who asked)."""
    rows = ApprovalRequest.objects.select_for_update(of=("self",)).select_related("teen")
    if outcome == "rejected":
        item = rows.filter(pk=approval_id, family__members__user=user).first() if user.role == User.PARENT else None
    else:
        item = rows.filter(pk=approval_id, teen=user).first()
    if item is None:
        raise not_found()
    if item.status != "pending":
        raise conflict("state_conflict", "Cette demande n'est plus en attente.")
    item.status, item.decided_by, item.decided_at = outcome, user, timezone.now()
    item.save(update_fields=["status", "decided_by", "decided_at"])
    if outcome == "rejected":
        send(item.teen, "approval.decided", "approval", item.pk,
             {"decision": "rejected", "amount_millimes": item.amount_millimes, "label": item.label})
    record(user, f"approval.{outcome}", "money", item)
    return item
