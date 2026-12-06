from datetime import datetime, time, timedelta

from django.db.models import Q
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from accounts.models import User
from accounts.permissions import Parent
from common.errors import invalid, not_found
from common.fields import MillimesField, validated
from devices.services import require_stepup
from family import services as family
from ledger.models import Posting
from ledger.services import wallet_of
from payments import services
from payments.bills import settle_due
from payments.idempotency import idempotent
from payments.models import Biller, Merchant
from payments.presenters import transaction_detail, transaction_row
from qr.services import payable


def account_row(user, own):
    account = wallet_of(user)
    return {"id": account.pk, "owner_id": user.pk, "owner": user.display_name, "role": user.role,
            "own": own, "currency": account.currency, "balance_millimes": account.balance_millimes}


def viewable_owner(viewer, owner_id):
    """Own wallet, or a teen's wallet for their parent."""
    if owner_id in (None, "", str(viewer.pk)):
        return viewer
    try:
        return family.teen_of_parent(viewer, owner_id)
    except (ValueError, TypeError):
        raise not_found()


@api_view(["GET"])
def accounts(request):
    settle_due()
    rows = [account_row(request.user, True)]
    rows += [account_row(t, False) for t in family.teens_of(request.user)]
    return Response({"results": rows})


def _int(request, name, default, maximum):
    try:
        return min(max(int(request.query_params.get(name, default)), 0), maximum)
    except ValueError:
        raise invalid("Paramètre invalide.", name)


def _day(request, name):
    raw = request.query_params.get(name)
    if not raw:
        return None
    try:
        day = parse_date(raw)
    except ValueError:
        day = None
    if day is None:
        raise invalid("Date attendue : AAAA-MM-JJ.", name)
    return timezone.make_aware(datetime.combine(day, time.min))


@api_view(["GET"])
def transactions(request):
    settle_due()
    owner = viewable_owner(request.user, request.query_params.get("owner"))
    rows = (Posting.objects.filter(account=wallet_of(owner))
            .select_related("transaction", "transaction__bill_order", "transaction__reversal")
            .order_by("-transaction__occurred_at", "-id"))
    query = request.query_params.get("q", "").strip()[:60]
    if query:
        rows = rows.filter(
            Q(amount_millimes__gt=0, transaction__from_label__icontains=query)
            | Q(amount_millimes__lt=0, transaction__to_label__icontains=query)
            | Q(transaction__memo__icontains=query) | Q(transaction__public_ref__icontains=query))
    if category := request.query_params.get("category"):
        rows = rows.filter(transaction__category=category)
    direction = request.query_params.get("direction")
    if direction == "in":
        rows = rows.filter(amount_millimes__gt=0)
    elif direction == "out":
        rows = rows.filter(amount_millimes__lt=0)
    if start := _day(request, "from"):
        rows = rows.filter(transaction__occurred_at__gte=start)
    if end := _day(request, "to"):
        rows = rows.filter(transaction__occurred_at__lt=end + timedelta(days=1))
    offset, limit = _int(request, "offset", 0, 100_000), _int(request, "limit", 25, 50) or 25
    page = list(rows[offset:offset + limit + 1])
    return Response({"owner_id": owner.pk, "results": [transaction_row(p) for p in page[:limit]],
                     "next_offset": offset + limit if len(page) > limit else None})


@api_view(["GET"])
def transaction_view(request, transaction_id):
    settle_due()
    owners = [request.user.pk, *(t.pk for t in family.teens_of(request.user))]
    rows = list(Posting.objects.filter(transaction_id=transaction_id, account__owner_id__in=owners)
                .select_related("transaction", "transaction__bill_order", "transaction__reversal",
                                "account__owner"))
    if not rows:
        raise not_found()
    # Prefer the viewer's own side when both sides are visible (an allowance), and a wallet over a savings pot.
    rows.sort(key=lambda p: (p.account.owner_id != request.user.pk, p.account.kind != "wallet"))
    mine = rows[0]
    return Response(transaction_detail(mine))


class TopupSerializer(serializers.Serializer):
    amount_millimes = MillimesField()


@api_view(["POST"])
@permission_classes([Parent])
def topup(request):
    data = validated(TopupSerializer, request.data)

    def operation():
        require_stepup(request, "topup.demo", data)
        journal = services.topup(request.user, data["amount_millimes"])
        return 201, receipt(request.user, journal)

    return idempotent(request, operation)


def receipt(user, journal):
    posting = (journal.postings.select_related("transaction", "account__owner").get(account=wallet_of(user)))
    return {"status": "paid", "transaction": transaction_detail(posting),
            "balance_after_millimes": posting.balance_after_millimes}


def spend(request, build_operation, parent_action, parent_params):
    """Parents confirm with their device. Teenagers are bounded by the family rules.

    build_operation runs inside the idempotent block, so a replayed request is never
    re-validated against state it already changed (a used QR code, for instance).
    """

    def run():
        if request.user.role == User.PARENT:
            require_stepup(request, parent_action, parent_params)
            journal = services.execute(request.user, build_operation())
            return 201, receipt(request.user, journal)
        journal, approval = services.teen_spend(request.user, build_operation())
        if approval:
            return 202, {"status": "needs_approval", "approval_id": approval.pk, "reasons": approval.reasons}
        return 201, receipt(request.user, journal)

    return idempotent(request, run)


class TransferSerializer(serializers.Serializer):
    to_user_id = serializers.UUIDField()
    amount_millimes = MillimesField()
    note = serializers.CharField(max_length=140, required=False, allow_blank=True, default="")


@api_view(["POST"])
def transfer(request):
    data = validated(TransferSerializer, request.data)
    return spend(
        request,
        lambda: {"type": "transfer", "to_user_id": str(data["to_user_id"]),
                 "amount": data["amount_millimes"], "note": data["note"]},
        "transfer.send", {"to_user_id": str(data["to_user_id"]), "amount_millimes": data["amount_millimes"]})


class PaymentSerializer(serializers.Serializer):
    qr_id = serializers.UUIDField()
    amount_millimes = MillimesField(required=False, allow_null=True, default=None)
    note = serializers.CharField(max_length=140, required=False, allow_blank=True, default="")


@api_view(["POST"])
def payment(request):
    data = validated(PaymentSerializer, request.data)

    def operation():
        amount = payable(request.user, data["qr_id"], data["amount_millimes"]).amount
        return {"type": "payment", "qr_id": str(data["qr_id"]), "amount": amount, "note": data["note"]}

    return spend(request, operation, "payment.parent",
                 {"qr_id": str(data["qr_id"]), "amount_millimes": data["amount_millimes"]})


@api_view(["GET"])
def billers(request):
    return Response({"simulated": True, "results": [{
        "id": b.pk, "code": b.code, "name": b.name, "kind": b.kind, "icon": b.icon,
        "reference_label": b.reference_label, "reference_regex": b.reference_regex,
    } for b in Biller.objects.order_by("pk")]})


class BillSerializer(serializers.Serializer):
    biller_id = serializers.IntegerField()
    reference = serializers.CharField(max_length=20)
    amount_millimes = MillimesField(maximum=1_000_000)


@api_view(["POST"])
def bill(request):
    data = validated(BillSerializer, request.data)
    services.biller_for(data["biller_id"], data["reference"])
    return spend(
        request,
        lambda: {"type": "bill", "biller_id": data["biller_id"], "reference": data["reference"],
                 "amount": data["amount_millimes"]},
        "bill.parent", dict(data))


@api_view(["GET"])
def merchants(request):
    return Response({"results": [{"id": m.pk, "name": m.name, "category": m.category}
                                 for m in Merchant.objects.order_by("name")]})


class LookupThrottle(UserRateThrottle):
    scope = "lookup"


class LookupSerializer(serializers.Serializer):
    phone = serializers.CharField(max_length=40)


@api_view(["POST"])
@throttle_classes([LookupThrottle])
def lookup(request):
    user = services.lookup_recipient(request.user, validated(LookupSerializer, request.data)["phone"])
    return Response({"user_id": user.pk, "display_name": user.display_name})
