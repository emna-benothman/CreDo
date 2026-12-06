"""Enrolment and 1:1 verification of the signed-in adult against their own template.

A passed check is one signal. It never identifies a person among others, never moves
money and never replaces the device signature.
"""
from datetime import timedelta

import numpy as np
from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings
from django.db import transaction
from django.utils import timezone

from accounts.models import Consent, User
from accounts.services import age_of, has_consent
from audit.services import record
from common.crypto import sha256_hex
from common.errors import ApiError, conflict, forbidden, not_found
from face import challenges, engine
from face.models import FaceCheck, FaceTemplate, LivenessSession
from notify.services import send

MODEL_NAME = "sface_2021dec"
SESSION_SECONDS = 120
MAX_ATTEMPTS = 12
SAME_PERSON_IN_SEQUENCE = 0.30  # looser than the match threshold: poses differ
MAX_FAILED_CHECKS_PER_HOUR = 6


def _cipher():
    return Fernet(settings.FACE_TEMPLATE_KEY.encode())


def _seal(vectors):
    return _cipher().encrypt(np.asarray(vectors, dtype=np.float32).tobytes())


def _open(blob):
    try:
        raw = _cipher().decrypt(bytes(blob))
    except InvalidToken:
        raise ApiError("face_unavailable", "Modèle de visage illisible : réenregistrez-vous.", 503)
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 128)


def require_adult_with_consent(user):
    if user.role != User.PARENT or (age_of(user) or 0) < 18:
        raise forbidden("L'analyse du visage est réservée aux adultes.")
    if not has_consent(user, Consent.FACE):
        raise ApiError("consent_required", "Donnez d'abord votre consentement.", 403, purpose=Consent.FACE)


def status(user):
    template = FaceTemplate.objects.filter(user=user).first()
    return {"available": user.role == User.PARENT, "consent": has_consent(user, Consent.FACE),
            "enrolled": template is not None, "enrolled_at": template.created_at if template else None,
            "required_for_sensitive": user.face_required_for_sensitive, "experimental": True}


def start(request, purpose):
    user = request.user
    require_adult_with_consent(user)
    enrolled = FaceTemplate.objects.filter(user=user).exists()
    if purpose == "verify" and not enrolled:
        raise conflict("face_not_enrolled", "Aucun visage enregistré.")
    if purpose == "enroll" and enrolled and user.face_required_for_sensitive:
        raise conflict("state_conflict", "Désactivez d'abord l'exigence du visage pour vous réenregistrer.")
    hour_ago = timezone.now() - timedelta(hours=1)
    if (FaceCheck.objects.filter(user=user, passed=False, created_at__gt=hour_ago).count() >= MAX_FAILED_CHECKS_PER_HOUR
            or LivenessSession.objects.filter(user=user, created_at__gt=hour_ago).count() >= 20):
        raise ApiError("rate_limited", "Trop d'essais. Réessayez plus tard.", 429)
    LivenessSession.objects.filter(user=user, status="open").update(status="failed", vectors_cipher=None)
    return LivenessSession.objects.create(
        user=user, auth_session=request.auth, purpose=purpose, challenges=challenges.new_sequence(),
        expires_at=timezone.now() + timedelta(seconds=SESSION_SECONDS))


def _locked(request, session_id):
    item = (LivenessSession.objects.select_for_update()
            .filter(pk=session_id, user=request.user, auth_session=request.auth).first())
    if item is None:
        raise not_found()
    if item.status != "open" or item.expires_at <= timezone.now():
        raise conflict("face_session_closed", "Session expirée. Recommencez.")
    return item


def _end(item, state):
    item.status, item.vectors_cipher = state, None
    item.save()


def submit_frame(request, session_id, step, image_b64):
    require_adult_with_consent(request.user)
    image = engine.decode_image(image_b64)  # in memory only
    with transaction.atomic():
        item = _locked(request, session_id)
        if step != item.next_step or step >= len(item.challenges):
            raise conflict("state_conflict", "Étape inattendue.")
        item.attempts += 1
        fingerprint = sha256_hex(image.tobytes())
        reason = "Cette image a déjà été envoyée." if fingerprint in item.frame_hashes else None
        frame = None
        if reason is None:
            frame = engine.analyse(image)
            reason = challenges.check(item.challenges[step], frame)
        vectors = list(_open(item.vectors_cipher)) if item.vectors_cipher else []
        fatal = None
        if reason is None and vectors and float(np.dot(vectors[0], frame.embedding)) < SAME_PERSON_IN_SEQUENCE:
            fatal = "Le visage a changé pendant la séquence."
        if fatal is None and item.attempts >= MAX_ATTEMPTS and reason is not None:
            fatal = "Trop d'essais pour cette séquence."
        if fatal:
            _end(item, "failed")
            result = {"passed": False, "reason": fatal, "session_status": "failed"}
        elif reason:
            item.save(update_fields=["attempts"])
            result = {"passed": False, "reason": reason, "session_status": "open", "step": step}
        else:
            vectors.append(frame.embedding)
            item.vectors_cipher = _seal(vectors)
            item.frame_hashes = [*item.frame_hashes, fingerprint]
            item.spoof_margins = [*item.spoof_margins, round(frame.spoof_margin, 3)]
            item.next_step += 1
            item.save()
            result = {"passed": True, "reason": None, "session_status": "open", "step": item.next_step,
                      "done": item.next_step == len(item.challenges)}
    return result


def complete(request, session_id):
    require_adult_with_consent(request.user)
    user = request.user
    with transaction.atomic():
        item = _locked(request, session_id)
        if item.next_step != len(item.challenges):
            raise conflict("state_conflict", "La séquence n'est pas terminée.")
        vectors = _open(item.vectors_cipher)
        frontal = [i for i, name in enumerate(item.challenges) if name == "center"]
        # Anti-spoofing is judged on the neutral frontal photos, which is what the model expects.
        real = float(np.mean([item.spoof_margins[i] for i in frontal])) >= settings.FACE_SPOOF_MIN_MARGIN
        probe = vectors[frontal].mean(axis=0)
        probe /= np.linalg.norm(probe)
        if item.purpose == "enroll":
            if real:
                FaceTemplate.objects.update_or_create(
                    user=user, defaults={"ciphertext": _seal([probe]), "model_name": MODEL_NAME})
                # Registering a face protects the account straight away: if someone else gets into this
                # account or holds the unlocked phone, a sensitive action also asks for the owner's face.
                # Turning it off later needs the password, and it cannot lock the owner out of that.
                if not user.face_required_for_sensitive:
                    user.face_required_for_sensitive = True
                    user.save(update_fields=["face_required_for_sensitive"])
                    send(user, "security.settings_changed", params={"what": "face_required_on"})
            outcome = {"passed": real}
        else:
            template = FaceTemplate.objects.filter(user=user).first()
            if template is None:
                raise conflict("face_not_enrolled", "Aucun visage enregistré.")
            similarity = float(np.dot(_open(template.ciphertext)[0], probe))
            passed = real and similarity >= settings.FACE_MATCH_THRESHOLD
            FaceCheck.objects.create(user=user, auth_session=request.auth, passed=passed, similarity=similarity)
            if not passed:
                _alert_failed_check(user)
            outcome = {"passed": passed, "valid_seconds": settings.FACE_CHECK_VALID_SECONDS if passed else 0}
        _end(item, "passed" if outcome["passed"] else "failed")
        record(user, f"face.{item.purpose}", "privacy", item,
               outcome="ok" if outcome["passed"] else "denied", request=request)
    if not outcome["passed"]:
        # Deliberately vague: do not teach an attacker which test failed.
        outcome["reason"] = "La vérification n'a pas abouti. Améliorez l'éclairage et recommencez."
    return {**outcome, "purpose": item.purpose}


def _alert_failed_check(user):
    """A face that is not the owner's: tell the owner (once every ten minutes, so it cannot be used to spam)."""
    since = timezone.now() - timedelta(minutes=10)
    if not user.notifications.filter(kind="security.face_failed", created_at__gt=since).exists():
        send(user, "security.face_failed", params={})


def requires_face(user, payload):
    """Does this action need a fresh face check? Yes when the owner asked for it, and always for a large
    amount once a face is registered: an unlocked phone should not be enough to move a lot of money."""
    if user.face_required_for_sensitive:
        return True
    big = payload.get("amount_millimes", 0) >= settings.FACE_ALWAYS_ABOVE_MILLIMES
    return big and FaceTemplate.objects.filter(user=user).exists()


def expression(request, image_b64):
    """Blendshapes of one photo, to drive the avatar. No identity, nothing stored."""
    require_adult_with_consent(request.user)
    frame = engine.analyse(engine.decode_image(image_b64), identity=False)
    if frame.faces != 1:
        return {"face_found": False}
    return {"face_found": True, "blendshapes": frame.blendshapes,
            "head": {"yaw": round(frame.yaw, 1), "pitch": round(frame.pitch, 1), "roll": round(frame.roll, 1)},
            "note": "Mouvements du visage seulement : aucune émotion ni identité n'est déduite."}


def has_recent_check(session):
    since = timezone.now() - timedelta(seconds=settings.FACE_CHECK_VALID_SECONDS)
    latest = FaceCheck.objects.filter(auth_session=session, created_at__gt=since).order_by("-created_at").first()
    return bool(latest and latest.passed)


def erase_face_data(user):
    FaceTemplate.objects.filter(user=user).delete()
    LivenessSession.objects.filter(user=user).delete()
    FaceCheck.objects.filter(user=user).delete()
    if user.face_required_for_sensitive:
        user.face_required_for_sensitive = False
        user.save(update_fields=["face_required_for_sensitive"])
