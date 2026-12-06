from django.db import models

from accounts.models import UUIDModel


class AuditEvent(UUIDModel):
    """Append only: a database trigger refuses updates and deletes."""

    actor_id_value = models.UUIDField(null=True, db_index=True)
    device_id_value = models.UUIDField(null=True)
    category = models.CharField(max_length=12)
    action = models.CharField(max_length=60)
    object_type = models.CharField(max_length=40, blank=True)
    object_id = models.CharField(max_length=40, blank=True)
    outcome = models.CharField(max_length=8, default="ok")
    meta = models.JSONField(default=dict)
    ip = models.GenericIPAddressField(null=True)

    class Meta:
        indexes = [models.Index(fields=["actor_id_value", "-created_at"])]
