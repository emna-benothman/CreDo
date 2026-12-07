"""Starting, claiming and voicing the login greeting (see notify.greeting for what it says)."""
import json
import logging
import urllib.error
import urllib.request
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from accounts.models import Session, User
from notify import greeting
from notify.models import Notification, SessionGreeting
from notify.services import send

log = logging.getLogger(__name__)
# A greeting is a welcome: a session that sits unopened for longer than this does not get it afterwards.
FRESH = timedelta(minutes=10)
KIND = "bill.demo_reminder"


def _real_amount(user, provider):
    """The amount of the nearest unpaid bill this user entered for this provider, if any.

    The greeting must never contradict what the Bills screen says: a parent who has a STEG bill of 64.500 TND
    due is teased about 64.500 TND, not about a made-up figure. Only without such a bill is the amount drawn.
    """
    from planning.services import upcoming_bills

    bill = upcoming_bills(user).filter(biller__code=provider).first()
    return bill.amount_millimes if bill else None


def start(session):
    """Draw the reminder of a freshly opened session and persist it. Never raises: a login must not fail for a joke.

    Parents only, and only for a session that opens the full app. The role is the one stored in the
    backend, never one sent by the phone. The voice row and the notification are written independently,
    so that a failure of one leaves the other.
    """
    user = session.user
    if user.role != User.PARENT or session.trust != Session.FULL:
        return None
    try:
        last = SessionGreeting.objects.filter(user=user).order_by("-created_at").first()
        provider, amount, variant = greeting.pick(last and last.variant, last and last.provider)
        real = _real_amount(user, provider)
        source = "bill" if real else "demo"
        amount = real or amount
        texts = greeting.compose(provider, amount, variant)
    except Exception:  # noqa: BLE001 - nothing here may stop a sign-in
        log.exception("greeting: could not draw")
        return None
    row = None
    try:
        with transaction.atomic():
            row = SessionGreeting.objects.create(session=session, user=user, provider=provider, amount_millimes=amount,
                                                 variant=variant, **texts)
    except Exception:  # noqa: BLE001
        log.exception("greeting: could not store the voice greeting")
    try:
        with transaction.atomic():
            send(user, KIND, "session", session.pk, {
                "provider": provider, "amount_millimes": amount, "amount": greeting.amount_text(amount),
                "title": texts["title"], "body": texts["body"], "icon": greeting.ICONS[provider],
                "session_id": str(session.pk), "simulated": True, "amount_source": source})
    except Exception:  # noqa: BLE001
        log.exception("greeting: could not store the notification")
    return row


def _current(session, user):
    row = SessionGreeting.objects.filter(session=session, user=user, user__role=User.PARENT).first()
    if row is None or session.trust != Session.FULL or timezone.now() - row.created_at > FRESH:
        return None
    return row


def payload(row):
    return {"id": row.pk, "session_id": row.session_id, "provider": row.provider, "provider_name": greeting.NAMES[row.provider],
            "amount_millimes": row.amount_millimes, "amount": greeting.amount_text(row.amount_millimes),
            "icon": greeting.ICONS[row.provider], "title": row.title, "body": row.body,
            "display": row.display, "spoken": row.spoken}


def claim(session, user):
    """The greeting of this session, the first time it is asked for; nothing afterwards (retries, reopening, other screens)."""
    row = _current(session, user)
    if row is None:
        return None
    won = SessionGreeting.objects.filter(pk=row.pk, shown_at__isnull=True).update(shown_at=timezone.now())
    return payload(row) if won else None


class VoiceUnavailable(Exception):
    pass


def synthesise(text):
    """Ask the voice service (api/) for the audio of `text`: its Gemini voice chain, with the keys it holds. Returns (mime, bytes)."""
    from voice import bridge

    if not bridge.available():
        raise VoiceUnavailable("voice_service_down")
    request = urllib.request.Request(
        f"http://{settings.VOICE_SERVICE_HOST}:{settings.VOICE_SERVICE_PORT}/internal/speak",
        data=json.dumps({"text": text}).encode(),
        headers={"Content-Type": "application/json", "X-Voice-Secret": settings.VOICE_SERVICE_SECRET})
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            return response.headers.get_content_type(), response.read(4_000_000)
    except (urllib.error.URLError, OSError, ValueError) as error:
        raise VoiceUnavailable(type(error).__name__) from error


def voice(session, user):
    """The server voice for the greeting already claimed by this session: one grant only. None if there is none to give."""
    row = _current(session, user)
    if row is None or row.shown_at is None:
        return None
    if not SessionGreeting.objects.filter(pk=row.pk, voiced_at__isnull=True).update(voiced_at=timezone.now()):
        return None
    try:
        mime, data = synthesise(row.spoken)
    except VoiceUnavailable as error:
        # Nothing was played: give the grant back, the app reads the text with the phone's own voice.
        SessionGreeting.objects.filter(pk=row.pk).update(voiced_at=None)
        log.warning("greeting: no server voice (%s)", error)
        raise
    return mime, data
