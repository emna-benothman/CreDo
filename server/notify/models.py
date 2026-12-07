from django.db import models

from accounts.models import UUIDModel


class Notification(UUIDModel):
    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="notifications")
    kind = models.CharField(max_length=40)
    ref_type = models.CharField(max_length=20, blank=True)
    ref_id = models.CharField(max_length=40, blank=True)
    params = models.JSONField(default=dict)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["user", "-created_at"])]


class SessionGreeting(UUIDModel):
    """The simulated STEG/SONEDE reminder drawn when a parent signs in: one row per session, never more.

    The unique session is what makes "once per session" true however often the app asks. The voice, the
    toast and the notification all read this row, so they always agree on provider and amount.
    """

    session = models.OneToOneField("accounts.Session", on_delete=models.CASCADE, related_name="greeting")
    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="greetings")
    provider = models.CharField(max_length=10)  # steg | sonede
    amount_millimes = models.PositiveBigIntegerField()
    variant = models.PositiveSmallIntegerField()
    display = models.TextField()
    spoken = models.TextField()
    title = models.CharField(max_length=80)
    body = models.CharField(max_length=300)
    shown_at = models.DateTimeField(null=True, blank=True)   # the app took it (toast and voice start here)
    voiced_at = models.DateTimeField(null=True, blank=True)  # the server voice was handed out

    class Meta:
        indexes = [models.Index(fields=["user", "-created_at"])]
