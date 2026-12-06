"""Voice input and output, avatar snapshot and stage. Recognition is scripted here; the real
models are exercised by the smoke tests at the end (skipped when not downloaded) and measured
by manage.py eval_voice."""
import base64
import io
import wave

import numpy as np
import pytest
from django.conf import settings as django_settings
from PIL import Image

from assistant.amounts import parse
from tests.helpers import balance, new_key, send_money, topup
from voice import engines, stt, tts
from voice.models import Transcription


def wav_bytes(seconds=1.0, rate=16000):
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(np.zeros(int(seconds * rate), dtype=np.int16).tobytes())
    return buffer.getvalue()


def audio(seconds=1.0):
    return base64.b64encode(wav_bytes(seconds)).decode()


@pytest.fixture
def family(parent, teen):
    topup(parent, 100_000)
    send_money(parent, teen, 30_000)
    parent.post("/consents", {"purpose": "voice_processing"})
    return parent, teen


def hears(monkeypatch, text, logprob=-0.2, silence=0.01):
    monkeypatch.setattr(stt, "engine_for", lambda language: "local")
    monkeypatch.setattr(stt, "recognise", lambda data, samples, language: stt.Heard(text, logprob, silence, "local"))


def dictate(phone, language="fr", seconds=1.0):
    return phone.post("/voice/transcriptions", {"audio": audio(seconds), "language": language})


def say(phone, text, heard):
    return phone.post("/assistant/messages", {"text": text, "source": "voice", "transcription_id": heard["id"]}).json()


def test_voice_needs_consent(parent):
    response = dictate(parent)
    assert response.status_code == 403 and response.json()["error"]["code"] == "consent_required"


@pytest.mark.parametrize("logprob,silence,text,band", [
    (-0.2, 0.01, "bonjour", "high"), (-0.2, 0.01, "envoie 10 dinars à Adam", "review"),
    (-0.7, 0.01, "bonjour", "review"), (-1.4, 0.01, "bonjour", "reject"), (-0.2, 0.9, "merci", "reject"),
    (-0.2, 0.01, "", "reject")])
def test_confidence_bands(family, monkeypatch, logprob, silence, text, band):
    hears(monkeypatch, text, logprob, silence)
    assert dictate(family[0]).json()["band"] == band


def test_nothing_of_the_recording_or_its_words_is_stored(family, monkeypatch):
    hears(monkeypatch, "envoie 10 dinars à Adam")
    dictate(family[0])
    row = Transcription.objects.values().get()
    assert "Adam" not in repr(row) and "dinar" not in repr(row)


def test_rejected_transcription_prepares_nothing(family, monkeypatch):
    parent, _ = family
    hears(monkeypatch, "envoie 50 dinars à Adam", logprob=-1.5)
    heard = dictate(parent).json()
    reply = say(parent, heard["text"], heard)
    assert reply["proposal"] is None and "incertaine" in reply["text"]


def test_dictated_amount_must_be_typed_again_to_confirm(family, monkeypatch):
    parent, teen = family
    hears(monkeypatch, "envoie 10 dinars à Adam")
    heard = dictate(parent).json()
    proposal = say(parent, heard["text"], heard)["proposal"]
    assert proposal["requires_retype"] is True and "dictated" in proposal["warnings"]
    proof = lambda: parent.stepup(proposal["stepup"]["action"], proposal["stepup"]["params"])  # noqa: E731
    path = f"/assistant/actions/{proposal['id']}/confirm"
    for body in ({}, {"retyped_millimes": 100_000}):
        refused = parent.post(path, {**body, "stepup": proof()}, key=new_key())
        assert refused.status_code == 400 and refused.json()["error"]["code"] == "amount_mismatch"
    assert balance(teen) == 30_000
    done = parent.post(path, {"retyped_millimes": 10_000, "stepup": proof()}, key=new_key())
    assert done.status_code == 201 and balance(teen) == 40_000


def test_corrected_text_is_treated_as_typed(family, monkeypatch):
    parent, _ = family
    hears(monkeypatch, "envoie 100 dinars à Adam", logprob=-1.5)  # misheard and uncertain
    heard = dictate(parent).json()
    proposal = say(parent, "envoie 10 dinars à Adam", heard)["proposal"]
    assert proposal["amount_millimes"] == 10_000 and proposal["requires_retype"] is False


def test_voice_without_a_record_is_never_trusted(family):
    parent, _ = family
    reply = parent.post("/assistant/messages", {"text": "envoie 10 dinars à Adam", "source": "voice"}).json()
    assert reply["proposal"]["requires_retype"] is True


def test_bad_and_long_recordings_are_refused(family, monkeypatch):
    parent, _ = family
    hears(monkeypatch, "bonjour")
    assert parent.post("/voice/transcriptions", {"audio": "pas-du-base64!", "language": "fr"}).status_code == 400
    garbage = base64.b64encode(b"x" * 4000).decode()
    assert parent.post("/voice/transcriptions", {"audio": garbage, "language": "fr"}).status_code == 400
    assert dictate(parent, seconds=31).status_code == 400


def test_unavailable_recognition_says_so(family, settings):
    settings.STT_ENGINE = "none"
    response = dictate(family[0])
    assert response.status_code == 503 and response.json()["error"]["code"] == "voice_unavailable"


def test_speech_only_for_the_users_own_answers(family, stranger, settings):
    parent, _ = family
    settings.TTS_ENGINE = "none"
    reply = parent.post("/assistant/messages", {"text": "Quel est mon solde ?"}).json()
    spoken = parent.post("/voice/speech", {"message_id": reply["message_id"], "language": "fr"}).json()
    assert spoken["audio_b64"] is None and spoken["note"] == "system_voice"
    assert "70 dinars" in spoken["text"]
    assert stranger.post("/voice/speech", {"message_id": reply["message_id"]}).status_code == 404
    assert "text" not in {"said": 1}
    free = parent.post("/voice/speech", {"text": "Dis n'importe quoi", "language": "fr"}).json()
    assert "n'importe quoi" not in free["text"], "the client cannot choose the words"


def snapshot_url(size=192, kind="JPEG"):
    buffer = io.BytesIO()
    Image.new("RGB", (size, size), "#14487A").save(buffer, kind)
    return "data:image/jpeg;base64," + base64.b64encode(buffer.getvalue()).decode()


def test_avatar_snapshot_is_validated_and_follows_the_appearance(family):
    parent, teen = family
    assert teen.put("/avatar/snapshot", {"image": snapshot_url()}).status_code == 409
    look = {k: v for k, v in teen.get("/avatar").json().items() if k not in ("saved", "snapshot")}
    teen.put("/avatar", look)
    assert teen.put("/avatar/snapshot", {"image": snapshot_url()}).status_code == 200
    for bad in (snapshot_url(64), snapshot_url(kind="PNG"), "data:image/svg+xml;base64,PHN2Zy8+",
                "https://example.com/a.jpg"):
        assert teen.put("/avatar/snapshot", {"image": bad}).status_code == 400, bad[:40]
    member = next(m for m in parent.get("/family").json()["members"] if m["role"] == "teen")
    assert member["avatar"]["snapshot"].startswith("data:image/jpeg")
    teen.put("/avatar", {**look, "glasses": "round"})
    assert teen.get("/avatar").json()["snapshot"] is None


def test_stage_page_loads_only_local_code(client):
    page = client.get("/avatar/stage")
    html = page.content.decode()
    assert page.status_code == 200 and "speak_audio" in html and "https://" not in html


# --- real pretrained models, when downloaded --------------------------------------------

needs_voices = pytest.mark.skipif(
    not all((django_settings.MODEL_DIR / "piper" / f"{v}.onnx").is_file() for v in tts.PIPER_VOICES.values())
    or not stt.local_available("fr"), reason="run scripts/fetch_models.py speech")


@needs_voices
def test_synthesised_french_command_is_recognised_end_to_end(family):
    parent, _ = family
    speech = tts.synthesise("Quel est mon solde ?", "fr")
    assert speech.engine == "piper" and speech.wav[:4] == b"RIFF"
    heard = parent.post("/voice/transcriptions", {"audio": base64.b64encode(speech.wav).decode(), "language": "fr"})
    assert heard.status_code == 201, heard.json()
    assert "solde" in heard.json()["text"].lower()


@needs_voices
def test_a_spoken_amount_is_right_or_asked_never_changed(family):
    """Recognition does fail on some sentences (see the measured results). The property that
    must hold is that a misheard sentence never turns into another amount."""
    parent, _ = family
    for sentence in ("Envoie vingt dinars à Adam.", "Je veux envoyer vingt dinars à mon fils."):
        speech = tts.synthesise(sentence, "fr")
        heard = parent.post("/voice/transcriptions",
                            {"audio": base64.b64encode(speech.wav).decode(), "language": "fr"}).json()
        assert parse(heard["text"]).millimes in (20_000, None), heard["text"]


@needs_voices
def test_a_very_quiet_recording_is_still_heard_and_noise_is_not_trusted():
    # Regression: quiet but real recordings were once discarded as silence.
    samples = stt.decode(tts.synthesise("Quel est mon solde ?", "fr").wav)
    quiet = stt.recognise(b"", samples * (0.004 / np.abs(samples).max()), "fr")
    assert "solde" in quiet.text.lower()
    noise = np.random.default_rng(1).standard_normal(48000).astype(np.float32) * 0.002
    assert stt.confidence_band(stt.recognise(b"", noise, "fr")) != "high"


# --- the speech engines cannot take the server down ---------------------------------

def test_a_stalled_or_crashed_engine_is_replaced():
    worker = engines.Worker("test")
    try:
        first = worker.call({"op": "test_ping"})[0]["pid"]
        with pytest.raises(engines.EngineFailed, match="timed out"):
            worker.call({"op": "test_stall", "seconds": 60}, timeout=2)
        second = worker.call({"op": "test_ping"})[0]["pid"]
        assert second != first
        with pytest.raises(engines.EngineFailed, match="crashed"):
            worker.call({"op": "test_crash"})
        assert worker.call({"op": "test_ping"})[0]["pid"] != second
        with pytest.raises(engines.EngineFailed):
            worker.call({"op": "no_such_operation"})
    finally:
        worker.stop()


def test_a_failed_voice_falls_back_and_a_failed_recogniser_says_so(family, monkeypatch):
    parent, _ = family

    def stuck(*args, **kwargs):
        raise engines.EngineFailed("timed out")

    monkeypatch.setattr(engines.synthesis, "call", stuck)
    monkeypatch.setattr(engines.recognition, "call", stuck)
    monkeypatch.setattr(stt, "engine_for", lambda language: "local")
    monkeypatch.setattr(tts, "engine_for", lambda language: "piper")
    spoken = parent.post("/voice/speech", {"language": "fr"})
    assert spoken.status_code == 200 and spoken.json()["note"] == "system_voice"
    heard = dictate(parent)
    assert heard.status_code == 503 and heard.json()["error"]["code"] == "voice_unavailable"
    assert balance(parent) == 70_000


def test_the_3d_page_can_report_what_happened_and_the_log_stays_small(client, settings, tmp_path):
    settings.AVATAR_LOG = tmp_path / "stage.log"
    sent = client.post("/api/v1/avatar/diagnostics", {"event": "failed:load_failed", "detail": "first second"},
                       content_type="application/json", HTTP_USER_AGENT="iPhone test")
    assert sent.status_code == 204
    line = settings.AVATAR_LOG.read_text(encoding="utf-8")
    assert "failed:load_failed" in line and "iPhone test" in line and len(line.splitlines()) == 1
    settings.AVATAR_LOG.write_text("a" * 300_000, encoding="utf-8")
    client.post("/api/v1/avatar/diagnostics", {"event": "boot"}, content_type="application/json")
    assert settings.AVATAR_LOG.stat().st_size < 150_000
    assert client.post("/api/v1/avatar/diagnostics", {"event": "e" * 200},
                       content_type="application/json").status_code == 400
