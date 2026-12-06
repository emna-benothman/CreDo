from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from accounts.models import Session, User
from accounts.permissions import AnySession, Parent
from accounts.services import new_recovery_codes
from common.errors import conflict
from common.fields import validated
from devices import services
from devices.models import Device, EnrollmentRequest
from notify.services import send


def device_row(device, current_id):
    return {"id": device.id, "name": device.name, "platform": device.platform, "status": device.status,
            "key_tier": device.key_tier, "enrolled_via": device.enrolled_via, "user": device.user.display_name,
            "user_id": device.user_id, "last_seen_at": device.last_seen_at, "current": device.pk == current_id}


@api_view(["GET"])
def devices(request):
    rows = services.devices_visible_to(request.user).exclude(status=Device.REVOKED)
    return Response({"results": [device_row(d, request.auth.device_id) for d in rows]})


@api_view(["DELETE", "POST"])
def device_detail(request, device_id):
    device = services.manageable_device(request.user, device_id)
    if request.user.role != User.PARENT:
        raise conflict("state_conflict", "Demandez à votre parent de retirer cet appareil.")

    def operation():
        services.require_stepup(request, "device.revoke", {"device_id": str(device.pk)})
        services.revoke_device(request.user, device)

    services.sensitive(operation, request)
    return Response(status=204)


class ChallengeSerializer(serializers.Serializer):
    action = serializers.CharField(max_length=40)
    params = serializers.DictField()


@api_view(["POST"])
@permission_classes([Parent])
def challenge(request):
    data = validated(ChallengeSerializer, request.data)
    item = services.create_challenge(request, data["action"], data["params"])
    return Response({
        "challenge_id": item.id, "nonce": item.nonce, "action": item.action, "payload": item.payload,
        "payload_sha256": item.payload_sha256, "message": services.signing_message(item),
        "expires_at": item.expires_at,
    }, status=201)


@api_view(["GET", "POST"])
@permission_classes([AnySession])
def enrollment_requests(request):
    if request.method == "POST":
        item, code = services.request_enrollment(request)
        return Response({"id": item.id, "match_code": code, "expires_at": item.expires_at}, status=201)
    if request.auth.trust != Session.FULL or request.user.role != User.PARENT:
        return Response({"results": []})
    from django.utils import timezone

    rows = (EnrollmentRequest.objects.select_related("device")
            .filter(user=request.user, status="pending", expires_at__gt=timezone.now()))
    return Response({"results": [{
        "id": r.id, "device": r.device.name, "platform": r.device.platform,
        "created_at": r.created_at, "expires_at": r.expires_at,
    } for r in rows]})


@api_view(["GET"])
@permission_classes([AnySession])
def my_enrollment(request):
    item = (EnrollmentRequest.objects.filter(user=request.user, device=request.auth.device)
            .order_by("-created_at").first())
    return Response({"status": None if item is None else item.status,
                     "device_trusted": request.auth.device.status == Device.TRUSTED})


class MatchSerializer(serializers.Serializer):
    match_code = serializers.RegexField(r"^\d{2}$")


@api_view(["POST"])
@permission_classes([Parent])
def approve_enrollment(request, request_id):
    code = validated(MatchSerializer, request.data)["match_code"]
    services.approve_enrollment(request, request_id, code)
    return Response({"status": "approved"})


@api_view(["POST"])
@permission_classes([Parent])
def reject_enrollment(request, request_id):
    services.reject_enrollment(request, request_id)
    return Response({"status": "rejected"})


@api_view(["POST"])
@permission_classes([Parent])
def recovery_codes(request):
    def operation():
        services.require_stepup(request, "recovery.regenerate", {})
        send(request.user, "security.settings_changed", params={"what": "recovery_codes"})
        return new_recovery_codes(request.user)

    return Response({"recovery_codes": services.sensitive(operation, request)}, status=201)
