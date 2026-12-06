"""Suggest an avatar from one selfie: skin tone, eye colour and hair colour.

Only what the avatar can show is read, from landmarks the face analysis already finds, and only
colours from the app's own palette are returned. Nothing identifies the person, and no body style
(masculine, feminine, neutral) is ever guessed from a face: the user chooses that themselves.
The picture is not stored. These are suggestions, shown in the editor, and the user changes them.

What limits it, honestly:
  * the avatar's skin tints can only darken the model's own (medium) tone, so very fair skin
    becomes the lightest tint;
  * colours depend on the light of the photo, and the match is the closest of six, not a measurement;
  * a scarf or hat above the forehead is read as hair colour;
  * glasses are not detected (an edge test gave the same score with and without them): the user picks them.
"""
import cv2
import numpy as np

from avatar import catalog
from avatar.colour import tinted

# Average colour of the model's own textures (from mpfb_f1.glb), before any tint.
SKIN_BASE = (204, 153, 126)

CHEEKS_AND_FOREHEAD = (50, 280, 205, 425, 151)
LEFT_IRIS, RIGHT_IRIS = (468, 469, 470, 471, 472), (473, 474, 475, 476, 477)


def lab(rgb):
    """CIE L*a*b* with L from 0 to 100 (OpenCV stores 8-bit values scaled and offset)."""
    pixel = np.uint8([[np.clip(np.round(rgb), 0, 255)]])
    light, a, b = cv2.cvtColor(pixel, cv2.COLOR_RGB2LAB)[0, 0].astype(np.float64)
    return np.array([light * 100.0 / 255.0, a - 128.0, b - 128.0])


def distance(a, b):
    return float(np.linalg.norm(lab(a) - lab(b)))


def nearest(sample, base, palette, only=None, gains=catalog.SKIN_GAIN):
    """The palette entry whose rendered colour is closest to the sample, with that distance."""
    best = min(((distance(sample, tinted(base, color, gains.get(ident, 1.0))), ident) for ident, color in palette
                if only is None or ident in only))
    return best[1], best[0]


def _at(landmarks, index, width, height):
    return int(round(landmarks[index][0] * width)), int(round(landmarks[index][1] * height))


def _median(rgb, x0, y0, x1, y1):
    height, width = rgb.shape[:2]
    x0, x1, y0, y1 = max(0, x0), min(width, x1), max(0, y0), min(height, y1)
    if x1 - x0 < 2 or y1 - y0 < 2:
        return None
    return np.median(rgb[y0:y1, x0:x1].reshape(-1, 3), axis=0)


def skin_colour(rgb, lm):
    height, width = rgb.shape[:2]
    face_width = abs(lm[454][0] - lm[234][0]) * width
    r = max(3, int(face_width * 0.035))
    samples = []
    for index in CHEEKS_AND_FOREHEAD:
        x, y = _at(lm, index, width, height)
        patch = _median(rgb, x - r, y - r, x + r + 1, y + r + 1)
        if patch is not None:
            samples.append(patch)
    return np.median(samples, axis=0) if samples else None


def hair_colour(rgb, lm, skin):
    """The darkest pixels of the band above the forehead, if they are not skin-coloured.

    Hair is nearly always darker than what is behind it; light grey or blond hair on a light wall is
    therefore not found, and the answer is "unreadable" rather than a wrong colour."""
    height, width = rgb.shape[:2]
    top_x, top_y = _at(lm, 10, width, height)
    _, chin_y = _at(lm, 152, width, height)
    face_height = max(1, chin_y - top_y)
    face_width = abs(lm[454][0] - lm[234][0]) * width
    x0, x1 = max(0, int(top_x - 0.25 * face_width)), min(width, int(top_x + 0.25 * face_width))
    y0, y1 = max(0, int(top_y - 0.38 * face_height)), min(height, int(top_y - 0.1 * face_height))
    if x1 - x0 < 4 or y1 - y0 < 4:
        return None
    pixels = rgb[y0:y1, x0:x1].reshape(-1, 3).astype(np.float64)
    brightness = pixels @ np.array([0.299, 0.587, 0.114])
    dark = pixels[brightness <= np.quantile(brightness, 0.35)]
    colour = np.median(dark, axis=0)
    if skin is not None and distance(colour, skin) < 25:
        return None
    return colour


def hair_class(colour):
    """Which of the app's natural hair colours: by lightness and tint, not by distance to a tinted texture
    (a photographed black is far lighter than the model's 'black')."""
    light, a, b = lab(colour)
    hue_strength = float(np.hypot(a, b))
    if hue_strength > 40 and a > 20 and 35 < light < 70:
        return "h_auburn"
    if hue_strength < 12 and light > 62:
        return "h_grey"
    if light < 20:
        return "h_black"
    if light < 40:
        return "h_dark"
    return "h_natural"


def eye_class(rgb, lm):
    """brown / green / blue / grey from the ring of the iris, ignoring the pupil and the reflections."""
    height, width = rgb.shape[:2]
    values = []
    for iris in (LEFT_IRIS, RIGHT_IRIS):
        cx, cy = _at(lm, iris[0], width, height)
        radius = np.mean([np.hypot(*(np.array(_at(lm, i, width, height)) - (cx, cy))) for i in iris[1:]])
        if radius < 2:
            continue
        ys, xs = np.mgrid[max(0, cy - int(radius) - 1):cy + int(radius) + 2,
                          max(0, cx - int(radius) - 1):cx + int(radius) + 2]
        distances = np.hypot(xs - cx, ys - cy)
        ring = (distances >= 0.4 * radius) & (distances <= 0.9 * radius)
        pixels = rgb[ys[ring].clip(0, height - 1), xs[ring].clip(0, width - 1)].astype(np.float64)
        keep = (pixels.max(axis=1) > 35) & (pixels.min(axis=1) < 225)
        if keep.sum() >= 6:
            values.append(np.median(pixels[keep], axis=0))
    if not values:
        return None
    hue, saturation, value = cv2.cvtColor(np.uint8([[np.mean(values, axis=0)]]), cv2.COLOR_RGB2HSV)[0, 0]
    hue = float(hue) * 2  # degrees
    saturation, value = saturation / 255.0, value / 255.0
    if saturation < 0.16 and value > 0.45:
        return "e_grey"
    if 180 <= hue <= 260 and saturation >= 0.16:
        return "e_blue"
    if 65 <= hue < 180 and saturation >= 0.18:
        return "e_green"
    return "e_deep"


def suggest(rgb, frame):
    """Appearance values for the editor, and what each came from. Never the body style."""
    lm = frame.landmarks
    detected, appearance = {}, {}
    skin = skin_colour(rgb, lm)
    if skin is not None:
        ident, gap = nearest(skin, SKIN_BASE, catalog.SKINS)
        appearance["skin"] = ident
        detected["skin"] = {"value": ident, "sample": [int(v) for v in skin], "gap": round(gap, 1),
                            "note": "Les teintes ne font qu'assombrir le modèle : une peau très claire donne la teinte la plus claire."}
    hair = hair_colour(rgb, lm, skin)
    if hair is not None:
        ident = hair_class(hair)
        appearance["hair"] = ident
        detected["hair"] = {"value": ident, "sample": [int(v) for v in hair]}
    eyes = eye_class(rgb, lm)
    if eyes is not None:
        appearance["eyes"] = eyes
        detected["eyes"] = {"value": eyes}
    return {"appearance": appearance, "detected": detected,
            "unreadable": [k for k in ("skin", "hair", "eyes") if k not in appearance],
            "not_detected": ["glasses", "body"]}
