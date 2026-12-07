import base64

from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from accounts.permissions import Parent
from common.errors import not_found
from notify import greetings
from notify.models import Notification
from planning.scheduler import run_due


@api_view(["GET"])
def notifications(request):
    run_due()
    rows = Notification.objects.filter(user=request.user).order_by("-created_at")
    unread = rows.filter(read_at__isnull=True).count()
    if request.query_params.get("unread") == "true":
        rows = rows.filter(read_at__isnull=True)
    return Response({"unread": unread, "results": [{
        "id": n.id, "kind": n.kind, "ref_type": n.ref_type, "ref_id": n.ref_id, "params": n.params,
        "read": n.read_at is not None, "at": n.created_at,
    } for n in rows[:50]]})


@api_view(["POST"])
def read(request, notification_id):
    if not Notification.objects.filter(pk=notification_id, user=request.user).update(read_at=timezone.now()):
        raise not_found()
    return Response(status=204)


@api_view(["POST"])
def read_all(request):
    Notification.objects.filter(user=request.user, read_at__isnull=True).update(read_at=timezone.now())
    return Response(status=204)


class GreetingThrottle(UserRateThrottle):
    scope = "greeting"


@api_view(["POST"])
@permission_classes([Parent])
@throttle_classes([GreetingThrottle])
def greeting_claim(request):
    """The login greeting of this session: given once, then {"greeting": null}. Teenagers are refused by the permission."""
    return Response({"greeting": greetings.claim(request.auth, request.user)})


@api_view(["POST"])
@permission_classes([Parent])
@throttle_classes([GreetingThrottle])
def greeting_audio(request):
    """The server voice (Gemini, by the voice service) for the greeting just claimed: once. Without it the app speaks the text itself."""
    try:
        spoken = greetings.voice(request.auth, request.user)
    except greetings.VoiceUnavailable:
        return Response({"audio": None, "reason": "voice_unavailable"})
    if spoken is None:
        return Response({"audio": None, "reason": "not_available"})
    mime, data = spoken
    return Response({"audio": {"mime": mime, "data": base64.b64encode(data).decode()}})
