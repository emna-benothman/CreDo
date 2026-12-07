import uuid

from django.contrib.auth.models import AbstractBaseUser, BaseUserManager
from django.db import models


class UUIDModel(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        abstract = True


class UserManager(BaseUserManager):
    def create_user(self, *, role, display_name, login=None, password=None, **extra):
        user = self.model(role=role, display_name=display_name, login=login, **extra)
        if password:
            user.set_password(password)
        else:
            user.set_unusable_password()
        user.save(using=self._db)
        return user


class User(AbstractBaseUser):
    PARENT, TEEN = "parent", "teen"
    ROLES = [(PARENT, "Parent"), (TEEN, "Adolescent")]
    LANGUAGES = [("fr", "Français"), ("aeb", "Derja"), ("en", "English")]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)
    login = models.CharField(max_length=120, unique=True, null=True, blank=True)  # parents only
    role = models.CharField(max_length=10, choices=ROLES)
    display_name = models.CharField(max_length=60)
    birth_year = models.PositiveSmallIntegerField(null=True, blank=True)
    language = models.CharField(max_length=3, choices=LANGUAGES, default="fr")
    governorate = models.CharField(max_length=40, blank=True)
    pin_hash = models.CharField(max_length=200, blank=True)
    is_active = models.BooleanField(default=True)
    # Set only by the demo seed so that a seeded parent can trust a first phone.
    allow_first_device = models.BooleanField(default=False)
    face_required_for_sensitive = models.BooleanField(default=False)
    # Answers to the sign-up questionnaire (accounts.questionnaire). Empty for older accounts.
    onboarding = models.JSONField(default=dict, blank=True)

    USERNAME_FIELD = "id"
    objects = UserManager()


class Session(UUIDModel):
    FULL, QUARANTINED = "full", "quarantined"

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="sessions")
    device = models.ForeignKey("devices.Device", on_delete=models.CASCADE, related_name="sessions")
    access_hash = models.CharField(max_length=64, unique=True)
    refresh_hash = models.CharField(max_length=64, unique=True)
    previous_refresh_hash = models.CharField(max_length=64, blank=True, db_index=True)
    trust = models.CharField(max_length=12, default=FULL)
    access_expires_at = models.DateTimeField()
    refresh_expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=200, blank=True)
    last_seen_at = models.DateTimeField(auto_now_add=True)


class AuthNonce(UUIDModel):
    """Proof of possession of a device key at sign-in. Single use."""

    nonce = models.CharField(max_length=64, unique=True)
    public_key_hash = models.CharField(max_length=64)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)


class AuthFailure(models.Model):
    key = models.CharField(max_length=160, db_index=True)
    at = models.DateTimeField(auto_now_add=True, db_index=True)


class RecoveryCode(UUIDModel):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="recovery_codes")
    code_hash = models.CharField(max_length=64)
    used_at = models.DateTimeField(null=True, blank=True)


class Consent(UUIDModel):
    CAMERA_QR = "camera_qr"
    FACE = "face_processing"
    VOICE = "voice_processing"
    FEEDBACK = "feedback"
    CLOUD = "assistant_cloud"
    SPEAKER = "speaker_profile"
    PURPOSES = [(CAMERA_QR, "Caméra pour les QR codes"), (FACE, "Analyse du visage"),
                (VOICE, "Reconnaissance vocale (audio traité puis effacé)"),
                (FEEDBACK, "Envoi de retours pour améliorer l'assistant"),
                (CLOUD, "Assistant en ligne : mes messages sont envoyés à un service externe"),
                (SPEAKER, "Empreinte vocale : un profil chiffré de ma voix, sans enregistrement")]
    POLICY_VERSION = "2026-12-05"

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="consents")
    purpose = models.CharField(max_length=30, choices=PURPOSES)
    policy_version = models.CharField(max_length=20, default=POLICY_VERSION)
    withdrawn_at = models.DateTimeField(null=True, blank=True)
