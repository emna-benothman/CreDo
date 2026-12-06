from django.db import models
from django.db.models import Q

from accounts.models import UUIDModel


class Family(UUIDModel):
    name = models.CharField(max_length=60)


class FamilyMember(UUIDModel):
    family = models.ForeignKey(Family, on_delete=models.CASCADE, related_name="members")
    user = models.OneToOneField("accounts.User", on_delete=models.CASCADE, related_name="membership")
    role = models.CharField(max_length=10)


class ChildRules(models.Model):
    teen = models.OneToOneField("accounts.User", primary_key=True, on_delete=models.CASCADE, related_name="rules")
    per_payment_max_millimes = models.PositiveBigIntegerField(default=10_000)
    daily_max_millimes = models.PositiveBigIntegerField(default=20_000)
    spending_frozen = models.BooleanField(default=False)
    # Categories the teenager may not spend in at all. See family.services.RESTRICTABLE.
    blocked_categories = models.JSONField(default=list, blank=True)
    version = models.PositiveIntegerField(default=1)
    updated_at = models.DateTimeField(auto_now=True)


class PairingCode(UUIDModel):
    family = models.ForeignKey(Family, on_delete=models.CASCADE)
    teen = models.ForeignKey("accounts.User", on_delete=models.CASCADE)
    code_hash = models.CharField(max_length=64, unique=True)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)


class ApprovalRequest(UUIDModel):
    PENDING = "pending"

    family = models.ForeignKey(Family, on_delete=models.CASCADE, related_name="approvals")
    teen = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="approval_requests")
    kind = models.CharField(max_length=14)  # payment | transfer | bill | money_request
    amount_millimes = models.PositiveBigIntegerField()
    label = models.CharField(max_length=80)
    note = models.CharField(max_length=140, blank=True)
    operation = models.JSONField()
    reasons = models.JSONField(default=list)
    status = models.CharField(max_length=10, default=PENDING)
    expires_at = models.DateTimeField()
    decided_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL,
                                   related_name="+")
    decided_at = models.DateTimeField(null=True, blank=True)
    transaction = models.ForeignKey("ledger.JournalTransaction", null=True, blank=True, on_delete=models.PROTECT)

    class Meta:
        constraints = [models.CheckConstraint(condition=Q(amount_millimes__gt=0), name="approval_amount_positive")]
        indexes = [models.Index(fields=["family", "status"])]
