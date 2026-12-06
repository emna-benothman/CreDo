from rest_framework import serializers
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle

from accounts import questionnaire, services
from accounts.models import Consent, Session, User
from accounts.permissions import AnySession, FullSession
from accounts.presenters import me_payload, session_payload
from audit.services import record
from common.errors import ApiError, not_found
from common.fields import validated

GOVERNORATES = [
    "Tunis", "Ariana", "Ben Arous", "Manouba", "Nabeul", "Zaghouan", "Bizerte", "Béja", "Jendouba",
    "Le Kef", "Siliana", "Sousse", "Monastir", "Mahdia", "Sfax", "Kairouan", "Kasserine",
    "Sidi Bouzid", "Gabès", "Médenine", "Tataouine", "Gafsa", "Tozeur", "Kébili",
]


class AuthThrottle(ScopedRateThrottle):
    scope = "anon_auth"

    def allow_request(self, request, view):
        self.rate = self.get_rate()
        self.num_requests, self.duration = self.parse_rate(self.rate)
        return super(ScopedRateThrottle, self).allow_request(request, view)

    def get_cache_key(self, request, view):
        return f"auth:{self.get_ident(request)}"


def public(view):
    """An endpoint reachable without a session (and ignoring any stale token)."""
    return authentication_classes([])(permission_classes([])(view))


class DeviceSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=80)
    platform = serializers.ChoiceField(["ios", "android", "web"])
    public_key = serializers.CharField(max_length=200)
    key_tier = serializers.ChoiceField(["software", "secure_enclave"], default="software")


class ProofSerializer(serializers.Serializer):
    device = DeviceSerializer()
    nonce = serializers.CharField(max_length=64)
    signature = serializers.CharField(max_length=200)


class RegisterSerializer(ProofSerializer):
    login = serializers.CharField(max_length=120)
    password = serializers.CharField(max_length=128, trim_whitespace=False)
    display_name = serializers.CharField(min_length=2, max_length=60)
    birth_year = serializers.IntegerField()
    family_name = serializers.CharField(max_length=60, required=False, allow_blank=True)
    questionnaire = serializers.DictField(required=False)


class LoginSerializer(ProofSerializer):
    login = serializers.CharField(max_length=120)
    password = serializers.CharField(max_length=128, trim_whitespace=False)


class PinSerializer(ProofSerializer):
    pin = serializers.RegexField(r"^\d{6}$", error_messages={"invalid": "Le code PIN comporte 6 chiffres."})


class PairSerializer(PinSerializer):
    pairing_code = serializers.CharField(max_length=20)

    def validate_pin(self, value):
        if len(set(value)) == 1 or value in ("123456", "654321"):
            raise serializers.ValidationError("Choisissez un code moins facile à deviner.")
        return value


class NonceSerializer(serializers.Serializer):
    public_key = serializers.CharField(max_length=200)


class RefreshSerializer(serializers.Serializer):
    refresh_token = serializers.CharField(max_length=100)


class ProfileSerializer(serializers.Serializer):
    display_name = serializers.CharField(min_length=2, max_length=60, required=False)
    language = serializers.ChoiceField(["fr", "aeb", "en"], required=False)
    governorate = serializers.ChoiceField(GOVERNORATES, required=False, allow_blank=True)


class ConsentSerializer(serializers.Serializer):
    purpose = serializers.ChoiceField([p for p, _ in Consent.PURPOSES])


class RecoverySerializer(serializers.Serializer):
    recovery_code = serializers.CharField(max_length=30)


@api_view(["POST"])
@public
@throttle_classes([AuthThrottle])
def nonce(request):
    data = validated(NonceSerializer, request.data)
    return Response({"nonce": services.issue_nonce(data["public_key"])})


@api_view(["POST"])
@public
@throttle_classes([AuthThrottle])
def register(request):
    data = validated(RegisterSerializer, request.data)
    if "questionnaire" in data:
        data["questionnaire"] = questionnaire.clean(data["questionnaire"], GOVERNORATES)
    session, access, refresh, codes = services.register_parent(request, data)
    return Response({**session_payload(session, access, refresh), "recovery_codes": codes}, status=201)


@api_view(["POST"])
@public
@throttle_classes([AuthThrottle])
def login(request):
    return Response(session_payload(*services.login_parent(request, validated(LoginSerializer, request.data))))


@api_view(["POST"])
@public
@throttle_classes([AuthThrottle])
def pair(request):
    return Response(session_payload(*services.pair_teen(request, validated(PairSerializer, request.data))),
                    status=201)


@api_view(["POST"])
@public
@throttle_classes([AuthThrottle])
def pin_login(request):
    return Response(session_payload(*services.pin_login(request, validated(PinSerializer, request.data))))


@api_view(["POST"])
@public
@throttle_classes([AuthThrottle])
def refresh(request):
    data = validated(RefreshSerializer, request.data)
    return Response(session_payload(*services.refresh_session(data["refresh_token"])))


@api_view(["POST"])
@permission_classes([AnySession])
def logout(request):
    services.revoke_session(request.auth)
    record(request.user, "auth.logout", "auth", request.auth, request=request)
    return Response(status=204)


@api_view(["POST"])
@permission_classes([AnySession])
def recovery(request):
    services.redeem_recovery_code(request, validated(RecoverySerializer, request.data)["recovery_code"])
    return Response(me_payload(request.user, request.auth))


@api_view(["GET", "PATCH"])
@permission_classes([AnySession])
def me(request):
    if request.method == "PATCH":
        FullSession().has_permission(request, None)
        data = validated(ProfileSerializer, request.data)
        for key, value in data.items():
            setattr(request.user, key, value)
        if data:
            request.user.save(update_fields=list(data))
    return Response(me_payload(request.user, request.auth))


@api_view(["GET"])
def sessions(request):
    users = [request.user.pk]
    if request.user.role == User.PARENT:
        from family.services import teens_of

        users += [t.pk for t in teens_of(request.user)]
    rows = (Session.objects.filter(user_id__in=users, revoked_at__isnull=True)
            .select_related("device", "user").order_by("-last_seen_at"))
    return Response({"results": [{
        "id": s.id, "user": s.user.display_name, "user_id": s.user_id, "device": s.device.name,
        "platform": s.device.platform, "trust": s.trust, "last_seen_at": s.last_seen_at,
        "current": s.pk == request.auth.pk,
    } for s in rows]})


@api_view(["DELETE"])
def session_detail(request, session_id):
    owners = [request.user.pk]
    if request.user.role == User.PARENT:
        from family.services import teens_of

        owners += [t.pk for t in teens_of(request.user)]
    session = Session.objects.filter(pk=session_id, user_id__in=owners).first()
    if session is None:
        raise not_found()
    services.revoke_session(session)
    record(request.user, "session.revoked", "auth", session, request=request)
    return Response(status=204)


class PasswordSerializer(serializers.Serializer):
    current_password = serializers.CharField(max_length=128, trim_whitespace=False)
    new_password = serializers.CharField(max_length=128, trim_whitespace=False)


@api_view(["POST"])
def password(request):
    FullSession().has_permission(request, None)
    if request.user.role != User.PARENT:
        raise ApiError("forbidden", "Réservé au parent.", 403)
    data = validated(PasswordSerializer, request.data)
    closed = services.change_password(request, data["current_password"], data["new_password"])
    return Response({"sessions_closed": closed})


@api_view(["POST"])
def revoke_others(request):
    """Protective, so deliberately easy: closes every session of this account but this one."""
    closed = services.revoke_other_sessions(request.user, request.auth)
    record(request.user, "session.revoked_others", "auth", request.auth, request=request, meta={"count": closed})
    return Response({"sessions_closed": closed})


@api_view(["GET", "POST"])
def consents(request):
    if request.method == "POST":
        services.grant_consent(request.user, validated(ConsentSerializer, request.data)["purpose"])
    return Response({
        "policy_version": Consent.POLICY_VERSION,
        "results": [{"purpose": p, "label": label, "granted": services.has_consent(request.user, p)}
                    for p, label in Consent.PURPOSES],
    })


@api_view(["DELETE", "POST"])
def consent_detail(request, purpose):
    """Withdraw a consent. POST is accepted because the face requirement may need a password."""
    if purpose not in dict(Consent.PURPOSES):
        raise not_found()
    if purpose == Consent.FACE:
        from face.views import require_password_if_protected

        require_password_if_protected(request)
    services.withdraw_consent(request.user, purpose)
    return Response(status=204)


@api_view(["PUT"])
def my_questionnaire(request):
    """Answer (or change the answers to) the sign-up questions after the account exists."""
    answers = questionnaire.clean(request.data, GOVERNORATES)
    questionnaire.apply(request.user, answers)
    return Response(me_payload(request.user, request.auth))


@api_view(["GET"])
@public
def reference(request):
    return Response({"governorates": GOVERNORATES, "questions": questionnaire.QUESTIONS})
