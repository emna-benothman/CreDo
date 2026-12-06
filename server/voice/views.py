from rest_framework import serializers
from rest_framework.decorators import api_view, parser_classes, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from assistant.templates import LANGUAGES
from common.fields import validated
from voice import services


class VoiceThrottle(UserRateThrottle):
    scope = "voice"


class TranscribeSerializer(serializers.Serializer):
    audio = serializers.CharField(max_length=2_100_000, trim_whitespace=False)
    language = serializers.ChoiceField(LANGUAGES)


@api_view(["POST"])
@throttle_classes([VoiceThrottle])
def transcriptions(request):
    data = validated(TranscribeSerializer, request.data)
    return Response(services.transcribe(request.user, data["audio"], data["language"]), status=201)


class SpeechSerializer(serializers.Serializer):
    language = serializers.ChoiceField(LANGUAGES, default="fr")
    message_id = serializers.UUIDField(required=False, allow_null=True, default=None)


@api_view(["POST"])
@throttle_classes([VoiceThrottle])
def speech(request):
    data = validated(SpeechSerializer, request.data)
    return Response(services.speak(request.user, data["language"], data["message_id"]))
