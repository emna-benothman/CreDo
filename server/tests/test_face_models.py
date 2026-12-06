"""Smoke tests with the real pretrained models. They are not an accuracy evaluation.

Needs: manage.py fetch_face_models, and two public MediaPipe sample photos in
tests/_assets (see docs/SETUP.md). Skipped otherwise.
"""
from pathlib import Path

import numpy as np
import pytest
from django.conf import settings
from PIL import Image, ImageOps

from face import challenges, engine

ASSETS = Path(__file__).parent / "_assets"
PHOTOS = [ASSETS / "portrait.jpg", ASSETS / "business-person.png"]
ready = all((settings.FACE_MODEL_DIR / n).exists() for n in engine.REQUIRED) and all(p.exists() for p in PHOTOS)
pytestmark = pytest.mark.skipif(not ready, reason="face models or sample photos not downloaded")


def load(path, transform=None):
    with Image.open(path) as picture:
        picture = picture.convert("RGB")
        picture.thumbnail((960, 960))
        return np.asarray(transform(picture) if transform else picture).copy()


def test_one_frontal_face_is_measured():
    frame = engine.analyse(load(PHOTOS[0]))
    assert frame.faces == 1 and abs(frame.yaw) < challenges.CENTER_YAW
    assert len(frame.blendshapes) >= 52
    assert frame.embedding.shape == (128,)
    assert challenges.check("center", frame) is None


def test_same_photo_matches_and_another_person_does_not():
    original = engine.analyse(load(PHOTOS[0]))
    altered = engine.analyse(load(PHOTOS[0], lambda p: p.rotate(6).resize((p.width * 4 // 5, p.height * 4 // 5))))
    other = engine.analyse(load(PHOTOS[1]))
    assert float(np.dot(original.embedding, altered.embedding)) > settings.FACE_MATCH_THRESHOLD
    assert float(np.dot(original.embedding, other.embedding)) < settings.FACE_MATCH_THRESHOLD


def test_mirroring_flips_the_yaw():
    direct = engine.analyse(load(PHOTOS[1]))
    mirrored = engine.analyse(load(PHOTOS[1], ImageOps.mirror))
    assert direct.yaw * mirrored.yaw < 0


def test_no_face_is_reported():
    assert engine.analyse(np.full((480, 360, 3), 128, dtype=np.uint8)).faces == 0


def test_a_selfie_suggests_colours_from_the_app_palette_and_never_a_body_style(parent):
    import base64

    from avatar import catalog
    from tests.test_face import consent

    consent(parent)
    image = base64.b64encode(PHOTOS[1].read_bytes()).decode()
    reply = parent.post("/avatar/from-selfie", {"image": image, "base": "mpfb_m1"}).json()
    assert reply["face_found"] and reply["usable"]
    look = reply["appearance"]
    assert look["base"] == "mpfb_m1"  # the person's choice, not guessed from the face
    assert look["eyes"] == "e_deep" and look["hair"] == "h_black"  # brown eyes, black hair
    assert all(look[k] in catalog.ALLOWED[k] for k in look)
    assert "glasses" in reply["not_detected"] and "image" not in reply and "snapshot" not in reply
    from avatar.models import AvatarProfile
    assert not AvatarProfile.objects.exists()  # nothing is saved until the person saves


def test_a_selfie_without_a_face_says_so(parent):
    import base64
    import io

    from tests.test_face import consent

    consent(parent)
    buffer = io.BytesIO()
    Image.new("RGB", (400, 400), (128, 128, 128)).save(buffer, "PNG")
    reply = parent.post("/avatar/from-selfie", {"image": base64.b64encode(buffer.getvalue()).decode(),
                                                "base": "mpfb_f1"}).json()
    assert reply == {"face_found": False}
