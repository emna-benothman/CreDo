from django.db import transaction
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from accounts.models import User
from accounts.permissions import Parent
from common.errors import not_found
from common.fields import MillimesField, validated
from devices.services import require_stepup, sensitive
from family import services as family
from payments.idempotency import idempotent
from payments.views import spend, viewable_owner
from planning import services
from planning.scheduler import run_due


def teen_for(request, teen_id):
    """A parent's own teenager, or the teenager themself."""
    if request.user.role == User.PARENT:
        return family.teen_of_parent(request.user, teen_id)
    if str(request.user.pk) == str(teen_id):
        return request.user
    raise not_found()


class AllowanceSerializer(serializers.Serializer):
    amount_millimes = MillimesField(maximum=500_000)
    frequency = serializers.ChoiceField(["daily", "weekly", "monthly"])
    first_date = serializers.DateField()


@api_view(["GET", "PUT", "DELETE"])
def allowance(request, teen_id):
    run_due()
    teen = teen_for(request, teen_id)
    if request.method != "GET":
        Parent().has_permission(request, None)
    if request.method == "PUT":
        data = validated(AllowanceSerializer, request.data)

        def operation():
            require_stepup(request, "allowance.set",
                           {"teen_id": str(teen.pk), "amount_millimes": data["amount_millimes"],
                            "frequency": data["frequency"], "first_date": data["first_date"].isoformat()})
            services.set_allowance(request.user, teen, data["amount_millimes"], data["frequency"], data["first_date"])

        sensitive(operation, request)
        run_due(force=True)  # a first payment dated today happens now
    elif request.method == "DELETE":
        with transaction.atomic():
            services.stop_allowance(request.user, teen)
    return Response({"schedule": services.schedule_payload(services.allowance_of(teen)),
                     "history": services.allowance_history(teen)})


class GoalSerializer(serializers.Serializer):
    name = serializers.CharField(min_length=2, max_length=60)
    target_millimes = MillimesField()
    target_date = serializers.DateField(required=False, allow_null=True, default=None)


@api_view(["GET", "POST"])
def goals(request):
    if request.method == "POST":
        data = validated(GoalSerializer, request.data)
        goal = services.create_goal(request.user, data["name"], data["target_millimes"], data["target_date"])
        return Response(services.goal_payload(goal), status=201)
    owner = viewable_owner(request.user, request.query_params.get("owner"))
    return Response({"owner_id": owner.pk, "own": owner.pk == request.user.pk,
                     "results": [services.goal_payload(g) for g in services.goals_of(owner)]})


class MoveSerializer(serializers.Serializer):
    amount_millimes = MillimesField()


@api_view(["POST"])
def move(request, goal_id, direction):
    """Between a person's own wallet and own pot: no signature, nothing leaves their account."""
    if direction not in ("in", "out"):
        raise not_found()
    data = validated(MoveSerializer, request.data)

    def operation():
        services.move_savings(request.user, goal_id, data["amount_millimes"], direction)
        return 201, services.goal_payload(services.goal_of(request.user, goal_id))

    return idempotent(request, operation)


@api_view(["DELETE", "POST"])
def close(request, goal_id):
    with transaction.atomic():
        services.close_goal(request.user, goal_id)
    return Response(status=204)


class BudgetSerializer(serializers.Serializer):
    category = serializers.ChoiceField(services.BUDGET_CATEGORIES)
    monthly_limit_millimes = MillimesField(allow_zero=True)


@api_view(["GET", "PUT"])
def budgets(request):
    if request.method == "PUT":
        data = validated(BudgetSerializer, request.data)
        services.set_budget(request.user, data["category"], data["monthly_limit_millimes"])
        owner = request.user
    else:
        owner = viewable_owner(request.user, request.query_params.get("owner"))
    return Response({"owner_id": owner.pk, "results": services.budget_status(owner)})


class BillSerializer(serializers.Serializer):
    biller_id = serializers.IntegerField()
    reference = serializers.CharField(max_length=20)
    amount_millimes = MillimesField(maximum=1_000_000)
    due_date = serializers.DateField()
    monthly = serializers.BooleanField(default=False)


@api_view(["GET", "POST"])
def bills(request):
    run_due()
    if request.method == "POST":
        data = validated(BillSerializer, request.data)
        item = services.add_bill(request.user, data["biller_id"], data["reference"], data["amount_millimes"],
                                 data["due_date"], data["monthly"])
        run_due(force=True)
        return Response(services.bill_payload(item), status=201)
    owner = viewable_owner(request.user, request.query_params.get("owner"))
    return Response({"simulated": True, "results": [services.bill_payload(b) for b in services.upcoming_bills(owner)]})


@api_view(["DELETE", "POST"])
def bill_cancel(request, bill_id):
    services.cancel_bill(request.user, bill_id)
    return Response(status=204)


def bill_operation(owner, bill_id):
    item = services.upcoming_bill_of(owner, bill_id)
    return {"type": "bill", "biller_id": item.biller_id, "reference": item.reference,
            "amount": item.amount_millimes, "upcoming_id": str(item.pk)}


@api_view(["POST"])
def bill_pay(request, bill_id):
    """Same rules and same signature as paying a bill by hand."""
    item = services.UpcomingBill.objects.filter(pk=bill_id, owner=request.user).first()
    if item is None:
        raise not_found("Facture introuvable.")
    return spend(request, lambda: bill_operation(request.user, bill_id), "bill.parent",
                 {"biller_id": item.biller_id, "reference": item.reference, "amount_millimes": item.amount_millimes})
