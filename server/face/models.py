from django.db import models

from accounts.models import UUIDModel


class FaceTemplate(UUIDModel):
    """An encrypted 128-number description of one adult's face. Never a photograph."""

    user = models.OneToOneField("accounts.User", on_delete=models.CASCADE, related_name="face_template")
    ciphertext = models.BinaryField()
    model_name = models.CharField(max_length=40)


class LivenessSession(UUIDModel):
    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE)
    auth_session = models.ForeignKey("accounts.Session", on_delete=models.CASCADE)
    purpose = models.CharField(max_length=6)  # enroll | verify
    challenges = models.JSONField()
    next_step = models.PositiveSmallIntegerField(default=0)
    attempts = models.PositiveSmallIntegerField(default=0)
    frame_hashes = models.JSONField(default=list)
    vectors_cipher = models.BinaryField(null=True)  # erased when the session ends
    spoof_margins = models.JSONField(default=list)
    status = models.CharField(max_length=8, default="open")  # open | passed | failed
    expires_at = models.DateTimeField()


class FaceCheck(UUIDModel):
    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE)
    auth_session = models.ForeignKey("accounts.Session", on_delete=models.CASCADE)
    passed = models.BooleanField()
    similarity = models.FloatField()
