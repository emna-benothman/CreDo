from django.db import models
from django.db.models import Q

from accounts.models import UUIDModel


class QrCode(UUIDModel):
    MERCHANT, RECEIVE, REQUEST = "merchant", "receive", "request"

    kind = models.CharField(max_length=8)
    token_hash = models.CharField(max_length=64, unique=True)
    merchant = models.ForeignKey("payments.Merchant", null=True, blank=True, on_delete=models.CASCADE)
    recipient = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.CASCADE)
    amount_millimes = models.PositiveBigIntegerField(null=True, blank=True)
    note = models.CharField(max_length=140, blank=True)
    single_use = models.BooleanField(default=False)
    expires_at = models.DateTimeField(null=True, blank=True)
    used_at = models.DateTimeField(null=True, blank=True)
    # The first person to scan a code owns it. Nobody else can scan it, and the owner has
    # qr.services.SCAN_SECONDS left to pay: a scanned code never comes back to life.
    claimed_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL,
                                   related_name="claimed_codes")
    claimed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [models.CheckConstraint(
            condition=(Q(merchant__isnull=False, recipient__isnull=True)
                       | Q(merchant__isnull=True, recipient__isnull=False)),
            name="qr_has_one_target")]
