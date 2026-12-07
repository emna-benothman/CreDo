"""What the API says about users and sessions."""
from accounts import questionnaire
from accounts.models import Session
from accounts.services import age_of
from voiceid import services as voiceid_services


def me_payload(user, session):
    base = {"id": user.id, "role": user.role, "display_name": user.display_name}
    if session.trust != Session.FULL:
        # A password alone reveals the name and nothing else.
        return {**base, "trust": session.trust, "device_id": session.device_id}
    from avatar.services import appearance_of
    from family.services import family_of

    family = family_of(user)
    return {
        **base,
        "trust": session.trust,
        "device_id": session.device_id,
        "login": user.login,
        "language": user.language,
        "governorate": user.governorate,
        "age": age_of(user),
        "family": None if family is None else {"id": family.id, "name": family.name},
        "avatar": appearance_of(user),
        "face_required_for_sensitive": user.face_required_for_sensitive,
        "voice_enrolled": voiceid_services.enrolled(user),
        "onboarding": user.onboarding or None,
        "next_steps": questionnaire.next_steps(user) if user.onboarding else [],
        "cooldown_until": session.device.cooldown_until,
    }


def session_payload(session, access, refresh):
    return {"access_token": access, "refresh_token": refresh, "trust": session.trust,
            "device_id": session.device_id, "user": me_payload(session.user, session)}
