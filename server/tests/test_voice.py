"""The voice service's door into CreDo (bridge), avatar snapshot and stage. The language model
and the voices live in api/ and are tested there; here: what the service may ask, and that it
can never move money."""
import base64
import hashlib
import hmac
import io
import json
import wave

import numpy as np
import pytest
from django.conf import settings as django_settings
from PIL import Image

from tests.helpers import balance, new_key, send_money, topup
from voice import bridge, engines, stt, tts

SECRET = "s" * 40


def wav_bytes(seconds=1.0, rate=16000):
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(np.zeros(int(seconds * rate), dtype=np.int16).tobytes())
    return buffer.getvalue()


@pytest.fixture
def family(parent, teen, settings, monkeypatch):
    settings.VOICE_SERVICE_SECRET = SECRET
    monkeypatch.setattr(bridge, "service_up", lambda: True)
    parent.post("/consents", {"purpose": "assistant_cloud"})
    topup(parent, 100_000)
    send_money(parent, teen, 30_000)
    return parent, teen


def ask(client, user, op, args=None, secret=SECRET):
    """What the voice service sends: the shared secret, the user it already authenticated, an operation."""
    return client.post("/api/v1/internal/voice/repo", json.dumps({"user_id": user.user["id"], "op": op, "args": args or {}}),
                       content_type="application/json", HTTP_X_VOICE_SECRET=secret)


def test_the_app_gets_a_token_the_service_can_verify(family):
    parent, _ = family
    data = parent.post("/voice/session").json()
    payload, signature = data["token"].split(".")
    expected = base64.urlsafe_b64encode(hmac.new(SECRET.encode(), payload.encode(), hashlib.sha256).digest()).rstrip(b"=")
    assert signature == expected.decode()
    padded = payload + "=" * (-len(payload) % 4)
    assert json.loads(base64.urlsafe_b64decode(padded))["sub"] == parent.user["id"]
    assert data["url"].endswith(":3000/voice")


def test_voice_is_off_without_a_secret_or_a_running_service(parent, settings, monkeypatch):
    monkeypatch.setattr(bridge, "service_up", lambda: True)
    settings.VOICE_SERVICE_SECRET = ""
    assert parent.post("/voice/session").status_code == 503
    assert parent.get("/assistant/status").json()["voice_service"] is False
    settings.VOICE_SERVICE_SECRET = SECRET
    monkeypatch.setattr(bridge, "service_up", lambda: False)
    assert parent.post("/voice/session").status_code == 503
    assert parent.get("/assistant/status").json()["voice_service"] is False


def test_no_token_before_the_user_accepts_the_online_assistant(parent, settings, monkeypatch):
    monkeypatch.setattr(bridge, "service_up", lambda: True)
    settings.VOICE_SERVICE_SECRET = SECRET
    refused = parent.post("/voice/session")
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "consent_required"
    parent.post("/consents", {"purpose": "assistant_cloud"})
    assert parent.post("/voice/session").status_code == 200


def test_only_the_voice_service_can_use_the_internal_door(family, client):
    parent, _ = family
    assert ask(client, parent, "balance", secret="wrong").status_code == 403
    assert ask(client, parent, "balance", secret="").status_code == 403
    assert client.get("/api/v1/internal/voice/repo", HTTP_X_VOICE_SECRET=SECRET).status_code == 403
    assert ask(client, parent, "balance").json() == {"millimes": 70_000}


def test_the_service_reads_what_the_screens_show(family, client):
    parent, teen = family
    assert ask(client, teen, "balance").json() == {"millimes": 30_000}
    assert ask(client, parent, "balance", {"subject": teen.user["id"]}).json() == {"millimes": 30_000}
    assert ask(client, parent, "transactions", {"limit": 3}).json()["items"][0]["direction"] == "out"
    names = ask(client, parent, "contact_names").json()["items"]
    assert names == [teen.user["display_name"]]
    found = ask(client, parent, "contacts", {"query": teen.user["display_name"].lower()}).json()["items"]
    assert [c["id"] for c in found] == [teen.user["id"]]
    assert ask(client, teen, "account_kind").json() == {"value": "child"}
    assert ask(client, parent, "children").json()["items"][0]["displayName"] == teen.user["display_name"]


def test_a_teenager_cannot_read_a_parent_or_a_stranger(family, stranger, client):
    parent, teen = family
    assert ask(client, teen, "balance", {"subject": parent.user["id"]}).status_code == 403
    assert ask(client, parent, "balance", {"subject": stranger.user["id"]}).status_code == 404


def test_a_prepared_transfer_moves_nothing_and_needs_a_retyped_amount(family, client):
    parent, teen = family
    made = ask(client, parent, "create_pending", {
        "type": "TRANSFER", "recipientId": teen.user["id"], "amountMillimes": 10_000, "source": "voice",
        "language": "aeb"}).json()
    proposal = made["proposal"]
    assert balance(teen) == 30_000 and balance(parent) == 70_000
    assert proposal["requires_retype"] is True and "dictated" in proposal["warnings"]
    assert ask(client, parent, "get_pending", {"id": made["id"]}).json() == {"found": True, "status": "pending"}
    epoch = ask(client, parent, "op_epoch").json()["value"]
    path = f"/assistant/actions/{made['id']}/confirm"
    proof = lambda: parent.stepup(proposal["stepup"]["action"], proposal["stepup"]["params"])  # noqa: E731
    wrong = parent.post(path, {"stepup": proof()}, key=new_key())
    assert wrong.status_code == 400 and balance(teen) == 30_000
    done = parent.post(path, {"retyped_millimes": 10_000, "stepup": proof()}, key=new_key())
    assert done.status_code == 201 and balance(teen) == 40_000
    assert ask(client, parent, "get_pending", {"id": made["id"]}).json()["status"] == "confirmed"
    assert ask(client, parent, "op_epoch").json()["value"] != epoch


def test_a_new_proposal_replaces_the_old_one_and_cancel_works(family, client):
    parent, teen = family
    args = {"type": "TRANSFER", "recipientId": teen.user["id"], "amountMillimes": 5_000, "source": "text"}
    first = ask(client, parent, "create_pending", args).json()
    second = ask(client, parent, "create_pending", args).json()
    assert ask(client, parent, "get_pending", {"id": first["id"]}).json()["status"] == "cancelled"
    assert ask(client, parent, "cancel_pending").json() == {"count": 1}
    assert ask(client, parent, "get_pending", {"id": second["id"]}).json()["status"] == "cancelled"
    assert parent.post(f"/assistant/actions/{second['id']}/confirm", {}, key=new_key()).status_code == 409


def test_refused_requests_say_why_instead_of_failing(family, client):
    parent, teen = family
    broke = ask(client, parent, "create_pending", {"type": "TRANSFER", "recipientId": teen.user["id"],
                                                   "amountMillimes": 900_000}).json()
    assert broke == {"refused": "insufficient"}
    unfreeze = ask(client, parent, "create_pending", {"type": "CHILD_FREEZE", "recipientId": teen.user["id"],
                                                      "details": {"kind": "freeze", "frozen": False}}).json()
    assert unfreeze == {"refused": "unfreeze_only_in_the_app"}
    weekly = ask(client, parent, "create_pending", {"type": "CHILD_LIMIT", "recipientId": teen.user["id"],
                                                    "details": {"kind": "limit", "period": "weekly",
                                                                "limitMillimes": 5_000}}).json()
    assert "refused" in weekly
    assert ask(client, parent, "no_such_operation").status_code == 404


def test_the_local_speech_endpoints_only_answer_the_service(family, client, settings):
    settings.TTS_ENGINE = "none"
    assert client.post("/api/v1/internal/voice/v1/audio/speech", json.dumps({"input": "ahla"}),
                       content_type="application/json").status_code == 403
    refused = client.post("/api/v1/internal/voice/v1/audio/speech", json.dumps({"input": "ahla"}),
                          content_type="application/json", HTTP_X_VOICE_SECRET=SECRET)
    assert refused.status_code == 503
    bad = client.post("/api/v1/internal/voice/v1/audio/transcriptions", {"file": io.BytesIO(b"x" * 10)},
                      HTTP_X_VOICE_SECRET=SECRET)
    assert bad.status_code == 400


def test_the_old_voice_endpoints_are_gone(family):
    parent, _ = family
    assert parent.post("/voice/transcriptions", {"audio": "AAAA", "language": "fr"}).status_code == 404
    assert parent.post("/voice/speech", {"language": "fr"}).status_code == 404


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
def test_synthesised_french_command_is_recognised_end_to_end():
    speech = tts.synthesise("Quel est mon solde ?", "fr")
    assert speech.engine == "piper" and speech.wav[:4] == b"RIFF"
    samples = stt.decode(speech.wav)
    assert "solde" in stt.recognise(speech.wav, samples, "fr").text.lower()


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


def test_a_failed_engine_is_reported_not_raised(family, client, monkeypatch):
    def stuck(*args, **kwargs):
        raise engines.EngineFailed("timed out")

    monkeypatch.setattr(engines.synthesis, "call", stuck)
    monkeypatch.setattr(engines.recognition, "call", stuck)
    monkeypatch.setattr(tts, "engine_for", lambda language: "piper")
    spoken = client.post("/api/v1/internal/voice/v1/audio/speech", json.dumps({"input": "ahla"}),
                         content_type="application/json", HTTP_X_VOICE_SECRET=SECRET)
    assert spoken.status_code == 503
    heard = client.post("/api/v1/internal/voice/v1/audio/transcriptions",
                        {"file": io.BytesIO(wav_bytes())}, HTTP_X_VOICE_SECRET=SECRET)
    assert heard.status_code == 503
    assert balance(family[0]) == 70_000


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
