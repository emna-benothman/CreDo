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
