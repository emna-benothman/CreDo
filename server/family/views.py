from django.db import transaction
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from accounts.models import User
from accounts.permissions import Parent, Teen
from accounts.services import age_of
from avatar.services import appearance_of
from common.errors import not_found
from common.fields import MillimesField, validated
from devices.models import Device
from devices.services import require_stepup, sensitive
from family import services
from ledger.services import wallet_of
from payments.idempotency import idempotent


def member_payload(viewer, user):
    row = {"id": user.pk, "role": user.role, "display_name": user.display_name, "age": age_of(user),
           "avatar": appearance_of(user)}
    # A teen never sees a parent's balance.
    if viewer.pk == user.pk or (viewer.role == User.PARENT and user.role == User.TEEN):
        row["balance_millimes"] = wallet_of(user).balance_millimes
    if user.role == User.TEEN and (viewer.role == User.PARENT or viewer.pk == user.pk):
        row["rules"] = services.rules_payload(user)
        row["paired"] = Device.objects.filter(user=user, status=Device.TRUSTED).exists()
    return row


class FamilyNameSerializer(serializers.Serializer):
    name = serializers.CharField(min_length=2, max_length=60)


@api_view(["GET", "PATCH"])
def family(request):
    item = services.family_of(request.user)
    if item is None:
        raise not_found()
    if request.method == "PATCH":
        Parent().has_permission(request, None)
        item.name = validated(FamilyNameSerializer, request.data)["name"]
        item.save(update_fields=["name"])
    members = [m.user for m in item.members.select_related("user").filter(user__is_active=True)
               .order_by("created_at")]
    return Response({"id": item.pk, "name": item.name,
                     "members": [member_payload(request.user, u) for u in members]})


class ChildSerializer(serializers.Serializer):
    display_name = serializers.CharField(min_length=2, max_length=60)
    birth_year = serializers.IntegerField()


@api_view(["POST"])
@permission_classes([Parent])
def children(request):
    data = validated(ChildSerializer, request.data)

    def operation():
        require_stepup(request, "child.add", data)
        teen = services.add_child(request.user, data["display_name"], data["birth_year"])
        code, expires = services.new_pairing_code(request.user, teen)
        return {"child": member_payload(request.user, teen), "pairing_code": code, "expires_at": expires}

    return Response(sensitive(operation, request), status=201)


@api_view(["PATCH", "DELETE", "POST"])
@permission_classes([Parent])
def child(request, teen_id):
    teen = services.teen_of_parent(request.user, teen_id)
    if request.method == "PATCH":
        services.rename_child(request.user, teen, validated(RenameSerializer, request.data)["display_name"])
        return Response(member_payload(request.user, teen))

    def operation():
        require_stepup(request, "child.remove", {"teen_id": str(teen.pk)})
        services.remove_child(request.user, teen)

    sensitive(operation, request)
    return Response(status=204)


class RenameSerializer(serializers.Serializer):
    display_name = serializers.CharField(min_length=2, max_length=60)


@api_view(["POST"])
@permission_classes([Parent])
def pairing_code(request, teen_id):
    teen = services.teen_of_parent(request.user, teen_id)
    with transaction.atomic():
        code, expires = services.new_pairing_code(request.user, teen)
    return Response({"pairing_code": code, "expires_at": expires}, status=201)


class RulesSerializer(serializers.Serializer):
    per_payment_max_millimes = MillimesField(allow_zero=True)
    daily_max_millimes = MillimesField(allow_zero=True)
    version = serializers.IntegerField()
    blocked_categories = serializers.ListField(
        child=serializers.ChoiceField(services.RESTRICTABLE), required=False, max_length=len(services.RESTRICTABLE))


@api_view(["GET", "PUT"])
def rules(request, teen_id):
    if request.user.role == User.PARENT:
        teen = services.teen_of_parent(request.user, teen_id)
    elif str(request.user.pk) == str(teen_id):
        teen = request.user
    else:
        raise not_found()
    if request.method == "PUT":
        Parent().has_permission(request, None)
        data = validated(RulesSerializer, request.data)

        def operation():
            require_stepup(request, "rules.update", {"teen_id": str(teen.pk), **data})
            services.update_rules(request.user, teen, data["per_payment_max_millimes"],
                                  data["daily_max_millimes"], data["version"], data.get("blocked_categories"))

        sensitive(operation, request)
    return Response(services.rules_payload(teen))


@api_view(["POST"])
@permission_classes([Parent])
def freeze(request, teen_id):
    """Protecting is deliberately easy: no signature needed to freeze."""
    teen = services.teen_of_parent(request.user, teen_id)
    with transaction.atomic():
        services.set_frozen(request.user, teen, True)
    return Response(services.rules_payload(teen))


@api_view(["POST"])
@permission_classes([Parent])
def unfreeze(request, teen_id):
    teen = services.teen_of_parent(request.user, teen_id)

    def operation():
        require_stepup(request, "rules.unfreeze", {"teen_id": str(teen.pk)})
        services.set_frozen(request.user, teen, False)

    sensitive(operation, request)
    return Response(services.rules_payload(teen))


class MoneyRequestSerializer(serializers.Serializer):
    amount_millimes = MillimesField(maximum=500_000)
    note = serializers.CharField(max_length=140, required=False, allow_blank=True, default="")


@api_view(["GET", "POST"])
def approvals(request):
    if request.method == "POST":
        Teen().has_permission(request, None)
        data = validated(MoneyRequestSerializer, request.data)

        def operation():
            item = services.create_approval(
                request.user, "money_request", data["amount_millimes"], "Demande d'argent",
                {"type": "money_request"}, [], data["note"])
            return 201, services.approval_payload(item)

        return idempotent(request, operation)
    rows = services.approvals_visible_to(request.user)
    if request.query_params.get("status"):
        rows = rows.filter(status=request.query_params["status"])
    return Response({"results": [services.approval_payload(a) for a in rows[:50]]})


@api_view(["POST"])
@permission_classes([Parent])
def approve(request, approval_id):
    def operation():
        require_stepup(request, "approval.approve", {"approval_id": str(approval_id)})
        return 200, services.approval_payload(services.approve(request.user, approval_id))

    return idempotent(request, operation)


@api_view(["POST"])
@permission_classes([Parent])
def reject(request, approval_id):
    return Response(services.approval_payload(services.close(request.user, approval_id, "rejected")))


@api_view(["POST"])
@permission_classes([Teen])
def cancel(request, approval_id):
    return Response(services.approval_payload(services.close(request.user, approval_id, "cancelled")))
