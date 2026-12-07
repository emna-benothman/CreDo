from django.db import models

from accounts.models import UUIDModel


class VoiceProfile(UUIDModel):
    """Who owns this account's voice: one encrypted 256-number embedding. Never a recording."""

    user = models.OneToOneField("accounts.User", on_delete=models.CASCADE, related_name="voice_profile")
    ciphertext = models.BinaryField()
    model_name = models.CharField(max_length=40)
    samples = models.PositiveSmallIntegerField()


class VoiceEnrollment(UUIDModel):
    """An enrolment in progress: the embeddings of the sentences read so far (encrypted), erased at the end."""

    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="voice_enrollments")
    auth_session = models.ForeignKey("accounts.Session", on_delete=models.CASCADE)
    prompts = models.JSONField()
    filled = models.JSONField(default=list)  # sentence numbers recorded so far
    digests = models.JSONField(default=list)  # SHA-256 of each recording, to refuse the same file twice
    vectors_cipher = models.BinaryField(null=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    status = models.CharField(max_length=8, default="open")  # open | done | failed
    expires_at = models.DateTimeField()


class VoiceCheck(UUIDModel):
    """One attempt to use the assistant by voice. No audio, no embedding: only the outcome and the score.
    The recording's SHA-256 is kept for a day so that the same upload cannot be replayed."""

    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="voice_checks")
    digest = models.CharField(max_length=64)
    outcome = models.CharField(max_length=12, default="pending")
    score = models.FloatField(null=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "digest"], name="voicecheck_one_upload")]
        indexes = [models.Index(fields=["user", "created_at"])]
