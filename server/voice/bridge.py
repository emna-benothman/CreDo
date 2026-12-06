"""What the CreDo voice service (api/) is allowed to ask this backend.

The voice service understands speech and chooses tools; it owns no money and no data. Every
fact it speaks and every action it prepares comes from here, through the same permission
rules and the same proposals as the screens of the app. Nothing here executes a payment: a
prepared action waits for the user's tap, retyped amount and device signature, in
assistant.proposals.execute.
"""
import base64
import hashlib
import hmac
import json
import socket
import time
import unicodedata
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from accounts.models import User
from assistant import proposals
from assistant.models import AssistantAction
from common.errors import ApiError
from family import services as family
from insights import services as insights
from ledger.models import Posting
from ledger.services import wallet_of
from planning import services as planning

CATEGORY_OF_BILLER = {"steg": "electricite", "sonede": "eau", "ooredoo": "telephone", "orange": "telephone",
                      "tt": "telephone", "topnet": "internet", "gnet": "internet"}


# --- shared secret ---------------------------------------------------------------------

def _b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def enabled():
    return len(settings.VOICE_SERVICE_SECRET) >= 32


_probe = {"at": 0.0, "up": False}


def service_up():
    """Is the voice service listening? Checked at most every 5 s, so that the app is not offered voice that cannot work."""
    now = time.monotonic()
    if now - _probe["at"] > 5:
        try:
            with socket.create_connection((settings.VOICE_SERVICE_HOST, settings.VOICE_SERVICE_PORT), timeout=0.4):
                _probe["up"] = True
        except OSError:
            _probe["up"] = False
        _probe["at"] = now
    return _probe["up"]


def available():
    return enabled() and service_up()


def secret_is_valid(given):
    return enabled() and hmac.compare_digest(str(given or "").encode(), settings.VOICE_SERVICE_SECRET.encode())


def sign_token(user_id, ttl=3600):
    """The format of api/src/auth/token.ts: base64url(JSON{sub,exp}).base64url(HMAC-SHA256)."""
    payload = _b64(json.dumps({"sub": str(user_id), "exp": int(time.time()) + ttl}, separators=(",", ":")).encode())
    return f"{payload}.{_b64(hmac.new(settings.VOICE_SERVICE_SECRET.encode(), payload.encode(), hashlib.sha256).digest())}"


# --- who may be asked about ------------------------------------------------------------

def subject_of(user, subject_id):
    """The user, or one of the user's teenagers. Nobody else."""
    if subject_id in (None, str(user.pk)):
        return user
    if user.role == User.PARENT:
        return family.teen_of_parent(user, subject_id)
    raise ApiError("forbidden", "Action non autorisée.", 403)


def _plain(text):
    return "".join(c for c in unicodedata.normalize("NFD", text.lower()) if unicodedata.category(c) != "Mn").strip()


def others(user):
    """Everybody the user can name: the other members of the family."""
    item = family.family_of(user)
    if item is None:
        return []
    rows = item.members.select_related("user").filter(user__is_active=True).exclude(user=user)
    return [m.user for m in rows.order_by("created_at")]


# --- reads -----------------------------------------------------------------------------

def balance(user, args):
    return {"millimes": wallet_of(subject_of(user, args.get("subject"))).balance_millimes}


def transactions(user, args):
    subject = subject_of(user, args.get("subject"))
    rows = (Posting.objects.filter(account=wallet_of(subject)).select_related("transaction")
            .order_by("-transaction__occurred_at", "-id")[:max(1, min(int(args.get("limit", 5)), 10))])
    return {"items": [{
        "id": str(p.transaction_id), "at": p.transaction.occurred_at.isoformat(),
        "direction": "in" if p.amount_millimes > 0 else "out",
        "counterparty": p.transaction.from_label if p.amount_millimes > 0 else p.transaction.to_label,
        "amountMillimes": abs(p.amount_millimes), "category": p.transaction.category, "status": "completed"}
        for p in rows]}


def spending(user, args):
    subject = subject_of(user, args.get("subject"))
    start = timezone.now() - timedelta(milliseconds=max(0, min(int(args["since_ms_ago"]), 400 * 86_400_000)))
    rows = insights.categorised(subject, insights.outflow_rows(subject, start, timezone.now() + timedelta(seconds=1)))
    total, by_category = 0, {}
    for posting, category in rows:
        total += -posting.amount_millimes
        by_category[category] = by_category.get(category, 0) - posting.amount_millimes
    return {"totalMillimes": total, "byCategory": by_category}


def contacts(user, args):
    query = _plain(str(args.get("query", "")))
    words = [w for w in query.replace("-", " ").split() if w]
    found = [m for m in others(user) if query and (query in _plain(m.display_name)
                                                   or any(w in _plain(m.display_name).split() for w in words))]
    return {"items": [{"id": str(m.pk), "displayName": m.display_name} for m in found]}


def contact_names(user, args):
    return {"items": [m.display_name for m in others(user)]}


def paid_before(user, args):
    mine, theirs = wallet_of(user), wallet_of(User.objects.get(pk=args["recipient_id"]))
    known = Posting.objects.filter(account=mine, amount_millimes__lt=0,
                                   transaction__in=Posting.objects.filter(account=theirs).values("transaction"))
    return {"value": known.exists()}


def account_kind(user, args):
    return {"value": "child" if user.role == User.TEEN else "adult"}


def bills(user, args):
    out = []
    for item in planning.upcoming_bills(user):
        out.append({"id": str(item.pk), "userId": str(user.pk), "provider": item.biller.name,
                    "category": CATEGORY_OF_BILLER.get(item.biller.code.lower(), "autre"),
                    "reference": item.reference, "amountMillimes": item.amount_millimes,
                    "dueDate": item.due_date.isoformat(), "status": "unpaid",
                    # Simulated billers: the service must say so, as the screens do.
                    "source": "dev"})
    return {"items": out}


def children(user, args):
    if user.role != User.PARENT:
        return {"items": []}
    out = []
    for teen in family.teens_of(user):
        rules = family.rules_payload(teen)
        out.append({"id": str(teen.pk), "parentId": str(user.pk), "displayName": teen.display_name, "relation": "son",
                    "frozen": rules["spending_frozen"],
                    "limits": {"dailyMillimes": rules["daily_max_millimes"], "weeklyMillimes": None,
                               "monthlyMillimes": None, "perTransactionMillimes": rules["per_payment_max_millimes"]}})
    return {"items": out}


def op_epoch(user, args):
    """Changes whenever a proposal is created, confirmed, cancelled or replaced."""
    rows = AssistantAction.objects.filter(user=user)
    return {"value": rows.count() + rows.exclude(status=AssistantAction.PENDING).count()}


# --- prepared actions (never executed here) --------------------------------------------

class Refusal(Exception):
    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


def _data_for(user, args):
    """The proposal kind and facts for an operation the voice service prepared."""
    kind, amount = args["type"], args.get("amountMillimes", 0)
    target = args.get("recipientId")
    if kind in ("TRANSFER", "CHILD_ALLOWANCE"):
        return "transfer", {"to_user_id": str(target), "amount": amount}
    if kind == "BILL_PAYMENT":
        return "bill", {"bill_id": str(target)}
    if kind == "QR_REQUEST":
        return "payment_request", {"amount": amount}
    if kind == "CHILD_FREEZE":
        if not args["details"].get("frozen"):
            raise Refusal("unfreeze_only_in_the_app")
        teen = family.teen_of_parent(user, target)
        return "freeze", {"teen_id": str(teen.pk)}
    if kind == "CHILD_LIMIT":
        details = args["details"]
        if details["period"] not in ("daily", "per_transaction") or details["limitMillimes"] is None:
            raise Refusal("only_daily_and_per_payment_limits_can_be_set")
        teen = family.teen_of_parent(user, target)
        rules = family.rules_payload(teen)
        per, daily = rules["per_payment_max_millimes"], rules["daily_max_millimes"]
        if details["period"] == "daily":
            daily = details["limitMillimes"]
        else:
            per = details["limitMillimes"]
        return "limits", {"teen_id": str(teen.pk), "version": rules["version"], "per": per, "daily": daily}
    raise Refusal("unsupported_operation")


def create_pending(user, args):
    try:
        kind, data = _data_for(user, args)
        # Voice-originated amounts that nobody corrected must be typed again to be confirmed.
        action, shown = proposals.create(user, kind, data, args.get("language", "fr"), args.get("source", "voice"),
                                         unchecked_voice=args.get("source", "voice") == "voice")
    except Refusal as refusal:
        return {"refused": refusal.reason}
    except proposals.Refused as refusal:
        return {"refused": refusal.key}
    except ApiError as error:
        return {"refused": error.code}
    AssistantAction.objects.filter(user=user, status=AssistantAction.PENDING).exclude(pk=action.pk).update(status="replaced")
    return {"id": str(action.pk), "expiresAt": int(action.expires_at.timestamp() * 1000),
            "proposal": proposals.payload(action, shown), "amountMillimes": shown["amount"] or 0}


def get_pending(user, args):
    action = AssistantAction.objects.filter(pk=args["id"], user=user).first()
    if action is None:
        return {"found": False}
    status = {"pending": "pending", "executed": "confirmed"}.get(action.status, "cancelled")
    if status == "pending" and action.expires_at <= timezone.now():
        status = "expired"
    return {"found": True, "status": status}


def cancel_pending(user, args):
    return {"count": AssistantAction.objects.filter(user=user, status=AssistantAction.PENDING)
            .update(status="cancelled")}


OPERATIONS = {f.__name__: f for f in (
    balance, transactions, spending, contacts, contact_names, paid_before, account_kind, bills, children,
    op_epoch, create_pending, get_pending, cancel_pending)}


def call(user_id, op, args):
    user = User.objects.filter(pk=user_id, is_active=True).first()
    if user is None or op not in OPERATIONS:
        raise ApiError("not_found", "Introuvable.", 404)
    return OPERATIONS[op](user, args or {})
