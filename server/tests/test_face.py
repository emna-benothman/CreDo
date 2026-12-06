"""The enrolment/verification protocol, with the models replaced by scripted measurements."""
import base64
import io
import random

import numpy as np
import pytest
from PIL import Image

from face import challenges, engine
from face.engine import FaceFrame
from face.models import FaceCheck, FaceTemplate, LivenessSession
from tests.helpers import PASSWORD, new_key


def vector(seed):
    value = np.random.default_rng(seed).normal(size=128).astype(np.float32)
    return value / np.linalg.norm(value)


def frame_for(challenge, person=1, spoof=3.0):
    shapes = {}
    yaw = {"turn_left": 30.0, "turn_right": -30.0}.get(challenge, 0.0)
    if challenge == "smile":
        shapes = {"mouthSmileLeft": 0.9, "mouthSmileRight": 0.9}
    if challenge == "mouth_open":
        shapes = {"jawOpen": 0.8}
    if challenge == "eyes_closed":
        shapes = {"eyeBlinkLeft": 0.9, "eyeBlinkRight": 0.9}
    return FaceFrame(faces=1, yaw=yaw, face_ratio=0.5, brightness=120, blendshapes=shapes,
                     embedding=vector(person), spoof_margin=spoof)


def photo():
    colour = tuple(random.randrange(256) for _ in range(3))
    buffer = io.BytesIO()
    Image.new("RGB", (64, 64), colour).save(buffer, "PNG")
    return base64.b64encode(buffer.getvalue()).decode()


@pytest.fixture
def camera(monkeypatch):
    """Whatever is 'in front of the camera' for the next analysed photo."""
    state = {}
    monkeypatch.setattr(engine, "analyse", lambda rgb, identity=True: state["frame"])
    return state


def run(phone, camera, purpose, person=1, spoof=3.0, person_by_step=None):
    started = phone.post("/face/sessions", {"purpose": purpose})
    assert started.status_code == 201, started.json()
    session = started.json()
    for index, step in enumerate(session["steps"]):
        who = (person_by_step or {}).get(index, person)
        camera["frame"] = frame_for(step["name"], who, spoof)
        result = phone.post(f"/face/sessions/{session['id']}/frames", {"step": index, "image": photo()}).json()
        if not result["passed"]:
            return result
    return phone.post(f"/face/sessions/{session['id']}/complete").json()


def consent(phone):
    assert phone.post("/consents", {"purpose": "face_processing"}).status_code == 200


def test_consent_comes_first(parent):
    refused = parent.post("/face/sessions", {"purpose": "enroll"})
    assert refused.json()["error"]["code"] == "consent_required"


def test_teenagers_are_never_analysed(parent, teen):
    assert teen.post("/consents", {"purpose": "face_processing"}).status_code == 403
    assert teen.post("/face/sessions", {"purpose": "enroll"}).status_code == 403
    assert teen.post("/face/expression", {"image": photo()}).status_code == 403


def test_enrol_then_verify(parent, camera):
    consent(parent)
    assert run(parent, camera, "enroll")["passed"] is True
    stored = bytes(FaceTemplate.objects.get().ciphertext)
    assert vector(1).tobytes() not in stored  # encrypted at rest
    assert LivenessSession.objects.get().vectors_cipher is None  # working vectors erased
    assert run(parent, camera, "verify")["passed"] is True
    assert run(parent, camera, "verify", person=2)["passed"] is False
    assert list(FaceCheck.objects.order_by("created_at").values_list("passed", flat=True)) == [True, False]


def test_spoof_score_blocks_enrolment(parent, camera):
    consent(parent)
    outcome = run(parent, camera, "enroll", spoof=-4.0)
    assert outcome["passed"] is False and "spoof" not in outcome["reason"].lower()
    assert not FaceTemplate.objects.exists()


def test_swapping_faces_during_the_sequence_fails(parent, camera):
    consent(parent)
    outcome = run(parent, camera, "enroll", person_by_step={2: 9})
    assert outcome["session_status"] == "failed"


def test_wrong_pose_and_reused_photo_are_rejected(parent, camera):
    consent(parent)
    session = parent.post("/face/sessions", {"purpose": "enroll"}).json()
    path = f"/face/sessions/{session['id']}/frames"
    camera["frame"] = frame_for("turn_left")
    assert parent.post(path, {"step": 0, "image": photo()}).json()["passed"] is False
    camera["frame"] = frame_for("center")
    image = photo()
    assert parent.post(path, {"step": 0, "image": image}).json()["passed"] is True
    camera["frame"] = frame_for(session["steps"][1]["name"])
    repeated = parent.post(path, {"step": 1, "image": image}).json()
    assert repeated["passed"] is False and "déjà" in repeated["reason"]
    assert parent.post(f"/face/sessions/{session['id']}/complete").status_code == 409
    assert parent.post(path, {"step": 3, "image": photo()}).status_code == 409


def test_bad_uploads(parent):
    consent(parent)
    session = parent.post("/face/sessions", {"purpose": "enroll"}).json()
    path = f"/face/sessions/{session['id']}/frames"
    for image in ["pas-une-image", base64.b64encode(b"GIF89a....").decode()]:
        assert parent.post(path, {"step": 0, "image": image}).status_code == 400


def test_another_adult_cannot_use_my_session(parent, stranger, camera):
    consent(parent)
    consent(stranger)
    session = parent.post("/face/sessions", {"purpose": "enroll"}).json()
    camera["frame"] = frame_for("center")
    assert stranger.post(f"/face/sessions/{session['id']}/frames", {"step": 0, "image": photo()}).status_code == 404


def require_face(parent, camera):
    consent(parent)
    run(parent, camera, "enroll")
    run(parent, camera, "verify")
    on = parent.confirmed("/face/settings", "face.settings", {"required": True})
    assert on.status_code == 200, on.json()


def test_face_requirement_adds_to_the_signature(parent, teen, camera):
    require_face(parent, camera)
    FaceCheck.objects.all().delete()
    params = {"amount_millimes": 1000}
    blocked = parent.confirmed("/demo/topups", "topup.demo", params, key=new_key())
    assert blocked.json()["error"]["code"] == "face_check_required"
    run(parent, camera, "verify")
    assert parent.confirmed("/demo/topups", "topup.demo", params, key=new_key()).status_code == 201
    # A face check alone moves nothing: the signature is still required.
    assert parent.post("/demo/topups", params, key=new_key()).json()["error"]["code"] == "stepup_required"


def test_removing_the_protection_needs_the_password(parent, camera):
    require_face(parent, camera)
    unsigned = parent.confirmed("/face/settings", "face.settings", {"required": False})
    assert unsigned.json()["error"]["code"] == "password_required"
    assert parent.delete("/consents/face_processing").json()["error"]["code"] == "password_required"
    assert parent.delete("/face/template", {"password": "faux"}).status_code == 403
    assert parent.delete("/face/template", {"password": PASSWORD}).status_code == 204
    assert not FaceTemplate.objects.exists() and not FaceCheck.objects.exists()
    assert parent.get("/me").json()["face_required_for_sensitive"] is False


def test_withdrawing_consent_erases_everything(parent, camera):
    consent(parent)
    run(parent, camera, "enroll")
    # Registering a face switches the protection on, so removing it asks for the password.
    assert parent.delete("/consents/face_processing").status_code == 403
    assert parent.delete("/consents/face_processing", {"password": PASSWORD}).status_code == 204
    assert not FaceTemplate.objects.exists() and not LivenessSession.objects.exists()
    assert parent.get("/face").json()["enrolled"] is False


@pytest.mark.parametrize("challenge", ["center", "turn_left", "turn_right", "smile", "mouth_open", "eyes_closed"])
def test_challenge_rules(challenge):
    assert challenges.check(challenge, frame_for(challenge)) is None
    if challenge != "center":
        assert challenges.check(challenge, frame_for("center")) is not None
    assert challenges.check(challenge, FaceFrame(faces=0)) is not None
    assert challenges.check(challenge, FaceFrame(faces=2)) is not None


def test_sequences_vary_and_start_and_end_facing_front():
    seen = {tuple(challenges.new_sequence()) for _ in range(60)}
    assert len(seen) > 5
    assert all(s[0] == s[-1] == "center" and len(set(s[1:-1])) == 2 for s in seen)


# --- someone else holds the parent's account or unlocked phone --------------------------

def test_registering_a_face_protects_the_account_at_once(parent, camera):
    consent(parent)
    assert parent.get("/me").json()["face_required_for_sensitive"] is False
    assert run(parent, camera, "enroll")["passed"] is True
    assert parent.get("/me").json()["face_required_for_sensitive"] is True
    assert parent.get("/face").json()["required_for_sensitive"] is True
    kinds = [n["kind"] for n in parent.get("/notifications").json()["results"]]
    assert "security.settings_changed" in kinds


def test_an_intruder_with_the_unlocked_phone_is_stopped_by_the_face(parent, camera):
    consent(parent)
    run(parent, camera, "enroll")
    params = {"amount_millimes": 1000}
    # Right password, right phone, right signature: still no money without the owner's face.
    assert parent.confirmed("/demo/topups", "topup.demo", params, key=new_key()).json()["error"]["code"] == "face_check_required"
    assert run(parent, camera, "verify", person=2)["passed"] is False  # the intruder's face
    again = parent.confirmed("/demo/topups", "topup.demo", params, key=new_key())
    assert again.json()["error"]["code"] == "face_check_required"
    kinds = [n["kind"] for n in parent.get("/notifications").json()["results"]]
    assert kinds.count("security.face_failed") == 1  # the owner is told, once
    run(parent, camera, "verify", person=2)
    kinds = [n["kind"] for n in parent.get("/notifications").json()["results"]]
    assert kinds.count("security.face_failed") == 1
    assert run(parent, camera, "verify")["passed"] is True  # the owner
    assert parent.confirmed("/demo/topups", "topup.demo", params, key=new_key()).status_code == 201


def test_a_large_amount_always_needs_the_face_once_registered(parent, camera, settings):
    from accounts.models import User

    consent(parent)
    run(parent, camera, "enroll")
    User.objects.filter(pk=parent.user["id"]).update(face_required_for_sensitive=False)  # the owner switched it off
    settings.FACE_ALWAYS_ABOVE_MILLIMES = 200_000
    small = parent.confirmed("/demo/topups", "topup.demo", {"amount_millimes": 150_000}, key=new_key())
    assert small.status_code == 201
    large = parent.confirmed("/demo/topups", "topup.demo", {"amount_millimes": 250_000}, key=new_key())
    assert large.json()["error"]["code"] == "face_check_required"
    run(parent, camera, "verify")
    assert parent.confirmed("/demo/topups", "topup.demo", {"amount_millimes": 250_000}, key=new_key()).status_code == 201


def test_without_a_registered_face_nothing_changes(parent):
    big = parent.confirmed("/demo/topups", "topup.demo", {"amount_millimes": 250_000}, key=new_key())
    assert big.status_code == 201
