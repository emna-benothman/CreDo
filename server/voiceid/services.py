"""Speaker verification: the assistant answers the voice of the account's owner, and nobody else's.

Speech recognition (Whisper, Gemini) decides WHAT was said; it proves nothing about WHO said it.
This module decides who, with a pretrained speaker-embedding model (voiceid/embedding.py), before
anything is understood: the voice service calls `verify` first, and only a "match" lets the
recording reach speech recognition and the language model.

Storage: one encrypted 256-number embedding per account (never a recording), sealed together with
the account id so that a row moved to another account does not open. Recordings are decoded in
memory and dropped. Every refusal and every failure of the engine means "no".

Limit, stated plainly: a speaker-embedding model has no liveness detection. A recording of the
owner played to the microphone, or a good voice clone, can score high. The PIN, the device
signature and the confirmation of each payment remain the real protection of the money.
"""
import base64
import uuid
from datetime import timedelta

import numpy as np
from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from accounts.models import Consent, User
from accounts.services import has_consent
from audit.services import record
from common.crypto import sha256_hex
from common.errors import ApiError, conflict, not_found
from notify.services import send
from voice import engines
from voiceid import embedding, prompts
from voiceid.models import VoiceCheck, VoiceEnrollment, VoiceProfile

MODEL_NAME = "wespeaker_resnet34_lm"
ENROLL_SECONDS = 600
ENROLL_MIN_SPEECH = 2.0  # seconds of speech per sentence read at enrolment
VERIFY_MIN_SPEECH = 1.0  # a short command such as « Credo, solde » still has to be a real utterance
MAX_AUDIO_BYTES = 3_000_000
MAX_SECONDS = 30.0
MIN_LEVEL_DB, MAX_CLIPPING, MIN_SNR_DB = -45.0, 0.02, 8.0
MAX_ATTEMPTS = 24
REPLAY_DAYS = 1

WHY = {
    "unreadable": "L'enregistrement est illisible.",
    "too_short": "L'enregistrement est trop court : parlez plus longtemps.",
    "too_long": "L'enregistrement est trop long.",
    "too_quiet": "On ne vous entend pas assez : rapprochez-vous du micro.",
    "clipped": "Le son sature : parlez un peu moins fort ou éloignez le micro.",
    "noisy": "Trop de bruit autour de vous : trouvez un endroit plus calme.",
    "already_used": "Cet enregistrement a déjà été envoyé. Lisez la phrase à nouveau.",
}


class Unavailable(ApiError):
    def __init__(self, why="speaker verification unavailable"):
        super().__init__("voiceid_unavailable", "La reconnaissance de votre voix n'est pas disponible.", 503, why=why)


# --- encryption --------------------------------------------------------------------------------

def _cipher():
    if settings.VOICEID_KEY:
        key = settings.VOICEID_KEY.encode()
    else:  # existing installations: a key of its own, derived from the face-template key
        derived = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=b"credo-voiceid-v1").derive(
            settings.FACE_TEMPLATE_KEY.encode())
        key = base64.urlsafe_b64encode(derived)
    return Fernet(key)


def _seal(user_id, array):
    return _cipher().encrypt(uuid.UUID(str(user_id)).bytes + np.asarray(array, dtype=np.float32).tobytes())


def _open(user_id, blob, width=embedding.EMBEDDING_SIZE):
    try:
        raw = _cipher().decrypt(bytes(blob))
    except InvalidToken:
        raise Unavailable("profile unreadable")
    if raw[:16] != uuid.UUID(str(user_id)).bytes:  # a profile that is not this account's never opens
        raise Unavailable("profile belongs to another account")
    return np.frombuffer(raw[16:], dtype=np.float32).reshape(-1, width)


# --- the engine --------------------------------------------------------------------------------

def available():
    return settings.VOICEID_MODEL.is_file()


def _listen(data, minimum):
    """(unit vector or None, problem or None). Raises Unavailable if the engine is not working."""
    if not available():
        raise Unavailable("model missing")
    if not data or len(data) > MAX_AUDIO_BYTES:
        return None, "too_long" if data else "too_short"
    head = {"op": "speaker", "model": str(settings.VOICEID_MODEL), "min_speech": minimum, "max_seconds": MAX_SECONDS}
    try:
        answer, raw = engines.speaker.call(head, data, timeout=settings.VOICE_TIMEOUT)
    except engines.EngineFailed as error:
        raise Unavailable(str(error)) from error
    if answer.get("unreadable"):
        return None, "unreadable"
    q = answer["quality"]
    if q["seconds"] > MAX_SECONDS:
        return None, "too_long"
    if q["speech_seconds"] < minimum:
        return None, "too_short"
    if q["level_db"] < MIN_LEVEL_DB:
        return None, "too_quiet"
    if q["clipping"] > MAX_CLIPPING:
        return None, "clipped"
    if q["snr_db"] < MIN_SNR_DB:
        return None, "noisy"
    if not answer.get("embedded"):
        raise Unavailable("no embedding")
    vector = np.frombuffer(raw, dtype=np.float32)
    if vector.size != embedding.EMBEDDING_SIZE or not np.all(np.isfinite(vector)):
        raise Unavailable("bad embedding")
    return vector, None


def _unit(vector):
    return vector / np.linalg.norm(vector)


# --- status and consent ------------------------------------------------------------------------

def enrolled(user):
    return VoiceProfile.objects.filter(user=user).exists()


def status(user):
    profile = VoiceProfile.objects.filter(user=user).first()
    return {"available": available(), "consent": has_consent(user, Consent.SPEAKER),
            "enrolled": profile is not None, "enrolled_at": profile.created_at if profile else None,
            "sentences": settings.VOICEID_SENTENCES,
            "note": "La voix ne prouve pas une identité comme un visage ou un code : elle s'ajoute à ces protections."}


def erase(user):
    VoiceProfile.objects.filter(user=user).delete()
    VoiceEnrollment.objects.filter(user=user).delete()


# --- enrolment ---------------------------------------------------------------------------------

def _owner_proves_it(user, secret):
    """Replacing or removing a voice needs more than an unlocked phone: the password (or a teenager's PIN)."""
    from django.contrib.auth.hashers import check_password

    if not isinstance(secret, str) or not secret:
        return False
    return user.check_password(secret) or bool(user.pin_hash and check_password(secret, user.pin_hash))


def require_owner(user, secret):
    if not _owner_proves_it(user, secret):
        raise ApiError("password_required", "Saisissez votre mot de passe pour modifier votre empreinte vocale.", 403)


def start(request, secret=None):
    user = request.user
    if not available():
        raise Unavailable("model missing")
    if not has_consent(user, Consent.SPEAKER):
        raise ApiError("consent_required", "Donnez d'abord votre accord pour l'empreinte vocale.", 403,
                       purpose=Consent.SPEAKER)
    if enrolled(user):
        require_owner(user, secret)  # re-enrolment
    hour_ago = timezone.now() - timedelta(hours=1)
    if VoiceEnrollment.objects.filter(user=user, created_at__gt=hour_ago).count() >= 12:
        raise ApiError("rate_limited", "Trop d'essais. Réessayez plus tard.", 429)
    VoiceEnrollment.objects.filter(user=user, status="open").update(status="failed", vectors_cipher=None)
    count = settings.VOICEID_SENTENCES
    return VoiceEnrollment.objects.create(
        user=user, auth_session=request.auth, prompts=prompts.pick(user.language, count),
        vectors_cipher=_seal(user.pk, np.zeros((count, embedding.EMBEDDING_SIZE))),
        expires_at=timezone.now() + timedelta(seconds=ENROLL_SECONDS))


def _locked(request, enrollment_id):
    item = (VoiceEnrollment.objects.select_for_update()
            .filter(pk=enrollment_id, user=request.user, auth_session=request.auth).first())
    if item is None:
        raise not_found()
    if item.status != "open" or item.expires_at <= timezone.now():
        raise conflict("voice_enrollment_closed", "Session expirée. Recommencez.")
    return item


def _end(item, state):
    item.status, item.vectors_cipher = state, None
    item.save()


def _same_speaker(vectors):
    """Every recording against the average of the others. Fails when two people took turns."""
    for i in range(len(vectors)):
        others = _unit(np.mean([v for j, v in enumerate(vectors) if j != i], axis=0))
        if embedding.similarity(_unit(vectors[i]), others) < settings.VOICEID_ENROLL_CONSISTENCY:
            return False
    return True


def submit_sample(request, enrollment_id, index, data):
    """Returns {"accepted": bool, "reason": code or None, "message": ..., "filled": [...]}."""
    with transaction.atomic():
        item = _locked(request, enrollment_id)
        if not 0 <= index < len(item.prompts):
            raise ApiError("validation_error", "Phrase inconnue.", 400)
        item.attempts += 1
        digest = sha256_hex(data)
        vector, problem = None, None
        if digest in item.digests:
            problem = "already_used"
        else:
            try:
                vector, problem = _listen(data, ENROLL_MIN_SPEECH)
            except Unavailable:
                item.save(update_fields=["attempts"])
                raise
        vectors = _open(request.user.pk, item.vectors_cipher).copy()
        if problem is None:
            others = [vectors[i] for i in item.filled if i != index]
            if len(others) >= 2 and embedding.similarity(vector, _unit(np.mean(others, axis=0))) < settings.VOICEID_ENROLL_CONSISTENCY:
                problem = "other_voice"
        if problem is None:
            vectors[index] = vector
            item.vectors_cipher = _seal(request.user.pk, vectors)
            item.digests = [*item.digests, digest]
            item.filled = sorted({*item.filled, index})
            item.save()
            return {"accepted": True, "reason": None, "message": None, "filled": item.filled}
        if item.attempts >= MAX_ATTEMPTS:
            _end(item, "failed")
            raise conflict("voice_enrollment_closed", "Trop d'essais. Recommencez.")
        item.save(update_fields=["attempts"])
        message = WHY.get(problem, "Cette voix ne ressemble pas aux phrases précédentes : une seule personne doit lire.")
        return {"accepted": False, "reason": problem, "message": message, "filled": item.filled}


def complete(request, enrollment_id):
    user = request.user
    with transaction.atomic():
        item = _locked(request, enrollment_id)
        count = len(item.prompts)
        if sorted(item.filled) != list(range(count)):
            raise conflict("state_conflict", "Il reste des phrases à lire.")
        vectors = _open(user.pk, item.vectors_cipher)
        if not _same_speaker(list(vectors)):
            _end(item, "failed")
            raise ApiError("voice_inconsistent", "Les enregistrements ne semblent pas venir de la même personne. Recommencez, seul(e).", 422)
        centroid = _unit(np.mean(vectors, axis=0))
        had = enrolled(user)
        VoiceProfile.objects.update_or_create(user=user, defaults={
            "ciphertext": _seal(user.pk, centroid), "model_name": MODEL_NAME, "samples": count})
        _end(item, "done")
        record(user, "voice.reenrolled" if had else "voice.enrolled", "security", request=request)
        send(user, "security.settings_changed", params={"what": "voice_replaced" if had else "voice_enrolled"})
    return status(user)


def remove(request, secret):
    require_owner(request.user, secret)
    erase(request.user)
    record(request.user, "voice.erased", "security", request=request)
    send(request.user, "security.settings_changed", params={"what": "voice_erased"})


# --- verification ------------------------------------------------------------------------------

def _refuse(check, decision, score=None, **extra):
    check.outcome, check.score = decision, score
    check.save(update_fields=["outcome", "score"])
    return {"decision": decision, "match": False, "score": score, **extra}


def verify(user_id, data):
    """Does this recording sound like the owner of the account? Only {"decision": "match"} lets a request through.

    decision: match | mismatch | uncertain | no_profile | poor_audio | replay | locked | unavailable
    """
    user = User.objects.filter(pk=user_id).first() if user_id else None
    if user is None:
        return {"decision": "no_profile", "match": False, "score": None}
    profile = VoiceProfile.objects.filter(user=user).first()
    if profile is None:
        return {"decision": "no_profile", "match": False, "score": None}
    now = timezone.now()
    window = now - timedelta(minutes=settings.VOICEID_LOCK_MINUTES)
    recent = VoiceCheck.objects.filter(user=user, created_at__gt=window, outcome__in=["mismatch", "uncertain"])
    if recent.count() >= settings.VOICEID_MAX_FAILURES:
        return {"decision": "locked", "match": False, "score": None, "retry_after_seconds": settings.VOICEID_LOCK_MINUTES * 60}
    digest = sha256_hex(data or b"")
    try:
        with transaction.atomic():
            check = VoiceCheck.objects.create(user=user, digest=digest)
    except IntegrityError:
        return {"decision": "replay", "match": False, "score": None}
    try:
        vector, problem = _listen(data, VERIFY_MIN_SPEECH)
        if problem:
            return _refuse(check, "poor_audio", reason=problem, message=WHY[problem])
        enrolled_voice = _open(user.pk, profile.ciphertext)[0]
    except Unavailable as error:
        return _refuse(check, "unavailable", why=error.extra.get("why", ""))
    score = embedding.similarity(_unit(vector), _unit(enrolled_voice))
    if score >= settings.VOICEID_THRESHOLD:
        check.outcome, check.score = "match", score
        check.save(update_fields=["outcome", "score"])
        return {"decision": "match", "match": True, "score": score}
    if score >= settings.VOICEID_THRESHOLD - settings.VOICEID_UNCERTAIN_MARGIN:
        return _refuse(check, "uncertain", score)
    return _refuse(check, "mismatch", score)


def purge_old():
    """Replay fingerprints and old attempts are not kept forever."""
    VoiceCheck.objects.filter(created_at__lt=timezone.now() - timedelta(days=REPLAY_DAYS)).delete()
    VoiceEnrollment.objects.filter(created_at__lt=timezone.now() - timedelta(days=1)).delete()
