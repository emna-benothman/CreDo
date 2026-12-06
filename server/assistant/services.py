"""One message in, one answer out. Also confirmation notices, history, feedback and retention."""
import re
from datetime import timedelta

from django.core.cache import cache
from django.utils import timezone

from accounts.models import Consent, User
from accounts.services import has_consent
from assistant import followup, intents, llm, proposals, tools
from assistant.choice import Choice
from assistant.models import AssistantAction, AssistantMessage, Feedback
from assistant.templates import LANGUAGES
from audit.services import record
from common.errors import ApiError, not_found
from family import services as family
from ledger.models import Posting

HISTORY_DAYS = 30
FEEDBACK_DAYS = 90
SOURCES_SHOWN = 8
# Decided by fixed rules before any model is asked.
GUARDED = ("advice", "unfreeze", "out_of_scope")


def members_of(user):
    item = family.family_of(user)
    if item is None:
        return [(user.pk, user.display_name, user.role)]
    rows = item.members.select_related("user").filter(user__is_active=True).order_by("created_at")
    return [(m.user.pk, m.user.display_name, m.user.role) for m in rows]


def engine_status(user):
    name = llm.provider()[0]
    consent_needed = name == "groq" and not has_consent(user, Consent.CLOUD)
    return {"provider": name, "available": name is not None and not consent_needed and not cache.get("credo.llm.down"),
            "consent_needed": consent_needed, "fallback": "rules"}


def understand(user, message, members):
    """(choice, degraded). Fixed guards run first and the model cannot override them."""
    guard = intents.parse(message, members, (user.pk, user.display_name, user.role))
    if guard.tool == "cannot_help" and guard.args.get("reason") in GUARDED:
        return guard, False
    status = engine_status(user)
    if status["provider"] is None or status["consent_needed"]:
        return guard, False
    try:
        return llm.choose(message, user.role), False
    except llm.Unavailable:
        return guard, True


def sources_payload(user, ids):
    """Receipts behind an answer, re-read under the viewer's own permissions."""
    owners = [user.pk, *(t.pk for t in family.teens_of(user))]
    wanted = ids[:SOURCES_SHOWN]
    rows = Posting.objects.filter(transaction_id__in=wanted, account__owner_id__in=owners,
                                  account__kind="wallet").select_related("transaction", "account")
    found = {}
    for posting in rows:
        if posting.transaction_id not in found or posting.account.owner_id != user.pk:
            found[posting.transaction_id] = posting
    out = []
    for transaction_id in wanted:
        if posting := found.get(transaction_id):
            incoming = posting.amount_millimes > 0
            journal = posting.transaction
            out.append({"id": journal.pk, "title": journal.from_label if incoming else journal.to_label,
                        "amount_millimes": abs(posting.amount_millimes),
                        "direction": "in" if incoming else "out", "occurred_at": journal.occurred_at})
    return out


def dispatch(ctx, choice):
    roles = llm.MODEL_TOOLS[choice.tool][1]
    try:
        if ctx.user.role not in roles:
            raise tools.Ask("parent_only" if ctx.user.role == User.TEEN else "unclear")
        reply = tools.HANDLERS[choice.tool](ctx, choice.args)
    except tools.Ask as question:
        followup.remember(ctx.user, question.key, choice, ctx.message)
        suggestions = question.suggestions
        reply = tools.Reply(tools.Say(ctx.language), suggestions=suggestions)
        reply.say.add(question.key, **question.values)
        return reply
    followup.forget(ctx.user)
    return reply


def respond(user, message, language, source="text", transcription_id=None):
    from planning.scheduler import run_due
    from voice.services import assess

    run_due()
    language = language if language in LANGUAGES else "fr"
    message = message.strip()
    heard = assess(user, transcription_id, message) if source == "voice" else None
    unchecked = bool(heard and heard["unchanged"] and heard["band"] != "high")
    members = members_of(user)
    ctx = tools.Context(user, message, language, source, members=members, unchecked_voice=unchecked)
    if heard and heard["unchanged"] and heard["band"] == "reject":
        # Never act on a transcription the recogniser itself does not trust.
        choice, degraded = Choice("cannot_help", {"reason": "unclear"}), False
        reply = tools.Reply(tools.Say(language).add("not_heard"))
    elif (step := followup.resolve(user, message, members)) is not None:
        degraded = False
        if step[0] == "cancel":
            choice, reply = Choice("help", {"kind": "cancel"}), tools.Reply(tools.Say(language).add("cancelled"))
        else:
            # The answer to our own question, read together with the request it completes.
            choice, ctx.message = step[1], step[2]
            reply = dispatch(ctx, choice)
    else:
        choice, degraded = understand(user, message, members)
        reply = dispatch(ctx, choice)
    shown, spoken = reply.say.result()
    AssistantMessage.objects.create(user=user, role="user", text=message[:500], language=language)
    answer = AssistantMessage.objects.create(
        user=user, role="assistant", text=shown[:2000], speech=spoken[:2000], language=language,
        tool=choice.tool, engine=choice.engine)
    return {
        "message_id": answer.pk, "tool": choice.tool, "engine": choice.engine, "degraded": degraded,
        "language": language, "text": shown, "sources": sources_payload(user, reply.sources),
        "proposal": None if reply.action is None else proposals.payload(reply.action, reply.shown),
        "suggestions": reply.suggestions[:4], "as_of": timezone.now(),
    }


def announce(user, key, values, language):
    """The spoken result after a confirmation."""
    shown, spoken = tools.Say(language).add(key, **values).result()
    message = AssistantMessage.objects.create(user=user, role="assistant", text=shown, speech=spoken,
                                              language=language, tool="execute_transfer", engine="rules")
    return {"message_id": message.pk, "text": shown}


def history(user, limit=30):
    rows = AssistantMessage.objects.filter(user=user).order_by("-created_at")[:limit]
    return [{"id": m.pk, "role": m.role, "text": m.text, "language": m.language, "tool": m.tool,
             "engine": m.engine, "at": m.created_at} for m in rows][::-1]


def clear_history(user):
    followup.forget(user)
    AssistantMessage.objects.filter(user=user).delete()
    AssistantAction.objects.filter(user=user, status=AssistantAction.PENDING).update(status="cancelled")


def cancel(user, action_id):
    AssistantAction.objects.filter(pk=action_id, user=user, status=AssistantAction.PENDING).update(status="cancelled")


# --- feedback ----------------------------------------------------------------------

def scrub(value, members):
    """Remove names, e-mails, phone numbers and references. Short amounts stay: they are what
    is most often misheard."""
    out = value or ""
    for _, name, _role in members:
        for part in name.split():
            if len(part) > 1:
                out = re.sub(re.escape(part), "<nom>", out, flags=re.IGNORECASE)
    out = re.sub(r"[^@\s]+@[^@\s]+\.\w+", "<email>", out)
    out = re.sub(r"(?<!\d)(?:\+?\d[ .-]?){6,}\d", "<numero>", out)
    return out[:500]


def add_feedback(user, kind, helpful, language, message_id=None, expected="", said=""):
    if not has_consent(user, Consent.FEEDBACK):
        raise ApiError("consent_required", "Acceptez d'abord l'envoi de retours dans les consentements.", 403)
    members, tool, engine = members_of(user), "", ""
    if message_id:
        answer = AssistantMessage.objects.filter(pk=message_id, user=user, role="assistant").first()
        if answer is None:
            raise not_found()
        tool, engine = answer.tool, answer.engine
        asked = (AssistantMessage.objects.filter(user=user, role="user", created_at__lte=answer.created_at)
                 .order_by("-created_at").first())
        said = said or (asked.text if asked else "")
    item = Feedback.objects.create(user=user, kind=kind, helpful=helpful, language=language, tool=tool, engine=engine,
                                   said=scrub(said, members), expected=scrub(expected, members))
    record(user, "feedback.added", "privacy", item, meta={"kind": kind})
    return item


def purge_expired():
    from voice.services import purge

    now = timezone.now()
    AssistantMessage.objects.filter(created_at__lt=now - timedelta(days=HISTORY_DAYS)).delete()
    AssistantAction.objects.filter(created_at__lt=now - timedelta(days=HISTORY_DAYS)).delete()
    Feedback.objects.filter(created_at__lt=now - timedelta(days=FEEDBACK_DAYS)).delete()
    purge()


__all__ = ["add_feedback", "announce", "cancel", "clear_history", "engine_status", "history", "intents",
           "members_of", "purge_expired", "respond", "scrub"]
