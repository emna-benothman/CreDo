"""CreDo QR codes carry an opaque token only. Recipient and amount always come from the server.

Every code is single-use:
  * a shop code is made by the till for one price (the payer never types it) and lives a few minutes;
  * the first person to scan any code owns it: nobody else can scan it, and the owner has
    SCAN_SECONDS to pay, after which the code is dead for good (a scanned code never comes back);
  * a paid code is used up.
"""
import hashlib
import hmac
import uuid
from dataclasses import dataclass
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from common.crypto import sha256_hex
from common.errors import ApiError, conflict, invalid, not_found
from qr.models import QrCode

PREFIX = "credo://q/1/"
CHARGE_MINUTES = 5      # a shop code, from the till to the scan
RECEIVE_MINUTES = 10    # "my code", from display to the scan
REQUEST_HOURS = 24      # a payment request sent to someone
SCAN_SECONDS = 180      # from the scan to the payment

WAITING, SCANNED, PAID, EXPIRED = "waiting", "scanned", "paid", "expired"


@dataclass
class Target:
    code: QrCode
    label: str
    amount: int


def _token(code_id):
    """The secret in a code's text, derived from the server secret: unforgeable, and the text of a
    waiting code can be shown again without storing it."""
    return hmac.new(settings.SECRET_KEY.encode(), f"code:{code_id}".encode(), hashlib.sha256).hexdigest()[:40]


def text_of(code):
    return PREFIX + _token(code.pk)


def _create(**fields):
    code_id = uuid.uuid4()
    code = QrCode.objects.create(id=code_id, token_hash=sha256_hex(_token(code_id)), single_use=True, **fields)
    return code, text_of(code)


# --- the till ---------------------------------------------------------------------

def till_key(merchant):
    """The secret a shop's till presents. Derived from the server secret, so nothing is stored."""
    mac = hmac.new(settings.SECRET_KEY.encode(), f"till:{merchant.pk}".encode(), hashlib.sha256).hexdigest()[:32]
    return f"{merchant.pk}.{mac}"


def merchant_for_key(key):
    from payments.models import Merchant

    head, _, _ = (key or "").partition(".")
    merchant = Merchant.objects.filter(pk=int(head)).first() if head.isdigit() else None
    if merchant is None or not hmac.compare_digest(till_key(merchant), key):
        raise ApiError("till_key_invalid", "Clé de caisse invalide.", 401)
    return merchant


def merchant_charge(merchant, amount, note=""):
    """One price, one code. The amount is part of the server's record, not of what the payer types."""
    return _create(kind=QrCode.MERCHANT, merchant=merchant, amount_millimes=amount, note=note,
                   expires_at=timezone.now() + timedelta(minutes=CHARGE_MINUTES))


def receive_code(user):
    """The code to show to someone who pays me. A fresh one as soon as the last one was scanned or expired."""
    latest = QrCode.objects.filter(kind=QrCode.RECEIVE, recipient=user).order_by("-created_at").first()
    if latest is not None and state_of(latest) == WAITING:
        return latest, text_of(latest)
    return _create(kind=QrCode.RECEIVE, recipient=user,
                   expires_at=timezone.now() + timedelta(minutes=RECEIVE_MINUTES))


def request_code(user, amount, note):
    return _create(kind=QrCode.REQUEST, recipient=user, amount_millimes=amount, note=note,
                   expires_at=timezone.now() + timedelta(hours=REQUEST_HOURS))


# --- state -------------------------------------------------------------------------

def state_of(code, now=None):
    now = now or timezone.now()
    if code.used_at is not None:
        return PAID
    if code.expires_at and code.expires_at <= now:
        return EXPIRED
    if code.claimed_at is not None:
        return EXPIRED if code.claimed_at + timedelta(seconds=SCAN_SECONDS) <= now else SCANNED
    return WAITING


def parse(text):
    value = (text or "").strip()
    if not value.startswith(PREFIX):
        raise ApiError("qr_foreign", "Ce n'est pas un code CreDo.", 400, "code")
    code = QrCode.objects.select_related("merchant", "recipient").filter(
        token_hash=sha256_hex(value[len(PREFIX):])).first()
    if code is None:
        raise not_found("Code CreDo inconnu.")
    return code


def check_usable(payer, code, amount, *, check_expiry=True):
    """The refusals, in the order a person should hear them. Does not change anything."""
    if code.used_at is not None:
        raise conflict("qr_used", "Ce code a déjà été payé.")
    if code.recipient_id == payer.pk:
        raise invalid("Vous ne pouvez pas vous payer vous-même.", "code")
    if code.claimed_by_id is not None and code.claimed_by_id != payer.pk:
        raise conflict("qr_claimed", "Ce code a déjà été scanné par quelqu'un d'autre.")
    if check_expiry and state_of(code) == EXPIRED:
        raise conflict("qr_expired", "Ce code a expiré. Demandez-en un nouveau.")
    if code.recipient and not code.recipient.is_active:
        raise not_found("Destinataire indisponible.")
    if code.amount_millimes is not None:
        if amount not in (None, code.amount_millimes):
            raise invalid("Le montant est fixé par le code.", "amount_millimes")
        amount = code.amount_millimes
    if amount is None:
        raise invalid("Saisissez un montant.", "amount_millimes")
    label = code.merchant.name if code.merchant else code.recipient.display_name
    return Target(code, label, amount)


def claim(payer, text):
    """Scanning: the first scanner owns the code. Scanning it again (same person) changes nothing."""
    parsed = parse(text)
    with transaction.atomic():
        code = QrCode.objects.select_for_update(of=("self",)).select_related("merchant", "recipient").get(pk=parsed.pk)
        check_usable(payer, code, code.amount_millimes or 1)
        if code.claimed_by_id is None:
            code.claimed_by, code.claimed_at = payer, timezone.now()
            code.save(update_fields=["claimed_by", "claimed_at"])
    return code


def payable(payer, qr_id, amount, *, check_expiry=True, lock=False):
    """A code may only be paid by the person who scanned it."""
    rows = QrCode.objects.select_related("merchant", "recipient")
    if lock:
        rows = rows.select_for_update(of=("self",))
    code = rows.filter(pk=qr_id).first()
    if code is None:
        raise not_found("Code CreDo inconnu.")
    if code.claimed_by_id != payer.pk:
        raise conflict("qr_not_scanned", "Scannez d'abord le code.")
    return check_usable(payer, code, amount, check_expiry=check_expiry)


def description(viewer, code):
    from family.services import same_family

    merchant = code.merchant
    return {
        "qr_id": code.pk, "kind": code.kind,
        "to": merchant.name if merchant else code.recipient.display_name,
        "category": merchant.category if merchant else None,
        "amount_millimes": code.amount_millimes, "note": code.note,
        "in_family": bool(code.recipient and same_family(viewer, code.recipient)),
        "expires_at": code.expires_at,
        "pay_before": code.claimed_at + timedelta(seconds=SCAN_SECONDS) if code.claimed_at else None,
    }
