from django.db import transaction
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from accounts.models import Consent
from accounts.permissions import Parent
from accounts.services import withdraw_consent
from audit.services import record
from common.errors import ApiError, conflict
from common.fields import validated
from devices.services import require_stepup, sensitive
from face import services
from face.challenges import INSTRUCTIONS
from face.models import FaceTemplate
from notify.services import send


class FaceThrottle(UserRateThrottle):
    scope = "face"


def require_password_if_protected(request):
    """Removing a protection needs more than an unlocked phone."""
    if request.user.face_required_for_sensitive:
        password = request.data.get("password")
        if not isinstance(password, str) or not request.user.check_password(password):
            raise ApiError("password_required", "Saisissez votre mot de passe pour retirer cette protection.", 403)


@api_view(["GET"])
@permission_classes([Parent])
def status(request):
    return Response(services.status(request.user))


class StartSerializer(serializers.Serializer):
    purpose = serializers.ChoiceField(["enroll", "verify"])


@api_view(["POST"])
@permission_classes([Parent])
@throttle_classes([FaceThrottle])
def sessions(request):
    purpose = validated(StartSerializer, request.data)["purpose"]
    with transaction.atomic():
        item = services.start(request, purpose)
    return Response({"id": item.pk, "purpose": item.purpose, "expires_at": item.expires_at,
                     "steps": [{"name": n, "instruction": INSTRUCTIONS[n]} for n in item.challenges]},
                    status=201)


class FrameSerializer(serializers.Serializer):
    step = serializers.IntegerField(min_value=0, max_value=10)
    image = serializers.CharField(max_length=2_100_000)


@api_view(["POST"])
@permission_classes([Parent])
@throttle_classes([FaceThrottle])
def frames(request, session_id):
    data = validated(FrameSerializer, request.data)
    return Response(services.submit_frame(request, session_id, data["step"], data["image"]))


@api_view(["POST"])
@permission_classes([Parent])
def complete(request, session_id):
    return Response(services.complete(request, session_id))


@api_view(["DELETE", "POST"])
@permission_classes([Parent])
def template(request):
    require_password_if_protected(request)
    withdraw_consent(request.user, Consent.FACE)
    return Response(status=204)


class SettingsSerializer(serializers.Serializer):
    required = serializers.BooleanField()


@api_view(["POST"])
@permission_classes([Parent])
def settings_view(request):
    required = validated(SettingsSerializer, request.data)["required"]
    if required and not FaceTemplate.objects.filter(user=request.user).exists():
        raise conflict("face_not_enrolled", "Enregistrez d'abord votre visage.")
    if not required:
        require_password_if_protected(request)

    def operation():
        require_stepup(request, "face.settings", {"required": required})
        if required and not services.has_recent_check(request.auth):
            # Turning it on only after a successful check avoids locking oneself out.
            raise ApiError("face_check_required", "Réussissez d'abord une vérification du visage.", 403)
        request.user.face_required_for_sensitive = required
        request.user.save(update_fields=["face_required_for_sensitive"])
        record(request.user, "face.requirement", "privacy", meta={"required": required}, request=request)
        send(request.user, "security.settings_changed",
             params={"what": "face_required_on" if required else "face_required_off"})

    sensitive(operation, request)
    return Response(services.status(request.user))


class ExpressionSerializer(serializers.Serializer):
    image = serializers.CharField(max_length=2_100_000)


@api_view(["POST"])
@permission_classes([Parent])
@throttle_classes([FaceThrottle])
def expression(request):
    return Response(services.expression(request, validated(ExpressionSerializer, request.data)["image"]))
