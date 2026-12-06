"""Speech synthesis. The audio produced here is the audio the avatar plays and lip syncs.

piper: pretrained voices run on the CreDo server (GPL-3.0 engine, see the notices).
azure: optional external service with Tunisian voices, when a key is configured.
Neither: the phone's own system voice is used and the mouth movement is only approximate.
"""
import urllib.error
import urllib.request
from dataclasses import dataclass
from xml.sax.saxutils import escape

from django.conf import settings

from voice import engines

PIPER_VOICES = {"fr": "fr_FR-siwis-medium", "en": "en_US-ljspeech-medium", "ar": "ar_JO-clartts-medium",
                "aeb": "ar_JO-clartts-medium"}
AZURE_VOICES = {"fr": ("fr-FR", "fr-FR-DeniseNeural"), "en": ("en-US", "en-US-JennyNeural"),
                "ar": ("ar-SA", "ar-SA-ZariyahNeural"), "aeb": ("ar-TN", "ar-TN-ReemNeural")}
NOTES = {
    # There is no freely licensed Tunisian voice: a Standard Arabic one reads the Derja text.
    ("piper", "aeb"): "derja_read_by_standard_arabic_voice",
    ("piper", "ar"): "male_classical_arabic_voice",
}


class VoiceUnavailable(Exception):
    pass


@dataclass
class Speech:
    wav: bytes
    engine: str
    voice: str
    note: str | None


def _piper_path(language):
    return settings.MODEL_DIR / "piper" / f"{PIPER_VOICES[language]}.onnx"


def engine_for(language):
    wanted = settings.TTS_ENGINE
    if wanted in ("auto", "azure") and settings.AZURE_SPEECH_KEY and settings.AZURE_SPEECH_REGION:
        return "azure"
    if wanted in ("auto", "piper") and _piper_path(language).is_file():
        return "piper"
    return None


def _piper(text, language):
    try:
        _, wav = engines.synthesis.call({"op": "speak", "model": str(_piper_path(language)), "text": text},
                                        timeout=settings.VOICE_TIMEOUT)
    except engines.EngineFailed as error:
        raise VoiceUnavailable(str(error)) from error
    return wav


def _azure(text, language):
    locale, voice = AZURE_VOICES[language]
    body = (f"<speak version='1.0' xml:lang='{locale}'><voice name='{voice}'>{escape(text)}</voice></speak>")
    request = urllib.request.Request(
        f"https://{settings.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1",
        data=body.encode(), headers={
            "Ocp-Apim-Subscription-Key": settings.AZURE_SPEECH_KEY, "Content-Type": "application/ssml+xml",
            "X-Microsoft-OutputFormat": "riff-24khz-16bit-mono-pcm", "User-Agent": "credo-demo"})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return response.read(), voice
    except (urllib.error.URLError, OSError) as error:
        raise VoiceUnavailable(type(error).__name__) from error


def synthesise(text, language):
    engine = engine_for(language)
    if engine == "azure":
        try:
            wav, voice = _azure(text, language)
            return Speech(wav, "azure", voice, None)
        except VoiceUnavailable:
            if not _piper_path(language).is_file():
                raise
            engine = "piper"
    if engine == "piper":
        return Speech(_piper(text, language), "piper", PIPER_VOICES[language], NOTES.get(("piper", language)))
    raise VoiceUnavailable("no speech synthesis configured")
