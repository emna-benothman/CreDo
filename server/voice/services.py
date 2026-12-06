import base64
import binascii
from datetime import timedelta

from django.utils import timezone

from accounts.models import Consent
from accounts.services import has_consent
from assistant import amounts
from assistant.models import AssistantMessage
from assistant.templates import LANGUAGES, text
from assistant.text import normalise
from common.crypto import sha256_hex
from common.errors import ApiError, invalid, not_found
from voice import stt, tts
from voice.models import Transcription

MAX_BYTES = 1_500_000
MAX_SECONDS = 30
MAX_SPOKEN_CHARS = 900


def capabilities():
    return {language: {"recognition": stt.engine_for(language), "voice": tts.engine_for(language)}
            for language in LANGUAGES}


def transcribe(user, audio_b64, language):
    """The audio is held in memory for this request only."""
    if not has_consent(user, Consent.VOICE):
        raise ApiError("consent_required", "Acceptez d'abord la reconnaissance vocale.", 403)
    try:
        data = base64.b64decode(audio_b64, validate=True)
    except (binascii.Error, ValueError):
        raise invalid("Enregistrement illisible.", "audio")
    if not 200 < len(data) <= MAX_BYTES:
        raise invalid("Enregistrement vide ou trop long.", "audio")
    if stt.engine_for(language) is None:
        raise ApiError("voice_unavailable", "La reconnaissance vocale n'est pas disponible. Écrivez votre demande.", 503)
    try:
        samples = stt.decode(data)
    except ValueError:
        raise invalid("Enregistrement illisible.", "audio")
    except stt.SpeechUnavailable:
        raise ApiError("voice_unavailable", "La reconnaissance vocale a échoué. Écrivez votre demande.", 503)
    if len(samples) / stt.SAMPLE_RATE > MAX_SECONDS:
        raise invalid(f"{MAX_SECONDS} secondes au maximum.", "audio")
    try:
        heard = stt.recognise(data, samples, language)
    except stt.SpeechUnavailable:
        raise ApiError("voice_unavailable", "La reconnaissance vocale a échoué. Écrivez votre demande.", 503)
    band, warnings = rate(heard)
    item = Transcription.objects.create(user=user, language=language, engine=heard.engine, band=band,
                                        text_sha256=sha256_hex(normalise(heard.text)))
    return {"id": item.pk, "text": heard.text if band != "reject" else heard.text[:500], "band": band,
            "warnings": warnings, "engine": heard.engine, "language": language,
            "seconds": round(len(samples) / stt.SAMPLE_RATE, 1)}


def rate(heard):
    """(confidence band, warnings) shown to the user. A transcription containing money is
    always to be checked, however confident the recogniser is."""
    band, warnings = stt.confidence_band(heard), []
    if amounts.find(heard.text):
        band = "review" if band == "high" else band
        warnings.append("check_amount")
        if amounts.parse(heard.text).status != amounts.OK:
            warnings.append("ambiguous_amount")
    return band, warnings


def assess(user, transcription_id, sent_text):
    """What the server knows about a dictated message. Without a record, assume the worst
    that still lets the user act: the text counts as unchecked."""
    item = Transcription.objects.filter(pk=transcription_id, user=user).first() if transcription_id else None
    if item is None:
        return {"band": "review", "unchanged": True}
    return {"band": item.band, "unchanged": item.text_sha256 == sha256_hex(normalise(sent_text))}


def speak(user, language, message_id=None):
    """Only sentences written by the server can be synthesised: an answer, or the greeting."""
    if message_id:
        message = AssistantMessage.objects.filter(pk=message_id, user=user, role="assistant").first()
        if message is None:
            raise not_found()
        words, language = message.speech or message.text, message.language
    else:
        words = text("greeting", language, name=user.display_name)
    if len(words) > MAX_SPOKEN_CHARS:
        words = words[:MAX_SPOKEN_CHARS].rsplit(" ", 1)[0]
    try:
        speech = tts.synthesise(words, language)
    except tts.VoiceUnavailable:
        # The app then uses the phone's system voice, with approximate mouth movement.
        return {"audio_b64": None, "engine": None, "voice": None, "note": "system_voice", "text": words,
                "language": language}
    return {"audio_b64": base64.b64encode(speech.wav).decode(), "engine": speech.engine, "voice": speech.voice,
            "note": speech.note, "text": words, "language": language}


def purge():
    Transcription.objects.filter(created_at__lt=timezone.now() - timedelta(days=1)).delete()
