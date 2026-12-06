"""One step of memory: when the assistant asked a question, the next short message answers it.

Only the user's own words are combined, and the combined text goes through the same checks
as any message: nothing is filled in that the user did not say. Kept three minutes in the
server's memory.
"""
from django.core.cache import cache

from assistant import amounts, intents
from assistant.choice import Choice
from assistant.text import normalise

SECONDS = 180
MAX_WORDS = 7
AMOUNT_QUESTIONS = ("ask_amount", "ask_unit", "ask_one_amount")
OTHER_QUESTIONS = ("ask_recipient", "ask_child", "ask_limit", "search_need", "ask_bill")
CANCEL = {normalise(w) for w in ("non", "annule", "annuler", "laisse tomber", "stop", "cancel", "no", "never mind",
                                 "la", "لا", "الغي", "إلغاء", "بطل", "خلي", "le")}


def _key(user):
    return f"credo.pending.{user.pk}"


def forget(user):
    cache.delete(_key(user))


def remember(user, question, choice, text):
    if question in AMOUNT_QUESTIONS + OTHER_QUESTIONS:
        cache.set(_key(user), {"question": question, "tool": choice.tool, "args": choice.args, "text": text}, SECONDS)
    else:
        forget(user)


def resolve(user, message, members):
    """("cancel", None, None), ("answer", choice, combined text) or None for a fresh message."""
    pending = cache.get(_key(user))
    if not pending:
        return None
    me = (user.pk, user.display_name, user.role)
    if normalise(message).strip(" .!?؟") in CANCEL:
        forget(user)
        return "cancel", None, None
    alone = intents.parse(message, members, me)
    unrelated = not (alone.tool == "cannot_help" and alone.args.get("reason") == "unclear")
    if unrelated or len(message.split()) > MAX_WORDS:
        forget(user)
        return None
    earlier = pending["text"]
    if pending["question"] in AMOUNT_QUESTIONS:
        earlier = amounts.without_amounts(earlier)
    elif pending["question"] == "ask_recipient" and amounts.find(message) == []:
        earlier = earlier.strip()
    combined = f"{earlier} {message}".strip()
    choice = intents.parse(combined, members, me)
    if choice.tool != pending["tool"]:
        args = dict(pending["args"])
        named = intents.mentioned(message, members)
        for key in ("recipient", "child", "subject"):
            if key in args and len(named) == 1:
                args[key] = named[0][1]
        choice = Choice(pending["tool"], args)
    return "answer", choice, combined
