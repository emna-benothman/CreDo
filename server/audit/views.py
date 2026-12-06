from rest_framework.decorators import api_view
from rest_framework.response import Response

from audit.models import AuditEvent


@api_view(["GET"])
def security_events(request):
    rows = (AuditEvent.objects.filter(actor_id_value=request.user.pk, category__in=["auth", "device", "privacy", "assistant"])
            .order_by("-created_at")[:50])
    return Response({"results": [{
        "id": e.id, "action": e.action, "outcome": e.outcome, "at": e.created_at, "ip": e.ip,
    } for e in rows]})
