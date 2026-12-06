from django.db import models


class AvatarProfile(models.Model):
    user = models.OneToOneField("accounts.User", primary_key=True, on_delete=models.CASCADE,
                                related_name="avatar")
    method = models.CharField(max_length=16, default="manual")
    appearance = models.JSONField()
    version = models.PositiveIntegerField(default=1)
    snapshot = models.TextField(blank=True)  # JPEG data URL of the saved appearance
    updated_at = models.DateTimeField(auto_now=True)
