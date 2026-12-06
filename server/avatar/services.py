import base64
import binascii
import io

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from PIL import Image

from audit.services import record
from avatar import catalog, traits
from avatar.models import AvatarProfile
from common.errors import conflict, invalid

PREFIX = "data:image/jpeg;base64,"
MAX_SNAPSHOT = 60_000
SIDE = 192


LOG_LIMIT = 200_000


def log_stage(event, detail, agent):
    """One line per technical event of the 3D view, for debugging a phone. No user data."""
    path = settings.AVATAR_LOG
    clean = lambda value, size: " ".join(str(value).split())[:size]  # noqa: E731
    line = f"{timezone.localtime():%m-%d %H:%M:%S} {clean(event, 40)} | {clean(detail, 400)} | {clean(agent, 160)}\n"
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and path.stat().st_size > LOG_LIMIT:
        path.write_bytes(path.read_bytes()[-LOG_LIMIT // 2:])
    with path.open("a", encoding="utf-8") as handle:
        handle.write(line)


def appearance_of(user):
    profile = AvatarProfile.objects.filter(user=user).first()
    return {**catalog.DEFAULT, **(profile.appearance if profile else {}), "saved": profile is not None,
            "snapshot": (profile.snapshot or None) if profile else None}


@transaction.atomic
def save(user, appearance, method="manual"):
    """method says where the starting point came from ("selfie" = suggested from a photo, then edited)."""
    profile = AvatarProfile.objects.select_for_update().filter(user=user).first()
    if profile is None:
        AvatarProfile.objects.create(user=user, appearance=appearance, method=method)
    else:
        if profile.appearance != appearance:
            profile.snapshot = ""  # the old picture no longer shows this avatar
        profile.appearance, profile.version, profile.method = appearance, profile.version + 1, method
        profile.save()
    return appearance_of(user)


def suggest_from_selfie(request, image_b64, base):
    """Read skin, eyes and hair colour from one photo of the signed-in adult and return a starting avatar.

    Nothing is saved and the photo is not kept. The body style is the one the person chose."""
    from face import engine
    from face.services import require_adult_with_consent

    require_adult_with_consent(request.user)
    rgb = engine.decode_image(image_b64)
    frame = engine.analyse(rgb, identity=False)
    if frame.faces != 1 or frame.landmarks is None:
        return {"face_found": False}
    if not 40 <= frame.brightness <= 225:
        return {"face_found": True, "usable": False, "reason": "Image trop sombre ou trop éclairée."}
    found = traits.suggest(rgb, frame)
    appearance = {**catalog.DEFAULT, "base": base, **found["appearance"]}
    record(request.user, "avatar.from_selfie", "privacy", request.user, request=request)
    return {"face_found": True, "usable": True, "appearance": appearance, "detected": found["detected"],
            "unreadable": found["unreadable"], "not_detected": found["not_detected"],
            "note": "Une suggestion à partir des couleurs de la photo, jamais votre portrait. Modifiez tout ce que vous voulez."}


def save_snapshot(user, image):
    """A small still of the saved avatar, rendered by the app's own 3D stage. Re-encoded here,
    so that only plain pixels are ever stored and shown to the family."""
    profile = AvatarProfile.objects.filter(user=user).first()
    if profile is None:
        raise conflict("state_conflict", "Enregistrez d'abord votre avatar.")
    if not image.startswith(PREFIX) or len(image) > MAX_SNAPSHOT * 2:
        raise invalid("Image attendue : JPEG carré.", "image")
    try:
        data = base64.b64decode(image[len(PREFIX):], validate=True)
        with Image.open(io.BytesIO(data)) as picture:
            if picture.format != "JPEG" or picture.size != (SIDE, SIDE):
                raise ValueError("size")
            clean = io.BytesIO()
            picture.convert("RGB").save(clean, "JPEG", quality=80)
    except (binascii.Error, ValueError, OSError):
        raise invalid("Image attendue : JPEG carré de 192 pixels.", "image")
    if clean.tell() > MAX_SNAPSHOT:
        raise invalid("Image trop lourde.", "image")
    profile.snapshot = PREFIX + base64.b64encode(clean.getvalue()).decode()
    profile.save(update_fields=["snapshot"])
    return appearance_of(user)
