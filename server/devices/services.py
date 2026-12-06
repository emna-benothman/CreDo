"""Device enrolment, revocation and step-up signatures."""
import secrets
from datetime import timedelta

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from accounts.models import Session, User
from accounts.services import check_lock, clear_failures, note_failure
from audit.services import record
from common.crypto import canonical_json, sha256_hex, verify_signature
from common.errors import ApiError, conflict, not_found
from devices import actions
from devices.models import Device, EnrollmentRequest, StepUpChallenge
from notify.services import send


def signing_message(challenge):
    return "|".join(["credo.v1", str(challenge.pk), challenge.nonce, challenge.action, challenge.payload_sha256])


def create_challenge(request, action, params):
    user, session = request.user, request.auth
    payload = actions.build(user, action, params)
    return StepUpChallenge.objects.create(
        user=user, session=session, action=action, payload=payload,
        payload_sha256=sha256_hex(canonical_json(payload)), nonce=secrets.token_urlsafe(18),
        expires_at=timezone.now() + timedelta(seconds=settings.STEPUP_SECONDS))


def require_stepup(request, action, params):
    """Verify and consume the signature in request.data['stepup']. Call inside a transaction."""
    user, session = request.user, request.auth
    proof = request.data.get("stepup")
    if not isinstance(proof, dict) or not proof.get("challenge_id") or not proof.get("signature"):
        raise ApiError("stepup_required", "Confirmez sur votre appareil.", 403, action=action)
    subject = f"stepup:{user.pk}"
    check_lock(request, subject)
    payload = actions.build(user, action, params)
    digest = sha256_hex(canonical_json(payload))
    try:
        challenge = StepUpChallenge.objects.select_for_update().filter(
            pk=proof["challenge_id"], user=user, session=session, action=action).first()
    except (ValueError, TypeError, ValidationError):  # a challenge_id that is not a UUID
        challenge = None
    valid = (challenge is not None and challenge.consumed_at is None
             and challenge.expires_at > timezone.now() and challenge.payload_sha256 == digest
             and session.device.status == Device.TRUSTED
             and verify_signature(session.device.public_key, signing_message(challenge), str(proof["signature"])))
    if not valid:
        raise StepUpFailed(subject)

    device = session.device
    if device.cooldown_until and device.cooldown_until > timezone.now():
        if (action in actions.BLOCKED_DURING_COOLDOWN
                or payload.get("amount_millimes", 0) > actions.COOLDOWN_AMOUNT_LIMIT):
            raise ApiError("cooldown", "Action bloquée temporairement après une récupération de compte.", 403,
                           until=device.cooldown_until.isoformat())
    from face.services import has_recent_check, requires_face

    if actions.ACTIONS[action][1] and requires_face(user, payload):
        if not has_recent_check(session):
            raise ApiError("face_check_required", "Vérifiez votre visage, puis recommencez.", 403)
    challenge.consumed_at = timezone.now()
    challenge.save(update_fields=["consumed_at"])
    record(user, f"stepup.{action}", "auth", challenge, request=request)
    return challenge


class StepUpFailed(ApiError):
    """Raised inside a transaction; the failure is counted after the rollback."""

    def __init__(self, subject):
        super().__init__("stepup_invalid", "Confirmation invalide ou expirée.", 403)
        self.subject = subject


def sensitive(operation, request):
    """Run a transactional operation and keep track of failed signatures."""
    try:
        with transaction.atomic():
            return operation()
    except StepUpFailed as error:
        note_failure(request, error.subject)
        record(request.user, "stepup.failed", "auth", request.auth, outcome="denied", request=request)
        send(request.user, "security.stepup_failed", params={})
        raise
    except ApiError as error:
        if error.after_rollback:
            error.after_rollback()
        raise


# --- device management -------------------------------------------------------

def _household(user):
    if user.role != User.PARENT:
        return [user.pk]
    from family.services import teens_of

    return [user.pk, *(t.pk for t in teens_of(user))]


def devices_visible_to(user):
    return Device.objects.filter(user_id__in=_household(user)).select_related("user").order_by("-last_seen_at")


def manageable_device(user, device_id):
    device = devices_visible_to(user).filter(pk=device_id).exclude(status=Device.REVOKED).first()
    if device is None:
        raise not_found()
    return device


def revoke_device(actor, device):
    now = timezone.now()
    Device.objects.filter(pk=device.pk).update(status=Device.REVOKED, revoked_at=now)
    Session.objects.filter(device=device, revoked_at__isnull=True).update(revoked_at=now)
    record(actor, "device.revoked", "device", device)
    send(actor, "security.device_revoked", "device", device.pk, {"device": device.name})


def request_enrollment(request):
    user, session = request.user, request.auth
    if session.trust == Session.FULL:
        raise conflict("state_conflict", "Cet appareil est déjà reconnu.")
    now = timezone.now()
    if EnrollmentRequest.objects.filter(user=user, status="rejected",
                                        created_at__gt=now - timedelta(minutes=15)).exists():
        raise ApiError("rate_limited", "Une demande a été refusée. Réessayez plus tard.", 429)
    # Someone who only holds the password must not be able to flood the parent with prompts.
    if EnrollmentRequest.objects.filter(user=user, created_at__gt=now - timedelta(hours=1)).count() >= 3:
        raise ApiError("rate_limited", "Trop de demandes d'accès. Réessayez dans une heure.", 429)
    EnrollmentRequest.objects.filter(user=user, device=session.device, status="pending").update(status="expired")
    code = f"{secrets.randbelow(90) + 10}"
    item = EnrollmentRequest.objects.create(
        user=user, device=session.device, match_code_hash=sha256_hex(code), expires_at=now + timedelta(minutes=5))
    send(user, "device.enrollment_requested", "enrollment", item.pk, {"device": session.device.name})
    record(user, "device.enrollment_requested", "device", item, request=request)
    return item, code


def pending_request(user, request_id):
    item = (EnrollmentRequest.objects.select_related("device")
            .filter(pk=request_id, user=user, status="pending", expires_at__gt=timezone.now()).first())
    if item is None:
        raise not_found("Demande introuvable ou expirée.")
    return item


def approve_enrollment(request, request_id, match_code):
    """One attempt only: a wrong code rejects the request."""
    item = pending_request(request.user, request_id)

    def operation():
        require_stepup(request, "device.approve", {"request_id": str(item.pk)})
        locked = EnrollmentRequest.objects.select_for_update().get(pk=item.pk)
        if locked.status != "pending":
            raise conflict("state_conflict", "Cette demande est déjà traitée.")
        matches = secrets.compare_digest(locked.match_code_hash, sha256_hex(match_code.strip()))
        locked.status, locked.decided_by = ("approved" if matches else "rejected"), request.auth.device
        locked.save(update_fields=["status", "decided_by"])
        if matches:
            device = locked.device
            device.status, device.enrolled_via, device.trusted_at = Device.TRUSTED, "device_approval", timezone.now()
            device.save(update_fields=["status", "enrolled_via", "trusted_at"])
            record(request.user, "device.approved", "device", device, request=request)
            send(request.user, "security.device_trusted", "device", device.pk, {"device": device.name})
        return matches

    matched = sensitive(operation, request)
    if not matched:
        raise ApiError("match_code_wrong", "Le code ne correspond pas. La demande est refusée.", 403)
    clear_failures(f"stepup:{request.user.pk}")


def reject_enrollment(request, request_id):
    item = pending_request(request.user, request_id)
    item.status = "rejected"
    item.save(update_fields=["status"])
    record(request.user, "device.rejected", "device", item.device, request=request)
