"""Registration, sign-in, sessions, recovery. All business rules live here, not in views."""
import re
import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.password_validation import validate_password
from django.db import IntegrityError, transaction
from django.utils import timezone

from accounts.models import AuthFailure, AuthNonce, Consent, RecoveryCode, Session, User
from audit.services import record
from common.crypto import load_p256_public_key, new_token, sha256_hex, verify_signature
from common.errors import ApiError, conflict, invalid
from devices.models import Device
from notify.services import send

LOCK_WINDOW = timedelta(minutes=15)
MAX_FAILURES = 5
MAX_FAILURES_PER_IP = 40
NONCE_SECONDS = 90
ADULT_AGE = 18


def normalise_login(raw):
    value = (raw or "").strip().lower()
    if "@" in value:
        if not re.fullmatch(r"[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}", value):
            raise invalid("Adresse e-mail invalide.", "login")
        return value
    digits = re.sub(r"[\s.-]", "", value)
    digits = digits.removeprefix("+216").removeprefix("00216")
    if not re.fullmatch(r"[2-9]\d{7}", digits):
        raise invalid("Saisissez un numéro tunisien à 8 chiffres ou une adresse e-mail.", "login")
    return "+216" + digits


def age_of(user):
    return None if user.birth_year is None else timezone.localdate().year - user.birth_year


def client_ip(request):
    return request.META.get("REMOTE_ADDR") if request else None


# --- lockout ----------------------------------------------------------------

def check_lock(request, subject):
    since = timezone.now() - LOCK_WINDOW
    if (AuthFailure.objects.filter(key=f"s:{subject}", at__gte=since).count() >= MAX_FAILURES
            or AuthFailure.objects.filter(key=f"ip:{client_ip(request)}", at__gte=since).count()
            >= MAX_FAILURES_PER_IP):
        raise ApiError("rate_limited", "Trop d'essais. Réessayez dans 15 minutes.", 429)


def note_failure(request, subject):
    # Called outside any transaction that is about to roll back, so the count survives.
    AuthFailure.objects.bulk_create(
        [AuthFailure(key=f"s:{subject}"), AuthFailure(key=f"ip:{client_ip(request)}")])


def clear_failures(subject):
    AuthFailure.objects.filter(key=f"s:{subject}").delete()


def warn_repeated_failures(user, subject):
    """One alert per window when someone keeps trying passwords on this account."""
    since = timezone.now() - LOCK_WINDOW
    if (AuthFailure.objects.filter(key=f"s:{subject}", at__gte=since).count() >= 3
            and not user.notifications.filter(kind="security.failed_logins", created_at__gte=since).exists()):
        send(user, "security.failed_logins", params={})


# --- device key proof ---------------------------------------------------------

def issue_nonce(public_key):
    if load_p256_public_key(public_key) is None:
        raise invalid("Clé d'appareil invalide.", "public_key")
    nonce = secrets.token_urlsafe(24)
    AuthNonce.objects.create(nonce=nonce, public_key_hash=sha256_hex(public_key),
                             expires_at=timezone.now() + timedelta(seconds=NONCE_SECONDS))
    return nonce


def auth_message(nonce):
    return f"credo.v1|auth|{nonce}"


def prove_device(device_data, nonce, signature):
    """The caller must hold the private key matching device_data['public_key']."""
    public_key = device_data["public_key"]
    used = AuthNonce.objects.filter(
        nonce=nonce, public_key_hash=sha256_hex(public_key), used_at__isnull=True,
        expires_at__gt=timezone.now(),
    ).update(used_at=timezone.now())
    if not used or not verify_signature(public_key, auth_message(nonce), signature):
        raise ApiError("device_proof_invalid", "La preuve de l'appareil a échoué. Réessayez.", 401)


def attach_device(user, device_data, *, trusted, via):
    device = Device.objects.filter(user=user, public_key=device_data["public_key"]).first()
    if device is None:
        device = Device(user=user, public_key=device_data["public_key"])
    elif device.status == Device.REVOKED:
        raise ApiError("device_revoked", "Cet appareil a été révoqué.", 403)
    device.name = device_data["name"]
    device.platform = device_data["platform"]
    device.key_tier = device_data["key_tier"]
    if trusted and device.status != Device.TRUSTED:
        device.status, device.enrolled_via, device.trusted_at = Device.TRUSTED, via, timezone.now()
    device.last_seen_at = timezone.now()
    device.save()
    return device


# --- sessions ---------------------------------------------------------------

def open_session(user, device, request):
    access, refresh = new_token("cda"), new_token("cdr")
    now = timezone.now()
    session = Session.objects.create(
        user=user, device=device,
        trust=Session.FULL if device.status == Device.TRUSTED else Session.QUARANTINED,
        access_hash=sha256_hex(access), refresh_hash=sha256_hex(refresh),
        access_expires_at=now + timedelta(seconds=settings.ACCESS_TOKEN_SECONDS),
        refresh_expires_at=now + timedelta(seconds=settings.REFRESH_TOKEN_SECONDS),
        ip=client_ip(request), user_agent=request.headers.get("User-Agent", "")[:200],
    )
    return session, access, refresh


def refresh_session(refresh_token):
    digest = sha256_hex(refresh_token)
    reused = Session.objects.filter(previous_refresh_hash=digest, revoked_at__isnull=True).first()
    if reused:
        # An old refresh token came back: assume theft and kill the session.
        revoke_session(reused)
        record(reused.user, "session.refresh_reuse", "auth", reused, outcome="denied")
        send(reused.user, "security.session_revoked", params={})
        raise ApiError("not_authenticated", "Session fermée par sécurité.", 401)
    with transaction.atomic():
        session = (Session.objects.select_for_update()
                   .filter(refresh_hash=digest, revoked_at__isnull=True,
                           refresh_expires_at__gt=timezone.now()).first())
        if session is None or not session.user.is_active or session.device.status == Device.REVOKED:
            raise ApiError("not_authenticated", "Session expirée.", 401)
        access, refresh = new_token("cda"), new_token("cdr")
        now = timezone.now()
        session.previous_refresh_hash = session.refresh_hash
        session.access_hash, session.refresh_hash = sha256_hex(access), sha256_hex(refresh)
        session.access_expires_at = now + timedelta(seconds=settings.ACCESS_TOKEN_SECONDS)
        if session.device.status == Device.TRUSTED:
            session.trust = Session.FULL  # approval of a quarantined device takes effect here
        session.save()
    return session, access, refresh


def revoke_session(session):
    Session.objects.filter(pk=session.pk, revoked_at__isnull=True).update(revoked_at=timezone.now())


# --- accounts ----------------------------------------------------------------

def new_recovery_codes(user, count=8):
    RecoveryCode.objects.filter(user=user, used_at__isnull=True).delete()
    codes = [f"{secrets.token_hex(3)}-{secrets.token_hex(3)}" for _ in range(count)]
    RecoveryCode.objects.bulk_create([RecoveryCode(user=user, code_hash=sha256_hex(c)) for c in codes])
    return codes


def register_parent(request, data):
    from family.services import create_family
    from ledger.services import wallet_of

    login = normalise_login(data["login"])
    year = timezone.localdate().year
    if not year - 100 <= data["birth_year"] <= year - ADULT_AGE:
        raise invalid("Un compte parent est réservé aux adultes.", "birth_year")
    validate_password(data["password"])
    prove_device(data["device"], data["nonce"], data["signature"])
    try:
        with transaction.atomic():
            user = User.objects.create_user(
                role=User.PARENT, login=login, password=data["password"],
                display_name=data["display_name"].strip(), birth_year=data["birth_year"])
            create_family(user, data.get("family_name") or f"Famille de {user.display_name}")
            wallet_of(user)
            if data.get("questionnaire"):
                from accounts import questionnaire

                questionnaire.apply(user, data["questionnaire"])
            device = attach_device(user, data["device"], trusted=True, via="signup")
            codes = new_recovery_codes(user)
            session, access, refresh = open_session(user, device, request)
            record(user, "account.registered", "auth", user, request=request)
    except IntegrityError:
        raise conflict("login_taken", "Un compte existe déjà avec cet identifiant.")
    return session, access, refresh, codes


def login_parent(request, data):
    login = normalise_login(data["login"])
    check_lock(request, login)
    user = User.objects.filter(login=login, role=User.PARENT, is_active=True).first()
    if user is None:
        make_password(data["password"])  # keep timing similar for unknown accounts
    if user is None or not user.check_password(data["password"]):
        note_failure(request, login)
        if user:
            record(user, "auth.password_failed", "auth", user, outcome="denied", request=request)
            warn_repeated_failures(user, login)
        raise ApiError("invalid_credentials", "Identifiant ou mot de passe incorrect.", 401)
    prove_device(data["device"], data["nonce"], data["signature"])
    with transaction.atomic():
        user = User.objects.select_for_update().get(pk=user.pk)
        bootstrap = user.allow_first_device and not user.devices.filter(status=Device.TRUSTED).exists()
        device = attach_device(user, data["device"], trusted=bootstrap, via="signup")
        if bootstrap:
            user.allow_first_device = False
            user.save(update_fields=["allow_first_device"])
        session, access, refresh = open_session(user, device, request)
        clear_failures(login)
        record(user, "auth.login", "auth", device, request=request, meta={"trust": session.trust})
        if session.trust == Session.QUARANTINED:
            send(user, "device.new_login", "device", device.pk,
                 {"device": device.name, "platform": device.platform})
    # Every new parent session gets its own playful (simulated) bill reminder. Outside the transaction
    # above and never raising: a sign-in does not depend on it. Teenagers sign in by PIN, never here.
    from notify import greetings

    greetings.start(session)
    return session, access, refresh


def pair_teen(request, data):
    from family.services import consume_pairing_code

    subject = f"pair:{client_ip(request)}"
    check_lock(request, subject)
    prove_device(data["device"], data["nonce"], data["signature"])
    try:
        with transaction.atomic():
            teen = consume_pairing_code(data["pairing_code"])
            teen.pin_hash = make_password(data["pin"])
            teen.save(update_fields=["pin_hash"])
            device = attach_device(teen, data["device"], trusted=True, via="pairing")
            session, access, refresh = open_session(teen, device, request)
            record(teen, "auth.paired", "device", device, request=request)
            from family.services import parents_of

            for parent in parents_of(teen):
                send(parent, "device.teen_paired", "device", device.pk,
                     {"teen": teen.display_name, "device": device.name})
    except ApiError as error:
        if error.code == "pairing_invalid":
            note_failure(request, subject)
        raise
    return session, access, refresh


def pin_login(request, data):
    subject = f"pin:{data['device']['public_key'][-32:]}"
    check_lock(request, subject)
    device = (Device.objects.select_related("user")
              .filter(public_key=data["device"]["public_key"], status=Device.TRUSTED,
                      user__role=User.TEEN, user__is_active=True).first())
    prove_device(data["device"], data["nonce"], data["signature"])
    if device is None or not check_password(data["pin"], device.user.pin_hash):
        note_failure(request, subject)
        raise ApiError("invalid_credentials", "Code PIN incorrect ou appareil inconnu.", 401)
    session, access, refresh = open_session(device.user, device, request)
    clear_failures(subject)
    record(device.user, "auth.pin_login", "auth", device, request=request)
    return session, access, refresh


def change_password(request, current, new):
    """Needs the current password and the device signature. Every other session is closed."""
    from devices.services import require_stepup, sensitive

    user = request.user
    subject = f"password:{user.pk}"
    check_lock(request, subject)
    if not user.check_password(current):
        note_failure(request, subject)
        raise ApiError("invalid_credentials", "Mot de passe actuel incorrect.", 401)
    if current == new:
        raise invalid("Choisissez un nouveau mot de passe.", "new_password")
    validate_password(new, user)

    def operation():
        require_stepup(request, "password.change", {})
        user.set_password(new)
        user.save(update_fields=["password"])
        closed = revoke_other_sessions(user, request.auth)
        record(user, "auth.password_changed", "auth", user, request=request)
        send(user, "security.password_changed", params={})
        return closed

    closed = sensitive(operation, request)
    clear_failures(subject)
    return closed


def revoke_other_sessions(user, current):
    return (Session.objects.filter(user=user, revoked_at__isnull=True).exclude(pk=current.pk)
            .update(revoked_at=timezone.now()))


def redeem_recovery_code(request, code):
    user, session = request.user, request.auth
    subject = f"recovery:{user.pk}"
    check_lock(request, subject)
    with transaction.atomic():
        found = (RecoveryCode.objects.select_for_update()
                 .filter(user=user, code_hash=sha256_hex(code.strip().lower()), used_at__isnull=True).first())
        if found:
            now = timezone.now()
            found.used_at = now
            found.save(update_fields=["used_at"])
            device = session.device
            device.status, device.enrolled_via, device.trusted_at = Device.TRUSTED, "recovery", now
            device.cooldown_until = now + timedelta(seconds=settings.RECOVERY_COOLDOWN_SECONDS)
            device.save()
            Session.objects.filter(pk=session.pk).update(trust=Session.FULL)
            session.trust = Session.FULL
            record(user, "auth.recovery_used", "device", device, request=request)
            send(user, "device.recovered", "device", device.pk, {"device": device.name})
    if not found:
        note_failure(request, subject)
        raise ApiError("invalid_credentials", "Code de récupération incorrect.", 401)
    return device


# --- consent ------------------------------------------------------------------

def has_consent(user, purpose):
    return Consent.objects.filter(user=user, purpose=purpose, withdrawn_at__isnull=True,
                                  policy_version=Consent.POLICY_VERSION).exists()


def grant_consent(user, purpose):
    if purpose == Consent.FACE and (user.role != User.PARENT or (age_of(user) or 0) < ADULT_AGE):
        raise ApiError("forbidden", "L'analyse du visage est réservée aux adultes.", 403)
    if not has_consent(user, purpose):
        Consent.objects.create(user=user, purpose=purpose)
        record(user, "consent.granted", "privacy", user, meta={"purpose": purpose})


@transaction.atomic
def withdraw_consent(user, purpose):
    Consent.objects.filter(user=user, purpose=purpose, withdrawn_at__isnull=True).update(
        withdrawn_at=timezone.now())
    if purpose == Consent.FACE:
        from face.services import erase_face_data

        erase_face_data(user)
        send(user, "security.settings_changed", params={"what": "face_erased"})
    elif purpose == Consent.SPEAKER:
        from voiceid.services import erase

        erase(user)
        send(user, "security.settings_changed", params={"what": "voice_erased"})
    elif purpose == Consent.FEEDBACK:
        user.feedback.all().delete()
    record(user, "consent.withdrawn", "privacy", user, meta={"purpose": purpose})
