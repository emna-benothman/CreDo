"""Speaker verification with the real model and real recordings of ten different people
(scripts/e2e/fetch_voice_corpus.py). Nothing here is mocked except where a test says an engine fails."""
import base64
import glob
import io
import json
import os
import wave

import av
import numpy as np
import pytest
from django.conf import settings as django_settings

from tests import helpers
from voice import engines
from voiceid import services
from voiceid.models import VoiceCheck, VoiceEnrollment, VoiceProfile

SECRET = "s" * 40
OWNER = "2428"  # the speaker whose voice is enrolled in most tests
CORPUS = os.path.join(os.path.dirname(__file__), "_assets", "voices")

pytestmark = pytest.mark.skipif(
    not django_settings.VOICEID_MODEL.is_file() or not glob.glob(os.path.join(CORPUS, "*", "*.wav")),
    reason="needs scripts/fetch_models.py speaker and scripts/e2e/fetch_voice_corpus.py")


def clips(speaker):
    """Utterances of 3 to 15 seconds, as the phone's recorder (20 s at most) would produce them."""
    found = [open(f, "rb").read() for f in sorted(glob.glob(os.path.join(CORPUS, speaker, "*.wav")))]
    return [c for c in found if 130_000 < len(c) < 560_000]


def as_m4a(wav_bytes):
    """What a phone sends: AAC in an MP4 container."""
    with wave.open(io.BytesIO(wav_bytes)) as source:
        pcm = np.frombuffer(source.readframes(source.getnframes()), dtype=np.int16)
    out = io.BytesIO()
    with av.open(out, mode="w", format="mp4") as container:
        stream = container.add_stream("aac", rate=16000)
        stream.bit_rate = 64000
        frame = av.AudioFrame.from_ndarray(pcm.reshape(1, -1), format="s16", layout="mono")
        frame.sample_rate = 16000
        for packet in stream.encode(frame):
            container.mux(packet)
        for packet in stream.encode(None):
            container.mux(packet)
    return out.getvalue()


def b64(data):
    return base64.b64encode(data).decode()


def enroll(phone, speaker, password=None, files=None):
    phone.post("/consents", {"purpose": "speaker_profile"})
    body = {"password": password} if password else {}
    started = phone.post("/voice/id/enrollments", body)
    assert started.status_code == 201, started.content
    enrollment = started.json()
    for i, audio in enumerate((files or clips(speaker))[: len(enrollment["sentences"])]):
        r = phone.post(f"/voice/id/enrollments/{enrollment['id']}/samples", {"index": i, "audio": b64(audio)})
        assert r.status_code == 200 and r.json()["accepted"], r.content
    return phone.post(f"/voice/id/enrollments/{enrollment['id']}/complete")


def check(client, user, audio, secret=SECRET):
    """What the voice service asks before it lets anything near speech recognition or the language model."""
    return client.post("/api/v1/internal/voice/id/verify", json.dumps({"user_id": user.user["id"], "audio": b64(audio)}),
                       content_type="application/json", HTTP_X_VOICE_SECRET=secret)


@pytest.fixture(autouse=True)
def secret(settings):
    settings.VOICE_SERVICE_SECRET = SECRET


@pytest.fixture
def owner(parent):
    assert enroll(parent, OWNER).status_code == 200
    return parent


def decision(owner, audio):
    return check(owner.client, owner, audio).json()


# --- enrolment ---------------------------------------------------------------------------------

def test_enrolment_from_real_recordings_stores_an_encrypted_profile_and_no_audio(parent):
    assert parent.get("/voice/id").json()["enrolled"] is False
    assert parent.get("/me").json()["voice_enrolled"] is False
    done = enroll(parent, OWNER)
    assert done.status_code == 200 and done.json()["enrolled"] is True
    assert parent.get("/me").json()["voice_enrolled"] is True
    profile = VoiceProfile.objects.get()
    blob = bytes(profile.ciphertext)
    assert blob.startswith(b"gAAAA")  # a Fernet token, not raw numbers
    assert VoiceEnrollment.objects.get().vectors_cipher is None  # the working vectors are erased
    payload = json.dumps(parent.get("/voice/id").json())
    assert "embedding" not in payload and "ciphertext" not in payload


def test_enrolment_needs_consent_and_the_model(parent, monkeypatch):
    assert parent.post("/voice/id/enrollments", {}).json()["error"]["code"] == "consent_required"
    parent.post("/consents", {"purpose": "speaker_profile"})
    monkeypatch.setattr(django_settings, "VOICEID_MODEL", django_settings.VOICEID_MODEL.with_name("absent.onnx"))
    assert parent.post("/voice/id/enrollments", {}).status_code == 503


def test_enrolment_refuses_poor_recordings_and_lets_the_user_repeat(parent):
    parent.post("/consents", {"purpose": "speaker_profile"})
    e = parent.post("/voice/id/enrollments", {}).json()
    url = f"/voice/id/enrollments/{e['id']}/samples"
    silence = io.BytesIO()
    with wave.open(silence, "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(16000)
        w.writeframes(np.zeros(32000, dtype=np.int16).tobytes())
    short = clips(OWNER)[0][:16000]  # half a second of audio
    for bad, reason in ((silence.getvalue(), "too_short"), (short, "too_short"), (b"not audio at all" * 100, "unreadable")):
        r = parent.post(url, {"index": 0, "audio": b64(bad)}).json()
        assert r["accepted"] is False and r["reason"] == reason and r["message"]
    good = clips(OWNER)[0]
    assert parent.post(url, {"index": 0, "audio": b64(good)}).json()["accepted"] is True
    again = parent.post(url, {"index": 1, "audio": b64(good)}).json()  # the same file for another sentence
    assert again["accepted"] is False and again["reason"] == "already_used"
    assert parent.post(f"/voice/id/enrollments/{e['id']}/complete").status_code == 409  # sentences are missing


def test_two_people_cannot_enrol_one_profile(parent):
    parent.post("/consents", {"purpose": "speaker_profile"})
    e = parent.post("/voice/id/enrollments", {}).json()
    mixed = clips(OWNER)[:2] + clips("1988")[:2]
    outcomes = [parent.post(f"/voice/id/enrollments/{e['id']}/samples", {"index": i, "audio": b64(a)}).json()
                for i, a in enumerate(mixed)]
    refused = any(not o["accepted"] for o in outcomes)
    if not refused:
        assert parent.post(f"/voice/id/enrollments/{e['id']}/complete").status_code == 422
    assert not VoiceProfile.objects.exists()


# --- verification ------------------------------------------------------------------------------

def test_same_speaker_is_accepted(owner):
    scores = []
    for audio in clips(OWNER)[4:8]:
        d = decision(owner, audio)
        assert d["decision"] == "match" and d["match"] is True, d
        scores.append(d["score"])
    assert min(scores) >= django_settings.VOICEID_THRESHOLD


def test_same_speaker_through_a_phone_codec_is_accepted(owner):
    d = decision(owner, as_m4a(clips(OWNER)[5]))
    assert d["decision"] == "match", d


@pytest.mark.parametrize("other", ["1272", "1988", "1993", "2035", "2078", "2277", "3000", "3081", "777"])
def test_other_people_are_rejected(owner, other):
    for audio in clips(other)[:2]:
        d = decision(owner, audio)
        assert d["match"] is False and d["decision"] in ("mismatch", "uncertain"), d
        assert d["score"] < django_settings.VOICEID_THRESHOLD


def test_other_people_are_rejected_through_a_phone_codec_too(owner):
    assert decision(owner, as_m4a(clips("2277")[5]))["match"] is False


def test_a_missing_profile_never_authorises(parent):
    d = decision(parent, clips(OWNER)[4])
    assert d == {"decision": "no_profile", "match": False, "score": None}


def test_nothing_is_accepted_when_verification_fails(owner, monkeypatch):
    def broken(*args, **kwargs):
        raise engines.EngineFailed("crashed")

    monkeypatch.setattr(engines.speaker, "call", broken)
    d = decision(owner, clips(OWNER)[4])
    assert d["match"] is False and d["decision"] == "unavailable"
    monkeypatch.undo()
    monkeypatch.setattr(django_settings, "VOICEID_MODEL", django_settings.VOICEID_MODEL.with_name("absent.onnx"))
    assert decision(owner, clips(OWNER)[6])["decision"] == "unavailable"


def test_an_unreadable_or_short_or_silent_request_is_refused(owner):
    for audio in (b"", b"garbage" * 500, clips(OWNER)[4][:20000]):
        d = decision(owner, audio)
        assert d["match"] is False and d["decision"] in ("poor_audio", "replay"), d


def test_the_same_upload_cannot_be_replayed(owner):
    audio = clips(OWNER)[4]
    assert decision(owner, audio)["decision"] == "match"
    assert decision(owner, audio)["decision"] == "replay"
    assert VoiceCheck.objects.filter(outcome="match").count() == 1


def test_repeated_refusals_pause_the_voice(owner):
    for audio in clips("1988")[:django_settings.VOICEID_MAX_FAILURES]:
        assert decision(owner, audio)["match"] is False
    d = decision(owner, clips(OWNER)[4])  # even the owner waits: an attacker may be guessing
    assert d["decision"] == "locked" and d["match"] is False


def test_the_internal_door_needs_the_shared_secret(owner):
    audio = clips(OWNER)[4]
    assert check(owner.client, owner, audio, secret="x" * 40).status_code == 403
    assert check(owner.client, owner, audio, secret="").status_code == 403
    assert owner.post("/internal/voice/id/verify", {}).status_code in (403, 405)  # a user's own token is not the secret


# --- isolation ---------------------------------------------------------------------------------

def test_one_account_cannot_use_another_accounts_voice(owner, stranger):
    assert enroll(stranger, "2277").status_code == 200
    a, b = clips(OWNER), clips("2277")
    assert decision(owner, a[4])["match"] is True
    assert decision(owner, b[4])["match"] is False  # the other account's voice does not open mine
    assert decision(stranger, b[5])["match"] is True
    assert decision(stranger, a[5])["match"] is False


def test_a_profile_moved_to_another_account_does_not_open(owner, stranger):
    assert enroll(stranger, "2277").status_code == 200
    mine = VoiceProfile.objects.get(user_id=owner.user["id"])
    VoiceProfile.objects.filter(user_id=stranger.user["id"]).update(ciphertext=mine.ciphertext)
    d = decision(stranger, clips(OWNER)[4])
    assert d["match"] is False and d["decision"] == "unavailable"


def test_nobody_else_can_touch_my_enrolment(parent, stranger):
    parent.post("/consents", {"purpose": "speaker_profile"})
    e = parent.post("/voice/id/enrollments", {}).json()
    other = stranger.post(f"/voice/id/enrollments/{e['id']}/samples", {"index": 0, "audio": b64(clips("2277")[0])})
    assert other.status_code == 404
    assert stranger.post(f"/voice/id/enrollments/{e['id']}/complete").status_code == 404
    assert stranger.get("/voice/id").json()["enrolled"] is False


def test_there_is_no_endpoint_that_returns_a_profile_or_audio(owner):
    for path in ("/voice/id", "/voice/id/enrollments"):
        text = owner.get(path).content.decode()
        assert "ciphertext" not in text and "embedding" not in text and "gAAAA" not in text


# --- re-enrolment and removal ------------------------------------------------------------------

def test_replacing_the_voice_needs_the_password_and_replaces_it(owner):
    assert owner.post("/voice/id/enrollments", {}).json()["error"]["code"] == "password_required"
    assert owner.post("/voice/id/enrollments", {"password": "wrong-password"}).status_code == 403
    assert enroll(owner, "1988", password=helpers.PASSWORD).status_code == 200
    assert VoiceProfile.objects.count() == 1
    assert decision(owner, clips("1988")[5])["match"] is True
    assert decision(owner, clips(OWNER)[5])["match"] is False  # the old voice is gone


def test_removing_the_voice_needs_the_password_and_disables_the_voice(owner):
    assert owner.client.delete("/api/v1/voice/id", {"password": "wrong"}, format="json").status_code == 403
    assert owner.client.delete("/api/v1/voice/id", {"password": helpers.PASSWORD}, format="json").status_code == 204
    assert decision(owner, clips(OWNER)[4])["decision"] == "no_profile"


def test_withdrawing_the_consent_erases_the_profile(owner):
    owner.client.post("/api/v1/consents/speaker_profile/withdraw", {}, format="json")
    assert not VoiceProfile.objects.exists()
    assert decision(owner, clips(OWNER)[4])["decision"] == "no_profile"


def test_a_teenager_can_enrol_too(parent, teen):
    assert teen.post("/consents", {"purpose": "speaker_profile"}).status_code == 200
    assert enroll(teen, "3000").status_code == 200
    assert decision(teen, clips("3000")[5])["match"] is True
    assert decision(teen, clips(OWNER)[5])["match"] is False
