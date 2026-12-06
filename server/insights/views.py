from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from common.errors import invalid, not_found
from common.fields import validated
from insights import services
from ledger.models import LedgerAccount, Posting
from payments.views import viewable_owner
from planning.models import CategoryOverride
from planning.scheduler import run_due

CATEGORIES = ["food", "education", "groceries", "bills", "transfer", "family", "other"]


def _subject(request):
    run_due()
    return viewable_owner(request.user, request.query_params.get("subject"))


@api_view(["GET"])
def spending_view(request):
    period = request.query_params.get("period", "last_7_days")
    if period not in services.PERIODS:
        raise invalid("Période inconnue.", "period")
    return Response(services.spending(_subject(request), period))


@api_view(["GET"])
def report_view(request):
    today = timezone.localdate()
    raw = request.query_params.get("month") or today.strftime("%Y-%m")
    try:
        year, month = (int(x) for x in raw.split("-"))
        if not (2000 <= year <= today.year and 1 <= month <= 12 and (year, month) <= (today.year, today.month)):
            raise ValueError
    except ValueError:
        raise invalid("Mois attendu : AAAA-MM.", "month")
    subject = _subject(request)
    return Response({**services.month_report(subject, year, month), "trends": services.trends(subject),
                     "as_of": timezone.now()})


@api_view(["GET"])
def alerts_view(request):
    subject = _subject(request)
    return Response({"unusual": services.unusual(subject), "recurring": services.recurring(subject)})


@api_view(["GET"])
def tips_view(request):
    from assistant.templates import tip_text

    subject = _subject(request)
    language = request.query_params.get("language", request.user.language)
    return Response({"results": [
        {"kind": t["kind"], **tip_text(t, language, own=subject.pk == request.user.pk, name=subject.display_name)}
        for t in services.tips(subject)]})


class CategorySerializer(serializers.Serializer):
    category = serializers.ChoiceField(CATEGORIES)


@api_view(["PUT"])
def category_view(request, transaction_id):
    """A correction of one's own statistics only. The ledger keeps what it recorded."""
    data = validated(CategorySerializer, request.data)
    posting = Posting.objects.filter(transaction_id=transaction_id, account__owner=request.user,
                                     account__kind=LedgerAccount.WALLET).select_related("transaction").first()
    if posting is None:
        raise not_found()
    if data["category"] == posting.transaction.category:
        CategoryOverride.objects.filter(user=request.user, transaction=posting.transaction).delete()
    else:
        CategoryOverride.objects.update_or_create(user=request.user, transaction=posting.transaction,
                                                  defaults={"category": data["category"]})
    return Response({"category": data["category"], "recorded": posting.transaction.category})
