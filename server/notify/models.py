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
