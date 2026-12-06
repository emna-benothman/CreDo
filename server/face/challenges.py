"""Active liveness: the server picks random poses and checks each photo against them.

This raises the cost of showing a printed photo. It does NOT stop a prepared video,
a deepfake, or software that feeds chosen images straight to the API.
"""
import secrets

from django.conf import settings

POOL = ["turn_left", "turn_right", "smile", "mouth_open", "eyes_closed"]
INSTRUCTIONS = {
    "center": "Regardez droit devant vous, visage détendu.",
    "turn_left": "Tournez la tête vers votre gauche.",
    "turn_right": "Tournez la tête vers votre droite.",
    "smile": "Faites un grand sourire.",
    "mouth_open": "Ouvrez la bouche.",
    "eyes_closed": "Fermez les yeux.",
}
TURN_DEGREES = 18.0
CENTER_YAW, CENTER_PITCH = 12.0, 22.0
MIN_FACE_RATIO = 0.22
MIN_BRIGHTNESS, MAX_BRIGHTNESS = 45.0, 220.0


def new_sequence():
    rng = secrets.SystemRandom()
    return ["center", *rng.sample(POOL, 2), "center"]


def _pair(shapes, stem):
    return (shapes.get(f"{stem}Left", 0.0) + shapes.get(f"{stem}Right", 0.0)) / 2


def check(challenge, frame):
    """Return None when the photo satisfies the challenge, otherwise a reason to show."""
    if frame.faces == 0:
        return "Aucun visage net détecté."
    if frame.faces > 1:
        return "Un seul visage doit être visible."
    if frame.face_ratio < MIN_FACE_RATIO:
        return "Rapprochez-vous de l'appareil."
    if frame.brightness < MIN_BRIGHTNESS:
        return "Image trop sombre."
    if frame.brightness > MAX_BRIGHTNESS:
        return "Image trop éclairée."
    # Positive means the user turned towards their own left.
    leftward = frame.yaw * settings.FACE_YAW_LEFT_SIGN
    shapes = frame.blendshapes
    if challenge == "center":
        if abs(frame.yaw) > CENTER_YAW or abs(frame.pitch) > CENTER_PITCH:
            return "Regardez droit vers l'appareil."
        if shapes.get("jawOpen", 0) > 0.35 or _pair(shapes, "eyeBlink") > 0.55:
            return "Gardez les yeux ouverts et la bouche fermée."
    elif challenge == "turn_left" and leftward < TURN_DEGREES:
        return "Tournez davantage la tête vers votre gauche."
    elif challenge == "turn_right" and leftward > -TURN_DEGREES:
        return "Tournez davantage la tête vers votre droite."
    elif challenge == "smile" and _pair(shapes, "mouthSmile") < 0.45:
        return "Souriez davantage."
    elif challenge == "mouth_open" and shapes.get("jawOpen", 0) < 0.35:
        return "Ouvrez davantage la bouche."
    elif challenge == "eyes_closed" and _pair(shapes, "eyeBlink") < 0.45:
        return "Fermez bien les yeux."
    return None
