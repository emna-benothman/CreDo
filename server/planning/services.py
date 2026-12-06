"""Allowances, savings pots, budgets and bill reminders. Money still moves only through the ledger."""
import calendar
from datetime import date, timedelta

from django.db import IntegrityError, transaction
from django.utils import timezone

from accounts.models import User
from audit.services import record
from common.errors import ApiError, conflict, invalid, not_found
from ledger import services as ledger
from ledger.models import LedgerAccount
from notify.services import send
from planning.models import AllowanceRun, AllowanceSchedule, Budget, SavingsGoal, UpcomingBill

REMIND_DAYS = 3
MAX_GOALS = 8
BUDGET_CATEGORIES = ["food", "education", "groceries", "bills", "transfer", "family", "other"]


# --- allowances ---------------------------------------------------------------

def following_date(day, frequency, anchor_day):
    if frequency == "daily":
        return day + timedelta(days=1)
    if frequency == "weekly":
        return day + timedelta(days=7)
    year, month = (day.year + 1, 1) if day.month == 12 else (day.year, day.month + 1)
    return date(year, month, min(anchor_day, calendar.monthrange(year, month)[1]))


def set_allowance(parent, teen, amount, frequency, first_date):
    today = timezone.localdate()
    if first_date < today or first_date > today + timedelta(days=62):
        raise invalid("La première date doit être comprise entre aujourd'hui et deux mois.", "first_date")
    schedule, _ = AllowanceSchedule.objects.update_or_create(teen=teen, defaults={
        "parent": parent, "amount_millimes": amount, "frequency": frequency, "next_date": first_date,
        "anchor_day": first_date.day, "active": True})
    record(parent, "allowance.scheduled", "rules", schedule, meta={"amount": amount, "frequency": frequency})
    send(teen, "allowance.changed", "teen", teen.pk, {"amount_millimes": amount, "frequency": frequency})
    return schedule


def stop_allowance(parent, teen):
    if AllowanceSchedule.objects.filter(teen=teen, active=True).update(active=False):
        record(parent, "allowance.stopped", "rules", teen)
        send(teen, "allowance.stopped", "teen", teen.pk)


def schedule_payload(schedule):
    if schedule is None or not schedule.active:
        return None
    return {"amount_millimes": schedule.amount_millimes, "frequency": schedule.frequency,
            "next_date": schedule.next_date}


def allowance_of(teen):
    return AllowanceSchedule.objects.filter(teen=teen).first()


def allowance_history(teen, limit=30):
    """Pocket money and accepted money requests that reached this teenager, newest first."""
    from ledger.models import Posting

    rows = (Posting.objects.filter(account__owner=teen, account__kind=LedgerAccount.WALLET, amount_millimes__gt=0,
                                   transaction__type__in=["allowance", "money_request"])
            .select_related("transaction").order_by("-transaction__occurred_at")[:limit])
    failed = AllowanceRun.objects.filter(schedule__teen=teen, status="failed").order_by("-created_at")[:5]
    return {
        "received": [{"transaction_id": p.transaction_id, "amount_millimes": p.amount_millimes,
                      "type": p.transaction.type, "memo": p.transaction.memo,
                      "occurred_at": p.transaction.occurred_at} for p in rows],
        "failed": [{"due_date": r.due_date, "amount_millimes": r.amount_millimes} for r in failed],
    }


def run_due_allowances(today=None):
    today = today or timezone.localdate()
    ids = list(AllowanceSchedule.objects.filter(active=True, next_date__lte=today).values_list("pk", flat=True))
    for pk in ids:
        _pay_allowance(pk, today)


@transaction.atomic
def _pay_allowance(pk, today):
    schedule = (AllowanceSchedule.objects.select_for_update(of=("self",), skip_locked=True)
                .select_related("teen", "parent").filter(pk=pk, active=True, next_date__lte=today).first())
    if schedule is None or not schedule.teen.is_active or not schedule.parent.is_active:
        return
    due = schedule.next_date
    amount, parent, teen = schedule.amount_millimes, schedule.parent, schedule.teen
    try:
        with transaction.atomic():
            journal = ledger.post(
                "allowance", [(ledger.wallet_of(parent), -amount), (ledger.wallet_of(teen), amount)], actor=parent,
                from_label=parent.display_name, to_label=teen.display_name, category="family",
                memo="Argent de poche automatique")
    except ApiError:
        journal = None
    AllowanceRun.objects.create(schedule=schedule, due_date=due, amount_millimes=amount,
                                status="paid" if journal else "failed", transaction=journal)
    # Missed dates are not paid in a batch: one payment, then the next future date.
    upcoming = following_date(due, schedule.frequency, schedule.anchor_day)
    while upcoming <= today:
        upcoming = following_date(upcoming, schedule.frequency, schedule.anchor_day)
    schedule.next_date = upcoming
    schedule.save(update_fields=["next_date"])
    params = {"teen": teen.display_name, "amount_millimes": amount}
    if journal:
        send(teen, "allowance.paid", "transaction", journal.pk, params)
        send(parent, "allowance.sent", "transaction", journal.pk, params)
    else:
        send(parent, "allowance.failed", "teen", teen.pk, params)
    record(parent, "allowance.run", "money", schedule, outcome="ok" if journal else "denied",
           meta={"amount": amount, "due": due.isoformat()})


# --- savings pots ---------------------------------------------------------------

def goal_of(owner, goal_id, *, lock=False):
    rows = SavingsGoal.objects.select_related("account")
    if lock:
        rows = rows.select_for_update(of=("self",))
    goal = rows.filter(pk=goal_id, owner=owner, closed_at__isnull=True).first()
    if goal is None:
        raise not_found("Objectif introuvable.")
    return goal


def goals_of(owner):
    return SavingsGoal.objects.filter(owner=owner, closed_at__isnull=True).select_related("account").order_by("created_at")


def goal_payload(goal, today=None):
    today = today or timezone.localdate()
    saved = LedgerAccount.objects.values_list("balance_millimes", flat=True).get(pk=goal.account_id)
    remaining = max(0, goal.target_millimes - saved)
    weekly = None
    if remaining and goal.target_date and goal.target_date > today:
        weeks = max(1, -(-(goal.target_date - today).days // 7))
        weekly = -(-remaining // weeks)  # round up: saving this much each week reaches the target
    return {"id": goal.pk, "name": goal.name, "target_millimes": goal.target_millimes, "saved_millimes": saved,
            "remaining_millimes": remaining, "percent": min(100, saved * 100 // goal.target_millimes),
            "target_date": goal.target_date, "weekly_needed_millimes": weekly}


@transaction.atomic
def create_goal(owner, name, target, target_date=None):
    if goals_of(owner).count() >= MAX_GOALS:
        raise conflict("state_conflict", "Nombre maximal d'objectifs atteint.")
    if target_date and target_date <= timezone.localdate():
        raise invalid("La date visée doit être future.", "target_date")
    account = ledger.savings_account(owner, f"Épargne : {name}")
    goal = SavingsGoal.objects.create(owner=owner, name=name.strip(), target_millimes=target,
                                      target_date=target_date, account=account)
    record(owner, "savings.created", "money", goal, meta={"target": target})
    return goal


def move_savings(owner, goal_id, amount, direction):
    """direction: in (wallet to pot) or out (pot to wallet). Call inside a transaction."""
    goal = goal_of(owner, goal_id, lock=True)
    wallet, pot = ledger.wallet_of(owner), goal.account
    source, target = (wallet, pot) if direction == "in" else (pot, wallet)
    label = f"Épargne : {goal.name}"
    journal = ledger.post(
        f"savings_{direction}", [(source, -amount), (target, amount)], actor=owner,
        from_label=owner.display_name if direction == "in" else label,
        to_label=label if direction == "in" else owner.display_name, category="savings")
    record(owner, f"savings.{direction}", "money", journal, meta={"amount": amount})
    if direction == "in":
        _announce_progress(goal)
    return journal


def _announce_progress(goal):
    state = goal_payload(goal)
    reached = 100 if state["percent"] >= 100 else 50 if state["percent"] >= 50 else 0
    if reached <= goal.milestone:
        return
    goal.milestone = reached
    goal.save(update_fields=["milestone"])
    params = {"name": goal.name, "percent": reached, "owner": goal.owner.display_name}
    send(goal.owner, "savings.progress", "goal", goal.pk, params)
    if goal.owner.role == User.TEEN:
        from family.services import parents_of

        for parent in parents_of(goal.owner):
            send(parent, "savings.child_progress", "teen", goal.owner_id, params)


def close_goal(owner, goal_id):
    """Call inside a transaction. Whatever is in the pot returns to the wallet."""
    goal = goal_of(owner, goal_id, lock=True)
    saved = LedgerAccount.objects.values_list("balance_millimes", flat=True).get(pk=goal.account_id)
    if saved:
        move_savings(owner, goal_id, saved, "out")
    goal.closed_at = timezone.now()
    goal.save(update_fields=["closed_at"])


def close_everything(parent, teen):
    """Before a teenager's account is closed."""
    stop_allowance(parent, teen)
    for goal in list(goals_of(teen)):
        close_goal(teen, goal.pk)
    UpcomingBill.objects.filter(owner=teen, status="due").update(status="cancelled")


# --- budgets ----------------------------------------------------------------------

def set_budget(owner, category, limit):
    if category not in BUDGET_CATEGORIES:
        raise invalid("Catégorie inconnue.", "category")
    if limit == 0:
        Budget.objects.filter(owner=owner, category=category).delete()
        return
    Budget.objects.update_or_create(owner=owner, category=category, defaults={"monthly_limit_millimes": limit})


def budget_status(owner):
    from insights.services import spending

    spent = {c["category"]: c["total_millimes"] for c in spending(owner, "this_month")["by_category"]}
    return [{"category": b.category, "limit_millimes": b.monthly_limit_millimes,
             "spent_millimes": spent.get(b.category, 0),
             "remaining_millimes": b.monthly_limit_millimes - spent.get(b.category, 0),
             "percent": spent.get(b.category, 0) * 100 // b.monthly_limit_millimes}
            for b in Budget.objects.filter(owner=owner).order_by("category")]


# --- upcoming bills ------------------------------------------------------------------

def bill_payload(item):
    return {"id": item.pk, "biller_id": item.biller_id, "biller": item.biller.name, "reference": item.reference,
            "amount_millimes": item.amount_millimes, "due_date": item.due_date, "monthly": item.monthly,
            "status": item.status, "overdue": item.status == "due" and item.due_date < timezone.localdate()}


def upcoming_bills(owner):
    return (UpcomingBill.objects.filter(owner=owner, status="due").select_related("biller")
            .order_by("due_date", "created_at"))


def upcoming_bill_of(owner, bill_id):
    item = upcoming_bills(owner).filter(pk=bill_id).first()
    if item is None:
        raise not_found("Facture introuvable ou déjà réglée.")
    return item


def add_bill(owner, biller_id, reference, amount, due_date, monthly):
    from payments.services import biller_for

    biller = biller_for(biller_id, reference)
    if upcoming_bills(owner).count() >= 20:
        raise conflict("state_conflict", "Trop de factures en attente.")
    today = timezone.localdate()
    if not today - timedelta(days=30) <= due_date <= today + timedelta(days=370):
        raise invalid("Échéance hors limites.", "due_date")
    return UpcomingBill.objects.create(owner=owner, biller=biller, reference=reference, amount_millimes=amount,
                                       due_date=due_date, monthly=monthly)


def cancel_bill(owner, bill_id):
    item = upcoming_bill_of(owner, bill_id)
    item.status = "cancelled"
    item.save(update_fields=["status"])


def mark_bill_paid(owner, bill_id, journal):
    """Called while the payment is being posted, in the same transaction."""
    item = (UpcomingBill.objects.select_for_update(of=("self",)).select_related("biller")
            .filter(pk=bill_id, owner=owner).first())
    if item is None or item.status != "due":
        raise conflict("state_conflict", "Cette facture n'est plus à payer.")
    item.status, item.transaction = "paid", journal
    item.save(update_fields=["status", "transaction"])
    if item.monthly and not UpcomingBill.objects.filter(previous=item).exists():
        UpcomingBill.objects.create(
            owner=owner, biller=item.biller, reference=item.reference, amount_millimes=item.amount_millimes,
            due_date=following_date(item.due_date, "monthly", item.due_date.day), monthly=True, previous=item)


def reopen_bill(journal):
    """The simulated biller refused the payment: the bill is due again and its successor is withdrawn."""
    item = UpcomingBill.objects.filter(transaction=journal, status="paid").first()
    if item is None:
        return
    UpcomingBill.objects.filter(previous=item, status="due").delete()
    item.status, item.transaction, item.reminded_at = "due", None, None
    item.save(update_fields=["status", "transaction", "reminded_at"])


def remind_due_bills(today=None):
    today = today or timezone.localdate()
    rows = UpcomingBill.objects.filter(status="due", reminded_at__isnull=True, owner__is_active=True,
                                       due_date__lte=today + timedelta(days=REMIND_DAYS)).select_related("biller", "owner")
    for item in rows:
        if UpcomingBill.objects.filter(pk=item.pk, reminded_at__isnull=True).update(reminded_at=timezone.now()):
            send(item.owner, "bill.due", "bill", item.pk, {
                "biller": item.biller.name, "amount_millimes": item.amount_millimes,
                "due_date": item.due_date.isoformat(), "overdue": item.due_date < today})
