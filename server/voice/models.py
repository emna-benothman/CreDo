from django.db import models

from accounts.models import UUIDModel


class Transcription(UUIDModel):
    """How much a transcription can be trusted. Neither the audio nor the words are kept:
    only a hash, to tell whether the user corrected the text before sending it."""

    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="transcriptions")
    language = models.CharField(max_length=3)
    engine = models.CharField(max_length=10)
    band = models.CharField(max_length=6)  # high | review | reject
    text_sha256 = models.CharField(max_length=64)
