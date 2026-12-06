"""Speech recognition with pretrained models. Nothing is trained or fine-tuned here.

local: Whisper small on ONNX Runtime, on the CreDo server. French, English and Standard
       Arabic use OpenAI's weights; Tunisian Derja uses a published fine-tune of them.
groq:  Whisper large-v3 as an external service, when a key is configured.
"""
from dataclasses import dataclass

import numpy as np
from django.conf import settings

from voice import engines

SAMPLE_RATE = 16000
WHISPER_LANGUAGE = {"fr": "fr", "en": "en", "ar": "ar", "aeb": "ar"}
LOCAL_MODELS = {"fr": "whisper-small-onnx", "en": "whisper-small-onnx", "ar": "whisper-small-onnx",
                "aeb": "whisper-derja-onnx"}


class SpeechUnavailable(Exception):
    pass


@dataclass
class Heard:
    text: str
    avg_logprob: float
    no_speech_prob: float
    engine: str


def local_available(language):
    return (settings.MODEL_DIR / LOCAL_MODELS[language] / "decoder_model_merged.onnx").is_file()


def engine_for(language):
    wanted = settings.STT_ENGINE
    if wanted in ("auto", "local") and local_available(language):
        return "local"
    if wanted in ("auto", "groq") and settings.GROQ_API_KEY:
        return "groq"
    return None


def decode(data):
    """Any common container to 16 kHz mono samples."""
    try:
        answer, raw = engines.recognition.call({"op": "decode"}, data, timeout=settings.VOICE_TIMEOUT)
    except engines.EngineFailed as error:
        raise SpeechUnavailable(str(error)) from error
    if answer.get("unreadable"):
        raise ValueError("unreadable audio")
    return np.frombuffer(raw, dtype=np.float32)


def _local(samples, language):
    head = {"op": "recognise", "folder": str(settings.MODEL_DIR / LOCAL_MODELS[language]),
            "language": WHISPER_LANGUAGE[language], "threads": settings.STT_THREADS}
    try:
        answer, _ = engines.recognition.call(head, np.asarray(samples, dtype=np.float32).tobytes(),
                                             timeout=settings.VOICE_TIMEOUT)
    except engines.EngineFailed as error:
        raise SpeechUnavailable(str(error)) from error
    return Heard(answer["text"], answer["avg_logprob"], answer["no_speech_prob"], "local")


def _groq(data, language):
    from openai import OpenAI

    client = OpenAI(base_url="https://api.groq.com/openai/v1", api_key=settings.GROQ_API_KEY, timeout=20,
                    max_retries=0)
    try:
        result = client.audio.transcriptions.create(
            model="whisper-large-v3", file=("speech.wav", data), language=WHISPER_LANGUAGE[language],
            response_format="verbose_json", temperature=0)
    except Exception as error:
        raise SpeechUnavailable(type(error).__name__) from error
    segments = [s if isinstance(s, dict) else s.model_dump() for s in (getattr(result, "segments", None) or [])]
    if not segments:
        return Heard((result.text or "").strip(), -0.8, 0.0, "groq")
    return Heard(result.text.strip(), sum(s["avg_logprob"] for s in segments) / len(segments),
                 sum(s["no_speech_prob"] for s in segments) / len(segments), "groq")


def recognise(data, samples, language):
    engine = engine_for(language)
    if engine == "local":
        return _local(samples, language)
    if engine == "groq":
        return _groq(data, language)
    raise SpeechUnavailable("no speech recognition configured")


def confidence_band(heard):
    """Starting thresholds, not calibrated on CreDo users. Scores of different engines are
    not comparable, and a confident recogniser can still be wrong."""
    if not heard.text or heard.avg_logprob < -1.0 or heard.no_speech_prob > 0.6:
        return "reject"
    if heard.avg_logprob > -0.5 and heard.no_speech_prob < 0.3:
        return "high"
    return "review"
