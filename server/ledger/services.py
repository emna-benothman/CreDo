"""The only code in CreDo that changes a balance."""
import secrets

from django.db import IntegrityError, transaction
from django.db.models import Sum

from common.errors import conflict
from ledger.models import JournalTransaction, LedgerAccount, Posting

REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def wallet_of(user):
    account = LedgerAccount.objects.filter(owner=user, kind=LedgerAccount.WALLET).first()
    if account:
        return account
    try:
        with transaction.atomic():
            return LedgerAccount.objects.create(owner=user, kind=LedgerAccount.WALLET, label=user.display_name)
    except IntegrityError:
        return LedgerAccount.objects.get(owner=user, kind=LedgerAccount.WALLET)


def savings_account(owner, label):
    return LedgerAccount.objects.create(owner=owner, kind=LedgerAccount.SAVINGS, label=label[:80])


def funding_account():
    account, _ = LedgerAccount.objects.get_or_create(
        kind=LedgerAccount.FUNDING, defaults={"label": "Recharge simulée", "allow_negative": True})
    return account


@transaction.atomic
def post(type, entries, *, actor=None, from_label, to_label, category="other", memo="",
         reverses=None, occurred_at=None):
    """entries: [(account, signed_millimes), ...]. Atomic, balanced, never overdraws a real account."""
    if type not in JournalTransaction.TYPES:
        raise ValueError("unknown transaction type")
    ids = [account.pk for account, _ in entries]
    amounts = [amount for _, amount in entries]
    if (len(entries) < 2 or len(set(ids)) != len(ids) or sum(amounts) != 0
            or any(not isinstance(a, int) or a == 0 for a in amounts)):
        raise ValueError("unbalanced or invalid entries")

    # Lock in a stable order so that two opposite transfers cannot deadlock.
    locked = {a.pk: a for a in LedgerAccount.objects.select_for_update().filter(pk__in=ids).order_by("pk")}
    if len(locked) != len(ids):
        raise ValueError("unknown account")
    new_balances = {}
    for account, amount in entries:
        row = locked[account.pk]
        balance = row.balance_millimes + amount
        if balance < 0 and not row.allow_negative:
            raise conflict("insufficient_funds", "Solde insuffisant.")
        new_balances[row.pk] = balance

    extra = {"occurred_at": occurred_at} if occurred_at else {}
    journal = JournalTransaction.objects.create(
        type=type, initiated_by_id_value=getattr(actor, "pk", None), category=category, memo=memo[:140],
        from_label=from_label[:80], to_label=to_label[:80], reverses=reverses,
        public_ref="CD-" + "".join(secrets.choice(REF_ALPHABET) for _ in range(8)), **extra)
    Posting.objects.bulk_create([
        Posting(transaction=journal, account_id=account.pk, amount_millimes=amount,
                balance_after_millimes=new_balances[account.pk]) for account, amount in entries])
    for pk, balance in new_balances.items():
        LedgerAccount.objects.filter(pk=pk).update(balance_millimes=balance)
    return journal


def discrepancies():
    """Every way the books could be wrong. Empty means consistent."""
    problems = []
    for row in LedgerAccount.objects.annotate(total=Sum("postings__amount_millimes")):
        if (row.total or 0) != row.balance_millimes:
            problems.append(f"account {row.pk}: cached {row.balance_millimes}, postings {row.total or 0}")
    unbalanced = Posting.objects.values("transaction").annotate(total=Sum("amount_millimes")).exclude(total=0)
    problems += [f"transaction {r['transaction']}: sum {r['total']}" for r in unbalanced]
    return problems
