"""The assistant's controlled tools. Each calls the same permission-checked services as the
app's screens; figures come from those services, sentences from templates."""
import re
from dataclasses import dataclass, field

from django.utils import timezone

from accounts.models import User
from assistant import amounts, intents, proposals
from assistant.templates import CATEGORIES, EXAMPLES, FREQUENCIES, Day, Money, label, money, text, tip_text
from assistant.templates import PERIODS as PERIOD_NAMES
from assistant.text import normalise
from common.errors import ApiError
from family import services as family
from insights import services as insights
from ledger.models import Posting
from ledger.services import wallet_of
from payments import services as payments
from planning import services as planning

LIST_SIZE = 5


class Say:
    """Builds the same answer twice: for the screen and for the voice."""

    def __init__(self, language):
        self.language, self.screen, self.voice = language, [], []

    def add(self, key, newline=False, **values):
        def build(spoken):
            resolved = {k: v(spoken) if callable(v) else v for k, v in values.items()}
            return text(key, self.language, spoken, **resolved)

        return self.raw(build(False), build(True), newline)

    def raw(self, shown, spoken=None, newline=False):
        self.screen.append(("\n" if newline else " ", shown))
        self.voice.append(spoken if spoken is not None else shown)
        return self

    def result(self):
        shown = "".join(sep + part for sep, part in self.screen).strip()
        spoken = " ".join(p if p.endswith((".", "?", "!", "؟")) else p + "." for p in self.voice)
        return shown, spoken.replace("·", ",")


@dataclass
class Context:
    user: User
    message: str
    language: str
    source: str = "text"
    unchecked_voice: bool = False
    members: list = field(default_factory=list)

    def others(self, role=None):
        return [m for m in self.members if m[0] != self.user.pk and (role is None or m[2] == role)]


@dataclass
class Reply:
    say: Say
    sources: list = field(default_factory=list)
    action: object = None
    shown: dict = None
    suggestions: list = field(default_factory=list)


class Ask(Exception):
    """Stop and put a question or a refusal to the user."""

    def __init__(self, key, suggestions=(), **values):
        super().__init__(key)
        self.key, self.values, self.suggestions = key, values, list(suggestions)


def _name_list(members):
    return ", ".join(m[1] for m in members)


def _ask_among(key, members):
    return Ask(key, [m[1] for m in members], names=_name_list(members))


# --- who is meant -----------------------------------------------------------------

def named_member(ctx, value):
    """The member a tool argument refers to, or None for the user. The name must really be in
    the message: a model cannot choose a person the user did not mention."""
    said = [m for m in intents.mentioned(ctx.message, ctx.members) if m[0] != ctx.user.pk]
    if value in (None, "", "me", "moi"):
        # Deterministic safety net: exactly one other member was named, so it is about them.
        return said[0] if len(said) == 1 else None
    if value == "@child":
        teens = ctx.others(User.TEEN)
        if len(said) == 1:
            return said[0]
        if len(teens) != 1:
            raise _ask_among("ask_child", teens) if teens else Ask("no_children")
        return teens[0]
    if value == "@parent":
        parents = ctx.others(User.PARENT)
        if len(parents) != 1:
            raise Ask("unclear")
        return parents[0]
    in_message = intents.mentioned(ctx.message, ctx.members)
    matches = [m for m in intents.mentioned(value, ctx.members) if m in in_message]
    if len(matches) == 1:
        return None if matches[0][0] == ctx.user.pk else matches[0]
    raise _ask_among("ask_recipient", ctx.others())


def subject_of(ctx, args):
    """Whose wallet a read is about. Same permissions as the screens: own, or a parent's teen."""
    member = named_member(ctx, args.get("subject"))
    if member is None:
        return ctx.user
    if ctx.user.role != User.PARENT or member[2] != User.TEEN:
        raise Ask("forbidden")
    return family.teen_of_parent(ctx.user, member[0])


def child_of(ctx, args):
    if ctx.user.role != User.PARENT:
        raise Ask("parent_only")
    member = named_member(ctx, args.get("child")) or named_member(ctx, "@child")
    if member[2] != User.TEEN:
        raise _ask_among("ask_child", ctx.others(User.TEEN))
    return family.teen_of_parent(ctx.user, member[0])


def who(ctx, subject, inside=False):
    if subject.pk != ctx.user.pk:
        return subject.display_name
    return text("you_inside" if inside else "you", ctx.language)


def amount_in(ctx, phrase=None):
    """The amount the user stated. It is always read by code from the user's own words."""
    result = amounts.parse(ctx.message if phrase is None else phrase)
    if result.status == amounts.OK:
        return result.millimes

    def options(joiner):
        return lambda spoken: joiner.join(money(c, ctx.language, spoken) for c in result.candidates)

    if result.status == amounts.AMBIGUOUS:
        raise Ask("ask_unit", [money(c, ctx.language) for c in result.candidates],
                  options=options(text("or", ctx.language)))
    if result.status == amounts.SEVERAL:
        raise Ask("ask_one_amount", options=options(", "))
    raise Ask("ask_amount")


# --- reading ------------------------------------------------------------------------

def _since_note(say, data_since, first):
    if data_since and data_since > first:
        say.add("since", since=Day(data_since.isoformat()))


def _require_history(ctx, subject):
    if insights.data_since(subject) is None:
        raise Ask("no_history", who=who(ctx, subject, inside=True))


def _wallet_rows(subject):
    return (Posting.objects.filter(account=wallet_of(subject)).select_related("transaction")
            .order_by("-transaction__occurred_at", "-id"))


def _lines(say, postings):
    for posting in postings:
        incoming = posting.amount_millimes > 0
        journal = posting.transaction
        say.add("line_in" if incoming else "line_out", newline=True,
                date=Day(timezone.localtime(journal.occurred_at).date().isoformat()),
                title=journal.from_label if incoming else journal.to_label, amount=Money(abs(posting.amount_millimes)))


def get_wallet_balance(ctx, args):
    subject = subject_of(ctx, args)
    balance = wallet_of(subject).balance_millimes
    say = Say(ctx.language)
    if subject.pk == ctx.user.pk:
        say.add("balance_own", amount=Money(balance))
    else:
        say.add("balance_other", name=subject.display_name, amount=Money(balance))
    saved = sum(planning.goal_payload(g)["saved_millimes"] for g in planning.goals_of(subject))
    if saved:
        say.add("saved_aside", amount=Money(saved))
    if subject.pk == ctx.user.pk and not balance and insights.data_since(subject) is None:
        say.add("new_teen" if subject.role == User.TEEN else "new_parent")
    return Reply(say, sources=[p.transaction_id for p in _wallet_rows(subject)[:3]])


def calculate_spending(ctx, args):
    subject = subject_of(ctx, args)
    _require_history(ctx, subject)
    period = args.get("period") or "this_month"
    category = args.get("category")
    data = insights.spending(subject, period, category)
    say = Say(ctx.language)
    phrase = text("in_category", ctx.language, name=label(CATEGORIES, category, ctx.language)) if category else ""
    common = {"who": who(ctx, subject), "period": PERIOD_NAMES[period][ctx.language], "category": phrase}
    if data["count"]:
        say.add("spent", total=Money(data["total_millimes"]), count=data["count"], **common)
        if not category and data["by_category"]:
            top = data["by_category"][0]
            say.add("top_category", name=label(CATEGORIES, top["category"], ctx.language),
                    amount=Money(top["total_millimes"]))
    else:
        say.add("spent_none", **common)
    _since_note(say, data["data_since"], data["period"]["from"])
    return Reply(say, sources=data["transaction_ids"][::-1])


def get_transactions(ctx, args):
    subject = subject_of(ctx, args)
    rows = _wallet_rows(subject)
    if args.get("period"):
        _, _, start, end = insights.period_bounds(args["period"])
        rows = rows.filter(transaction__occurred_at__gte=start, transaction__occurred_at__lt=end)
    page = list(rows[:LIST_SIZE])
    if not page:
        raise Ask("list_none", who=who(ctx, subject, inside=True))
    own = subject.pk == ctx.user.pk
    say = Say(ctx.language).add("list_intro_own" if own else "list_intro", count=len(page), who=who(ctx, subject))
    _lines(say, page)
    return Reply(say, sources=[p.transaction_id for p in page])


def search_transactions(ctx, args):
    subject = subject_of(ctx, args)
    query = normalise(args.get("query") or "")
    if len(query) < 2 or query not in normalise(ctx.message):
        raise Ask("search_need")
    found = []
    for posting in _wallet_rows(subject)[:500]:
        journal = posting.transaction
        other = journal.from_label if posting.amount_millimes > 0 else journal.to_label
        if query in normalise(f"{other} {journal.memo} {journal.public_ref}"):
            found.append(posting)
    if not found:
        raise Ask("list_none", who=who(ctx, subject, inside=True))
    say = Say(ctx.language).add("search_intro", count=len(found), query=query)
    _lines(say, found[:LIST_SIZE])
    return Reply(say, sources=[p.transaction_id for p in found[:20]])


WHY = re.compile("pourquoi|why|3lech|3la ?ch|" + normalise("علاش") + "|" + normalise("لماذا"))


def explain_spending(ctx, args):
    subject = subject_of(ctx, args)
    _require_history(ctx, subject)
    period = args.get("period") or "this_month"
    data = insights.changes(subject, period)
    say = Say(ctx.language)
    common = {"who": who(ctx, subject), "period": PERIOD_NAMES[period][ctx.language], "category": ""}
    if not data["count"]:
        say.add("spent_none", **common)
    else:
        say.add("spent", total=Money(data["total_millimes"]), count=data["count"], **common)
        for row in data["by_category"][:2]:
            say.add("top_category", name=label(CATEGORIES, row["category"], ctx.language),
                    amount=Money(row["total_millimes"]))
        say.add("biggest", title=data["biggest"]["title"], amount=Money(data["biggest"]["amount_millimes"]))
    before = data["previous_total_millimes"]
    if before is None:
        say.add("compare_unknown")
    elif data["total_millimes"] == before:
        say.add("compare_same")
    else:
        difference = data["total_millimes"] - before
        say.add("compare_more" if difference > 0 else "compare_less", diff=Money(abs(difference)),
                before=Money(before))
    if WHY.search(normalise(ctx.message)):
        say.add("why_unknown")
    _since_note(say, data["data_since"], data["from"])
    return Reply(say, sources=data["transaction_ids"][::-1])


def get_bills(ctx, args):
    rows = list(planning.upcoming_bills(ctx.user))
    if not rows:
        raise Ask("bills_none")
    say = Say(ctx.language).add("bills_intro", count=len(rows), total=Money(sum(b.amount_millimes for b in rows)))
    for item in rows[:LIST_SIZE]:
        late = text("late", ctx.language) if item.due_date < timezone.localdate() else ""
        say.add("bills_line", newline=True, biller=item.biller.name, amount=Money(item.amount_millimes),
                date=Day(item.due_date.isoformat()), late=late)
    return Reply(say)


def get_savings_progress(ctx, args):
    subject = subject_of(ctx, args)
    goals = [planning.goal_payload(g) for g in planning.goals_of(subject)]
    if not goals:
        raise Ask("goals_none", who=who(ctx, subject, inside=True))
    say = Say(ctx.language)
    for goal in goals[:LIST_SIZE]:
        say.add("goal_line", newline=True, name=goal["name"], saved=Money(goal["saved_millimes"]),
                target=Money(goal["target_millimes"]), percent=goal["percent"])
        if goal["weekly_needed_millimes"]:
            say.add("goal_weekly", amount=Money(goal["weekly_needed_millimes"]))
    return Reply(say)


def get_family_balances(ctx, args):
    if ctx.user.role != User.PARENT:
        raise Ask("parent_only")
    teens = list(family.teens_of(ctx.user))
    if not teens:
        raise Ask("no_children")
    say = Say(ctx.language)
    for teen in teens:
        frozen = family.rules_payload(teen)["spending_frozen"]
        say.add("family_line", newline=True, name=teen.display_name, amount=Money(wallet_of(teen).balance_millimes),
                frozen=text("frozen_mark", ctx.language) if frozen else "")
    return Reply(say)


def get_spending_rules(ctx, args):
    subject = subject_of(ctx, args)
    if subject.role != User.TEEN:
        teens = ctx.others(User.TEEN)
        if len(teens) != 1:
            raise Ask("rules_parent_self", [m[1] for m in teens])
        subject = family.teen_of_parent(ctx.user, teens[0][0])
    rules = family.rules_payload(subject)
    say = Say(ctx.language)
    if rules["spending_frozen"]:
        say.add("rules_frozen")
    say.add("rules", who=who(ctx, subject), per=Money(rules["per_payment_max_millimes"]),
            daily=Money(rules["daily_max_millimes"]), left=Money(rules["remaining_today_millimes"]))
    say.add("rules_above")
    if rules["blocked_categories"]:
        say.add("rules_blocked", names=", ".join(label(CATEGORIES, c, ctx.language)
                                                 for c in rules["blocked_categories"]))
    schedule = planning.schedule_payload(planning.allowance_of(subject))
    if schedule:
        say.add("rules_allowance", amount=Money(schedule["amount_millimes"]),
                frequency=label(FREQUENCIES, schedule["frequency"], ctx.language),
                date=Day(schedule["next_date"].isoformat()))
    else:
        say.add("rules_no_allowance")
    return Reply(say)


def get_pending_approvals(ctx, args):
    rows = list(family.approvals_visible_to(ctx.user).filter(status="pending")[:LIST_SIZE])
    if not rows:
        raise Ask("pending_none")
    say = Say(ctx.language).add("pending_intro", count=len(rows))
    for item in rows:
        say.add("pending_line", newline=True, teen=item.teen.display_name, amount=Money(item.amount_millimes),
                label=item.label)
    return Reply(say)


def get_financial_tips(ctx, args):
    subject = subject_of(ctx, args)
    say = Say(ctx.language)
    for tip in insights.tips(subject)[:3]:
        built = tip_text(tip, ctx.language, own=subject.pk == ctx.user.pk, name=subject.display_name)
        say.raw(built["text"], built["speech"], newline=True)
    if not say.screen:
        raise Ask("no_history", who=who(ctx, subject, inside=True))
    return Reply(say)


# --- preparing ------------------------------------------------------------------------

def _propose(ctx, kind, data):
    try:
        action, shown = proposals.create(ctx.user, kind, data, ctx.language, ctx.source,
                                         unchecked_voice=ctx.unchecked_voice)
    except proposals.Refused as refusal:
        values = dict(refusal.values)
        if "reason" in values:
            values["reason"] = text(values["reason"], ctx.language)
        raise Ask(refusal.key, **values)
    say = Say(ctx.language).add(shown["key"], **shown["values"])
    if "needs_approval" in shown["warnings"]:
        say.add("over_rules")
    return Reply(say, action=action, shown=shown)


def prepare_transfer(ctx, args):
    phone = args.get("phone")
    if phone:
        digits = re.sub(r"\D", "", phone)[-8:]
        if len(digits) != 8 or digits not in re.sub(r"\D", "", normalise(ctx.message)):
            raise _ask_among("ask_recipient", ctx.others())
        try:
            recipient_id = payments.lookup_recipient(ctx.user, digits).pk
        except ApiError:
            raise _ask_among("ask_recipient", ctx.others())
    else:
        member = named_member(ctx, args.get("recipient"))
        if member is None:
            raise _ask_among("ask_recipient", ctx.others())
        recipient_id = member[0]
    return _propose(ctx, "transfer", {"to_user_id": str(recipient_id), "amount": amount_in(ctx)})


def allocate_child_allowance(ctx, args):
    teen = child_of(ctx, args)
    amount = amount_in(ctx)
    # Whether it repeats is decided from the words, not from the model's opinion.
    frequency = intents.find_frequency(normalise(ctx.message))
    if frequency:
        return _propose(ctx, "allowance_schedule", {"teen_id": str(teen.pk), "amount": amount,
                                                    "frequency": frequency})
    return _propose(ctx, "transfer", {"to_user_id": str(teen.pk), "amount": amount})


def pay_bill(ctx, args):
    rows = list(planning.upcoming_bills(ctx.user))
    if not rows:
        raise Ask("bills_none")
    code = intents.find_biller(normalise(ctx.message))
    matching = [b for b in rows if code is None or b.biller.code == code]
    if not matching:
        raise Ask("no_such_bill")
    if len({b.biller_id for b in matching}) > 1:
        names = [b.biller.name for b in matching]
        raise Ask("ask_bill", names, names=", ".join(names))
    return _propose(ctx, "bill", {"bill_id": str(matching[0].pk)})


def generate_payment_request(ctx, args):
    return _propose(ctx, "payment_request", {"amount": amount_in(ctx)})


def request_money(ctx, args):
    amount = amount_in(ctx)
    if amount > proposals.MONEY_REQUEST_MAX:
        raise Ask("ask_amount")
    return _propose(ctx, "money_request", {"amount": amount})


def update_spending_limits(ctx, args):
    teen = child_of(ctx, args)
    message = normalise(ctx.message)
    phrases = {k: normalise(args.get(k) or "") for k in ("per_payment_phrase", "daily_phrase")}
    given = {k: v for k, v in phrases.items() if v and v in message}
    if not given or (len(given) == 2 and len(set(given.values())) == 1):
        raise Ask("ask_limit")
    values = {k: amount_in(ctx, v) for k, v in given.items()}
    if len(amounts.find(ctx.message)) < len(values):
        raise Ask("ask_limit")
    rules = family.rules_payload(teen)
    return _propose(ctx, "limits", {
        "teen_id": str(teen.pk), "version": rules["version"],
        "per": values.get("per_payment_phrase", rules["per_payment_max_millimes"]),
        "daily": values.get("daily_phrase", rules["daily_max_millimes"])})


def freeze_child_wallet(ctx, args):
    teen = child_of(ctx, args)
    return _propose(ctx, "freeze", {"teen_id": str(teen.pk)})


def examples(ctx):
    teens = ctx.others(User.TEEN)
    role = "teen" if ctx.user.role == User.TEEN else "parent"
    return [e.format(teen=teens[0][1] if teens else "") for e in EXAMPLES[role][ctx.language]
            if teens or "{teen}" not in e]


def help_(ctx, args):
    kind = args.get("kind") or "greeting"
    say = Say(ctx.language)
    if kind == "thanks":
        return Reply(say.add("welcome_back"))
    if kind == "greeting":
        say.add("hello", name=ctx.user.display_name)
    else:
        say.add("help")
    return Reply(say, suggestions=examples(ctx))


def cannot_help(ctx, args):
    reason = args.get("reason") or "unclear"
    if reason in ("advice", "out_of_scope", "unfreeze"):
        return Reply(Say(ctx.language).add(reason))
    return Reply(Say(ctx.language).add("unclear"), suggestions=examples(ctx))


READ = [get_wallet_balance, get_transactions, search_transactions, calculate_spending, explain_spending,
        get_bills, get_savings_progress, get_family_balances, get_spending_rules, get_pending_approvals,
        get_financial_tips]
PREPARE = [prepare_transfer, allocate_child_allowance, pay_bill, generate_payment_request, request_money,
           update_spending_limits, freeze_child_wallet]
HANDLERS = {f.__name__: f for f in READ + PREPARE}
HANDLERS.update({"help": help_, "cannot_help": cannot_help})
