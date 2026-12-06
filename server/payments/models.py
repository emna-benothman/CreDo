from django.db import models

from accounts.models import UUIDModel


class Merchant(models.Model):
    name = models.CharField(max_length=80, unique=True)
    category = models.CharField(max_length=20)
    account = models.OneToOneField("ledger.LedgerAccount", on_delete=models.PROTECT)


class Biller(models.Model):
    """A simulated biller. CreDo has no connection to the named companies."""

    code = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=60)
    kind = models.CharField(max_length=6)  # bill | topup
    icon = models.CharField(max_length=10)
    reference_label = models.CharField(max_length=60)
    reference_regex = models.CharField(max_length=40)
    account = models.OneToOneField("ledger.LedgerAccount", on_delete=models.PROTECT)


class BillOrder(UUIDModel):
    transaction = models.OneToOneField("ledger.JournalTransaction", on_delete=models.PROTECT,
                                       related_name="bill_order")
    payer = models.ForeignKey("accounts.User", on_delete=models.PROTECT)
    biller = models.ForeignKey(Biller, on_delete=models.PROTECT)
    reference = models.CharField(max_length=20)
    status = models.CharField(max_length=10, default="processing")  # processing | completed | failed
    settle_after = models.DateTimeField()


class IdempotencyRecord(UUIDModel):
    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE)
    key = models.CharField(max_length=64)
    request_sha256 = models.CharField(max_length=64)
    response_status = models.PositiveSmallIntegerField(default=0)
    response_body = models.JSONField(default=dict)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "key"], name="idempotency_user_key")]
