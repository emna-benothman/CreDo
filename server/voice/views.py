"""The voice service's door into CreDo.

session:        the app asks for a short token and the address of the voice service.
internal/*:     only the voice service, which proves itself with the shared secret. They are
                on the same port as the API, so the secret is the only protection: keep it
                out of the app and out of version control (server/.env).
"""
import functools
import json
import urllib.parse

from django.conf import settings
from django.http import HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from accounts.models import Consent
from accounts.services import has_consent
from common.errors import ApiError
from voice import bridge, stt, tts

MAX_AUDIO_BYTES = 3_000_000
MAX_SECONDS = 30
MAX_SPEECH_CHARS = 900


class VoiceThrottle(UserRateThrottle):
    scope = "voice"


@api_view(["POST"])
@throttle_classes([VoiceThrottle])
def session(request):
    """A one-hour token for the voice service and the WebSocket address the phone should use."""
    if not bridge.available():
        raise ApiError("voice_unavailable", "Le service vocal n'est pas disponible sur ce serveur.", 503)
    # The service sends what the user says to an online language model: the user must have agreed.
    if not has_consent(request.user, Consent.CLOUD):
        raise ApiError("consent_required", "Acceptez d'abord l'assistant en ligne.", 403)
    host = urllib.parse.urlsplit("//" + request.get_host()).hostname or "localhost"
    url = settings.VOICE_SERVICE_PUBLIC_URL or f"ws://{host}:{settings.VOICE_SERVICE_PORT}/voice"
    return Response({"token": bridge.sign_token(request.user.pk), "url": url, "expires_in": 3600})


def internal(view):
    @csrf_exempt
    @functools.wraps(view)
    def wrapped(request, *args, **kwargs):
        given = request.headers.get("X-Voice-Secret") or request.headers.get("Authorization", "").removeprefix("Bearer ")
        if request.method != "POST" or not bridge.secret_is_valid(given):
            return JsonResponse({"error": "forbidden"}, status=403)
        try:
            return view(request, *args, **kwargs)
        except ApiError as error:
            return JsonResponse({"error": error.code, "message": error.message}, status=error.status)
    return wrapped


@internal
def repo(request):
    body = json.loads(request.body or b"{}")
    return JsonResponse(bridge.call(body.get("user_id"), body.get("op"), body.get("args")))


@internal
def transcriptions(request):
    """OpenAI-compatible /audio/transcriptions, answered by the local Whisper (ONNX) engine."""
    upload = request.FILES.get("file")
    if upload is None or not 200 < upload.size <= MAX_AUDIO_BYTES:
        return JsonResponse({"error": "bad_audio"}, status=400)
    language = request.POST.get("language") or ("aeb" if stt.local_available("aeb") else "ar")
    if language not in stt.LOCAL_MODELS:
        language = "ar"
    data = upload.read()
    try:
        samples = stt.decode(data)
        if len(samples) / stt.SAMPLE_RATE > MAX_SECONDS:
            return JsonResponse({"error": "audio_too_long"}, status=400)
        heard = stt.recognise(data, samples, language)
    except ValueError:
        return JsonResponse({"error": "bad_audio"}, status=400)
    except stt.SpeechUnavailable:
        return JsonResponse({"error": "stt_unavailable"}, status=503)
    silent = stt.confidence_band(heard) == "reject" and heard.no_speech_prob > 0.6
    return JsonResponse({"text": "" if silent else heard.text, "language": language, "engine": heard.engine,
                         "segments": [{"avg_logprob": heard.avg_logprob, "no_speech_prob": heard.no_speech_prob}]})


@internal
def speech(request):
    """OpenAI-compatible /audio/speech: the free local voice, used when no better voice is available."""
    body = json.loads(request.body or b"{}")
    words = str(body.get("input", "")).strip()[:MAX_SPEECH_CHARS]
    if not words:
        return JsonResponse({"error": "empty"}, status=400)
    try:
        spoken = tts.synthesise(words, "aeb")
    except tts.VoiceUnavailable:
        return JsonResponse({"error": "tts_unavailable"}, status=503)
    return HttpResponse(spoken.wav, content_type="audio/wav")
