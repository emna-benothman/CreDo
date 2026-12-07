import base64
import binascii
import json

from django.db import transaction
from django.http import JsonResponse
from rest_framework import serializers
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from common.errors import ApiError
from common.fields import validated
from voice.views import internal
from voiceid import services


class VoiceIdThrottle(UserRateThrottle):
    scope = "voiceid"


def audio_of(text):
    try:
        return base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError):
        raise ApiError("validation_error", "Enregistrement illisible.", 400, "audio")


@api_view(["GET", "DELETE"])
def status(request):
    """GET: where enrolment stands. DELETE (with the password): remove the voice profile. Never the profile itself."""
    if request.method == "DELETE":
        services.remove(request, request.data.get("password"))
        return Response(status=204)
    return Response(services.status(request.user))


class StartSerializer(serializers.Serializer):
    password = serializers.CharField(required=False, allow_blank=True, max_length=200)


@api_view(["POST"])
@throttle_classes([VoiceIdThrottle])
def enrollments(request):
    data = validated(StartSerializer, request.data)
    with transaction.atomic():
        item = services.start(request, data.get("password"))
    return Response({"id": item.pk, "expires_at": item.expires_at,
                     "sentences": [{"index": i, "text": t} for i, t in enumerate(item.prompts)]}, status=201)


class SampleSerializer(serializers.Serializer):
    index = serializers.IntegerField(min_value=0, max_value=9)
    audio = serializers.CharField(max_length=4_200_000)


@api_view(["POST"])
@throttle_classes([VoiceIdThrottle])
def samples(request, enrollment_id):
    data = validated(SampleSerializer, request.data)
    return Response(services.submit_sample(request, enrollment_id, data["index"], audio_of(data["audio"])))


@api_view(["POST"])
@throttle_classes([VoiceIdThrottle])
def complete(request, enrollment_id):
    return Response(services.complete(request, enrollment_id))


@internal
def verify(request):
    """Only the voice service, with the shared secret. The account is the one the service authenticated
    from the phone's token; the recording is checked against that account's voice and no other."""
    body = json.loads(request.body or b"{}")
    audio = audio_of(body.get("audio") or "")
    return JsonResponse(services.verify(body.get("user_id"), audio))
