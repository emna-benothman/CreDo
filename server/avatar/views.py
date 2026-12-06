from rest_framework import serializers
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from accounts.permissions import Parent
from avatar import catalog, services
from common.fields import validated
from face.views import FaceThrottle

AppearanceSerializer = type("AppearanceSerializer", (serializers.Serializer,), {
    **{key: serializers.ChoiceField(values) for key, values in catalog.ALLOWED.items()},
    "method": serializers.ChoiceField(["manual", "selfie"], required=False, default="manual")})


@api_view(["GET"])
def options(request):
    return Response(catalog.catalog())


class DiagnosticsThrottle(AnonRateThrottle):
    scope = "diagnostics"


class DiagnosticsSerializer(serializers.Serializer):
    event = serializers.CharField(max_length=40)
    detail = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")


@api_view(["POST"])
@authentication_classes([])
@permission_classes([])
@throttle_classes([DiagnosticsThrottle])
def diagnostics(request):
    """The 3D page holds no token, so this is open: it only appends short lines to a capped log."""
    data = validated(DiagnosticsSerializer, request.data)
    services.log_stage(data["event"], data["detail"], request.headers.get("User-Agent", ""))
    return Response(status=204)


class SnapshotSerializer(serializers.Serializer):
    image = serializers.CharField(max_length=130_000)


@api_view(["PUT", "POST"])
def snapshot(request):
    return Response(services.save_snapshot(request.user, validated(SnapshotSerializer, request.data)["image"]))


class SelfieSerializer(serializers.Serializer):
    image = serializers.CharField(max_length=2_100_000)
    base = serializers.ChoiceField(catalog.ALLOWED["base"])


@api_view(["POST"])
@permission_classes([Parent])
@throttle_classes([FaceThrottle])
def from_selfie(request):
    """A starting avatar from one photo (adults, with the face consent). Nothing is saved or kept."""
    data = validated(SelfieSerializer, request.data)
    return Response(services.suggest_from_selfie(request, data["image"], data["base"]))


@api_view(["GET", "PUT", "DELETE"])
def avatar(request):
    if request.method == "PUT":
        data = dict(validated(AppearanceSerializer, request.data))
        return Response(services.save(request.user, data, data.pop("method")))
    if request.method == "DELETE":
        request.user.avatar.delete() if hasattr(request.user, "avatar") else None
        return Response(status=204)
    return Response(services.appearance_of(request.user))
