"""Deterministic analytics computed from the ledger. Nothing here is estimated by a model."""
import calendar
from datetime import date, datetime, time, timedelta
from statistics import median

from django.db.models import Q
from django.utils import timezone

from ledger.models import LedgerAccount, Posting
from ledger.services import wallet_of
from notify.services import send
from planning.models import CategoryOverride

OUTFLOWS = ["payment", "transfer", "bill"]
INFLOWS = ["topup", "allowance", "transfer", "money_request", "payment"]
FAMILY_SENT = ["allowance", "money_request"]
PERIODS = ("today", "yesterday", "this_week", "last_week", "last_7_days", "last_30_days",
           "this_month", "last_month")
# A rough, openly heuristic split. Many purchases do not fit either side.
NEEDS = {"bills", "groceries", "education"}
WANTS = {"food"}

UNUSUAL_MINIMUM = 20_000
UNUSUAL_FACTOR = 3
UNUSUAL_HISTORY = 5


def _aware(day):
    return timezone.make_aware(datetime.combine(day, time.min))


def period_bounds(period, today=None):
    today = today or timezone.localdate()
    monday = today - timedelta(days=today.weekday())
    if period == "today":
        first, last = today, today
    elif period == "yesterday":
        first = last = today - timedelta(days=1)
    elif period == "this_week":
        first, last = monday, today
    elif period == "last_week":
        first, last = monday - timedelta(days=7), monday - timedelta(days=1)
    elif period == "last_7_days":
        first, last = today - timedelta(days=6), today
    elif period == "last_30_days":
        first, last = today - timedelta(days=29), today
    elif period == "last_month":
        last = today.replace(day=1) - timedelta(days=1)
        first = last.replace(day=1)
    else:
        first, last = today.replace(day=1), today
    return first, last, _aware(first), _aware(last + timedelta(days=1))


def previous_bounds(first, last):
    """The period of the same length immediately before."""
    length = (last - first).days + 1
    return first - timedelta(days=length), first - timedelta(days=1)


def data_since(subject):
    """The first day for which the wallet has any history. Before that, CreDo knows nothing."""
    first = (Posting.objects.filter(account=wallet_of(subject)).order_by("transaction__occurred_at")
             .values_list("transaction__occurred_at", flat=True).first())
    return None if first is None else timezone.localtime(first).date()


def _rows(subject, start, end):
    return (Posting.objects.filter(account=wallet_of(subject), transaction__occurred_at__gte=start,
                                   transaction__occurred_at__lt=end)
            .select_related("transaction").order_by("transaction__occurred_at", "id"))


def outflow_rows(subject, start, end):
    """Money spent. Refunded operations are left out entirely."""
    return (_rows(subject, start, end).filter(amount_millimes__lt=0, transaction__type__in=OUTFLOWS)
            .exclude(Q(transaction__reversal__isnull=False)))


def _overrides(subject, ids):
    return dict(CategoryOverride.objects.filter(user=subject, transaction_id__in=ids)
                .values_list("transaction_id", "category"))


def categorised(subject, rows):
    """[(posting, category)] with the owner's own corrections applied."""
    rows = list(rows)
    fixed = _overrides(subject, [p.transaction_id for p in rows])
    return [(p, fixed.get(p.transaction_id, p.transaction.category)) for p in rows]


def _ranked(totals):
    return [{"category": k, "total_millimes": v} for k, v in sorted(totals.items(), key=lambda kv: (-kv[1], kv[0]))]


def between(subject, first, last, category=None):
    rows = categorised(subject, outflow_rows(subject, _aware(first), _aware(last + timedelta(days=1))))
    if category:
        rows = [(p, c) for p, c in rows if c == category]
    days = {first + timedelta(days=i): 0 for i in range((last - first).days + 1)}
    categories, ids, total = {}, [], 0
    for posting, name in rows:
        amount = -posting.amount_millimes
        total += amount
        ids.append(posting.transaction_id)
        categories[name] = categories.get(name, 0) + amount
        days[timezone.localtime(posting.transaction.occurred_at).date()] += amount
    return {"total_millimes": total, "count": len(ids), "by_category": _ranked(categories),
            "by_day": [{"date": d, "total_millimes": v} for d, v in days.items()], "transaction_ids": ids}


def spending(subject, period, category=None):
    first, last, _, _ = period_bounds(period)
    since = data_since(subject)
    return {"subject": subject.pk, "period": {"name": period, "from": first, "to": last},
            **between(subject, first, last, category),
            "data_since": since, "complete": since is not None and since <= first, "as_of": timezone.now()}


def _totals(subject, first, last):
    """Income, spending and the other movements of a wallet between two days."""
    income = expense = family_sent = saved = 0
    categories, recipients, count = {}, {}, 0
    rows = categorised(subject, _rows(subject, _aware(first), _aware(last + timedelta(days=1)))
                       .select_related("transaction__reversal"))
    for posting, category in rows:
        journal, amount = posting.transaction, posting.amount_millimes
        if journal.type in ("reversal",) or getattr(journal, "reversal", None) is not None:
            continue  # a refunded operation counts for nothing
        count += 1
        if journal.type in ("savings_in", "savings_out"):
            saved -= amount
        elif amount > 0 and journal.type in INFLOWS:
            income += amount
        elif amount < 0 and journal.type in OUTFLOWS:
            expense -= amount
            categories[category] = categories.get(category, 0) - amount
            recipients[journal.to_label] = recipients.get(journal.to_label, 0) - amount
        elif amount < 0 and journal.type in FAMILY_SENT:
            family_sent -= amount
    top = sorted(recipients.items(), key=lambda kv: (-kv[1], kv[0]))[:5]
    return {"income_millimes": income, "expense_millimes": expense, "family_sent_millimes": family_sent,
            "saved_millimes": saved, "net_millimes": income - expense - family_sent - saved, "count": count,
            "by_category": _ranked(categories),
            "top_recipients": [{"name": n, "total_millimes": v} for n, v in top]}


def month_bounds(year, month, today=None):
    today = today or timezone.localdate()
    first = date(year, month, 1)
    return first, min(today, date(year, month, calendar.monthrange(year, month)[1]))


def _month_before(year, month, steps=1):
    index = year * 12 + month - 1 - steps
    return index // 12, index % 12 + 1


def month_report(subject, year, month, today=None):
    today = today or timezone.localdate()
    first, last = month_bounds(year, month, today)
    since = data_since(subject)
    previous = _month_before(year, month)
    p_first, p_last = month_bounds(*previous, today)
    has_previous = since is not None and since <= p_last
    return {"month": f"{year:04d}-{month:02d}", "from": first, "to": last,
            "partial": last < date(year, month, calendar.monthrange(year, month)[1]),
            "data_since": since, "no_data": since is None or since > last,
            **_totals(subject, first, last),
            "previous": _totals(subject, p_first, p_last) if has_previous else None,
            # The previous month is only comparable when it was recorded from its first day.
            "previous_complete": since is not None and since <= p_first}


def trends(subject, months=6, today=None):
    today = today or timezone.localdate()
    since = data_since(subject)
    if since is None:
        return []
    out = []
    for step in range(months - 1, -1, -1):
        year, month = _month_before(today.year, today.month, step)
        first, last = month_bounds(year, month, today)
        if last < since:
            continue
        totals = _totals(subject, first, last)
        out.append({"month": f"{year:04d}-{month:02d}", "income_millimes": totals["income_millimes"],
                    "expense_millimes": totals["expense_millimes"],
                    "partial": since > first or last == today})
    return out


# --- unusual spending ------------------------------------------------------------

def _unusual_for(posting, earlier):
    """earlier: outflow postings of the 90 days before this one."""
    amount = -posting.amount_millimes
    journal = posting.transaction
    for other in earlier[-5:]:
        if (other.transaction.to_label == journal.to_label and -other.amount_millimes == amount
                and journal.occurred_at - other.transaction.occurred_at <= timedelta(minutes=10)):
            return {"kind": "possible_duplicate", "typical_millimes": None}
    if len(earlier) < UNUSUAL_HISTORY:
        return None  # too little history to call anything unusual
    typical = int(median(-p.amount_millimes for p in earlier))
    if amount >= max(UNUSUAL_MINIMUM, UNUSUAL_FACTOR * typical):
        return {"kind": "much_larger_than_usual", "typical_millimes": typical}
    new = all(p.transaction.to_label != journal.to_label for p in earlier)
    if new and amount >= max(50_000, 2 * typical):
        return {"kind": "large_new_recipient", "typical_millimes": typical}
    return None


def unusual(subject, days=30, today=None):
    today = today or timezone.localdate()
    start = today - timedelta(days=days - 1)
    rows = list(outflow_rows(subject, _aware(start - timedelta(days=90)), _aware(today + timedelta(days=1))))
    found = []
    for index, posting in enumerate(rows):
        at = posting.transaction.occurred_at
        if timezone.localtime(at).date() < start:
            continue
        earlier = [p for p in rows[:index] if at - p.transaction.occurred_at <= timedelta(days=90)]
        verdict = _unusual_for(posting, earlier)
        if verdict:
            found.append({**verdict, "transaction_id": posting.transaction_id,
                          "title": posting.transaction.to_label, "amount_millimes": -posting.amount_millimes,
                          "occurred_at": at})
    return found[::-1]


def alert_if_unusual(payer, journal):
    for item in unusual(payer, days=1):
        if item["transaction_id"] != journal.pk:
            continue
        params = {"amount_millimes": item["amount_millimes"], "label": item["title"], "why": item["kind"],
                  "owner": payer.display_name}
        send(payer, "spending.unusual", "transaction", journal.pk, params)
        if payer.role == "teen":
            from family.services import parents_of

            for parent in parents_of(payer):
                send(parent, "spending.unusual_child", "transaction", journal.pk, params)


# --- patterns and awareness ----------------------------------------------------------

def recurring(subject, today=None):
    """Same recipient, similar amount, in at least two different months."""
    today = today or timezone.localdate()
    rows = outflow_rows(subject, _aware(today - timedelta(days=120)), _aware(today + timedelta(days=1)))
    groups = {}
    for posting in rows:
        groups.setdefault(posting.transaction.to_label, []).append(posting)
    out = []
    for name, items in groups.items():
        typical = int(median(-p.amount_millimes for p in items))
        close = [p for p in items if abs(-p.amount_millimes - typical) * 100 <= typical * 15]
        months = sorted({timezone.localtime(p.transaction.occurred_at).strftime("%Y-%m") for p in close})
        if len(months) >= 2 and len(close) <= len(months) * 2:  # a daily coffee is a habit, not a subscription
            out.append({"title": name, "typical_millimes": typical, "months": len(months),
                        "last_date": timezone.localtime(close[-1].transaction.occurred_at).date()})
    return sorted(out, key=lambda r: -r["typical_millimes"])


def needs_wants(subject, period="last_30_days"):
    data = spending(subject, period)
    split = {"needs": 0, "wants": 0, "unclassified": 0}
    for row in data["by_category"]:
        key = "needs" if row["category"] in NEEDS else "wants" if row["category"] in WANTS else "unclassified"
        split[key] += row["total_millimes"]
    return {**{f"{k}_millimes": v for k, v in split.items()}, "total_millimes": data["total_millimes"],
            "count": data["count"]}


def changes(subject, period):
    """What differs from the period of the same length just before."""
    first, last, _, _ = period_bounds(period)
    p_first, p_last = previous_bounds(first, last)
    since = data_since(subject)
    current, before = between(subject, first, last), between(subject, p_first, p_last)
    rows = list(outflow_rows(subject, _aware(first), _aware(last + timedelta(days=1))))
    biggest = min(rows, key=lambda p: p.amount_millimes, default=None)
    return {"from": first, "to": last, "total_millimes": current["total_millimes"], "count": current["count"],
            "by_category": current["by_category"],
            "previous_total_millimes": before["total_millimes"] if since and since <= p_first else None,
            "biggest": None if biggest is None else {
                "title": biggest.transaction.to_label, "amount_millimes": -biggest.amount_millimes,
                "transaction_id": biggest.transaction_id},
            "transaction_ids": current["transaction_ids"], "data_since": since}


def tips(subject, today=None):
    """Short guidance tied to this wallet's own activity. Each tip carries the figures it rests on."""
    from family.models import ChildRules
    from planning.models import AllowanceSchedule
    from planning.services import budget_status, goal_payload, goals_of

    today = today or timezone.localdate()
    if data_since(subject) is None:
        return [{"kind": "no_history", "facts": {}}]
    out = []
    balance = LedgerAccount.objects.values_list("balance_millimes", flat=True).get(pk=wallet_of(subject).pk)
    for budget in budget_status(subject):
        if budget["percent"] >= 80:
            out.append({"kind": "budget_over" if budget["remaining_millimes"] < 0 else "budget_near", "facts": budget})
    for goal in goals_of(subject):
        state = goal_payload(goal, today)
        if state["weekly_needed_millimes"]:
            out.append({"kind": "goal_pace", "facts": state})
    schedule = AllowanceSchedule.objects.filter(teen=subject, active=True).first()
    if schedule and schedule.next_date > today and balance:
        days = (schedule.next_date - today).days
        out.append({"kind": "allowance_pace", "facts": {
            "balance_millimes": balance, "days": days, "per_day_millimes": balance // days,
            "next_date": schedule.next_date}})
    if subject.role == "teen":
        rules = ChildRules.objects.filter(teen=subject).first()
        if rules:
            out.append({"kind": "limits", "facts": {"per_payment_millimes": rules.per_payment_max_millimes,
                                                    "daily_millimes": rules.daily_max_millimes}})
    month, previous = month_report(subject, today.year, today.month, today), None
    if month["previous"] and month["previous_complete"]:
        p_year, p_month = _month_before(today.year, today.month)
        cut = min(today.day, calendar.monthrange(p_year, p_month)[1])
        previous = between(subject, date(p_year, p_month, 1), date(p_year, p_month, cut))["total_millimes"]
    if previous and month["expense_millimes"] * 100 > previous * 120:
        out.append({"kind": "spending_up", "facts": {"now_millimes": month["expense_millimes"],
                                                     "before_millimes": previous, "day": today.day}})
    repeats = recurring(subject, today)
    if repeats:
        out.append({"kind": "recurring", "facts": {"items": repeats[:3],
                                                   "total_millimes": sum(r["typical_millimes"] for r in repeats)}})
    split = needs_wants(subject)
    if split["count"] >= 3 and split["needs_millimes"] + split["wants_millimes"]:
        out.append({"kind": "needs_wants", "facts": split})
    if not goals_of(subject).exists() and balance >= 20_000:
        out.append({"kind": "start_goal", "facts": {"balance_millimes": balance}})
    return out
