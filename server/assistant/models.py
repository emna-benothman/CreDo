from django.db import models

from accounts.models import UUIDModel


class AssistantMessage(UUIDModel):
    """Conversation history, kept 30 days and deletable. Only assistant rows can be spoken."""

    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="assistant_messages")
    role = models.CharField(max_length=9)  # user | assistant
    text = models.CharField(max_length=2000)
    speech = models.CharField(max_length=2000, blank=True)
    language = models.CharField(max_length=3)
    tool = models.CharField(max_length=30, blank=True)
    engine = models.CharField(max_length=8, blank=True)

    class Meta:
        indexes = [models.Index(fields=["user", "-created_at"])]


class AssistantAction(UUIDModel):
    """Something the assistant prepared. Nothing happens until the user confirms it."""

    PENDING = "pending"

    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="assistant_actions")
    kind = models.CharField(max_length=20)
    data = models.JSONField()  # the facts the proposal is rebuilt from
    language = models.CharField(max_length=3)
    source = models.CharField(max_length=5, default="text")
    requires_retype = models.BooleanField(default=False)
    status = models.CharField(max_length=10, default=PENDING)  # pending | executed | cancelled | replaced
    expires_at = models.DateTimeField()


class Feedback(UUIDModel):
    """A user's report. Stored only with consent, names and numbers removed, kept 90 days.
    It is read by people to write tests and rules. Nothing learns from it automatically."""

    KINDS = ["transcription", "answer", "categorization", "recommendation"]

    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="feedback")
    kind = models.CharField(max_length=16)
    helpful = models.BooleanField(default=False)
    language = models.CharField(max_length=3)
    said = models.CharField(max_length=500, blank=True)
    expected = models.CharField(max_length=500, blank=True)
    tool = models.CharField(max_length=30, blank=True)
    engine = models.CharField(max_length=8, blank=True)
