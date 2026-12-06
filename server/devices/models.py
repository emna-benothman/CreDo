from django.db import models

from accounts.models import UUIDModel


class Device(UUIDModel):
    PENDING, TRUSTED, REVOKED = "pending", "trusted", "revoked"

    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="devices")
    name = models.CharField(max_length=80)
    platform = models.CharField(max_length=10)
    public_key = models.CharField(max_length=200)
    # Declared by the app. Without attestation the server cannot prove it.
    key_tier = models.CharField(max_length=16, default="software")
    status = models.CharField(max_length=8, default=PENDING)
    enrolled_via = models.CharField(max_length=16, blank=True)
    trusted_at = models.DateTimeField(null=True, blank=True)
    cooldown_until = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    last_seen_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "public_key"], name="device_user_key")]


class EnrollmentRequest(UUIDModel):
    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE)
    device = models.ForeignKey(Device, on_delete=models.CASCADE)
    match_code_hash = models.CharField(max_length=64)
    status = models.CharField(max_length=10, default="pending")
    expires_at = models.DateTimeField()
    decided_by = models.ForeignKey(Device, null=True, blank=True, on_delete=models.SET_NULL,
                                   related_name="+")


class StepUpChallenge(UUIDModel):
    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE)
    session = models.ForeignKey("accounts.Session", on_delete=models.CASCADE)
    action = models.CharField(max_length=40)
    payload = models.JSONField()
    payload_sha256 = models.CharField(max_length=64)
    nonce = models.CharField(max_length=64)
    expires_at = models.DateTimeField()
    consumed_at = models.DateTimeField(null=True, blank=True)
