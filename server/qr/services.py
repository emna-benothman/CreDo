"""CreDo QR codes carry an opaque token only. Recipient and amount always come from the server."""
import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from common.crypto import sha256_hex
from common.errors import ApiError, conflict, invalid, not_found
from qr.models import QrCode

PREFIX = "credo://q/1/"
RECEIVE_MINUTES = 10
REQUEST_HOURS = 24


@dataclass
class Target:
    code: QrCode
    label: str
    amount: int


def _create(**fields):
    token = secrets.token_urlsafe(24)
    code = QrCode.objects.create(token_hash=sha256_hex(token), **fields)
    return code, PREFIX + token


def merchant_text(merchant):
    """Stable text for a printed shop code, derived from the server secret."""
    token = hmac.new(settings.SECRET_KEY.encode(), f"merchant:{merchant.pk}".encode(), hashlib.sha256).hexdigest()[:32]
    QrCode.objects.get_or_create(token_hash=sha256_hex(token),
                                 defaults={"kind": QrCode.MERCHANT, "merchant": merchant})
    return PREFIX + token


def receive_code(user):
    return _create(kind=QrCode.RECEIVE, recipient=user,
                   expires_at=timezone.now() + timedelta(minutes=RECEIVE_MINUTES))


def request_code(user, amount, note):
    return _create(kind=QrCode.REQUEST, recipient=user, amount_millimes=amount, note=note, single_use=True,
                   expires_at=timezone.now() + timedelta(hours=REQUEST_HOURS))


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
    if code.used_at is not None:
        raise conflict("qr_used", "Cette demande de paiement a déjà été réglée.")
    if check_expiry and code.expires_at and code.expires_at <= timezone.now():
        raise conflict("qr_expired", "Ce code a expiré. Demandez-en un nouveau.")
    if code.recipient_id == payer.pk:
        raise invalid("Vous ne pouvez pas vous payer vous-même.", "code")
    if code.recipient and not code.recipient.is_active:
        raise not_found("Destinataire indisponible.")
    if code.amount_millimes is not None:
        if amount not in (None, code.amount_millimes):
            raise invalid("Le montant est fixé par la demande.", "amount_millimes")
        amount = code.amount_millimes
    if amount is None:
        raise invalid("Saisissez un montant.", "amount_millimes")
    label = code.merchant.name if code.merchant else code.recipient.display_name
    return Target(code, label, amount)


def payable(payer, qr_id, amount, *, check_expiry=True, lock=False):
    rows = QrCode.objects.select_related("merchant", "recipient")
    if lock:
        rows = rows.select_for_update(of=("self",))
    code = rows.filter(pk=qr_id).first()
    if code is None:
        raise not_found("Code CreDo inconnu.")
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
    }
