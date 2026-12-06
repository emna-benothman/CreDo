from django.db import models
from django.db.models import Q
from django.utils import timezone

from accounts.models import UUIDModel


class LedgerAccount(UUIDModel):
    WALLET, MERCHANT, BILLER, FUNDING = "wallet", "merchant", "biller", "demo_funding"
    SAVINGS = "savings"

    owner = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.PROTECT,
                              related_name="ledger_accounts")
    kind = models.CharField(max_length=14)
    label = models.CharField(max_length=80)
    currency = models.CharField(max_length=3, default="TND")
    balance_millimes = models.BigIntegerField(default=0)
    allow_negative = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(allow_negative=True) | Q(balance_millimes__gte=0),
                                   name="account_not_overdrawn"),
            models.CheckConstraint(condition=Q(allow_negative=False) | Q(kind="demo_funding"),
                                   name="only_funding_may_be_negative"),
            models.UniqueConstraint(fields=["owner"], condition=Q(kind="wallet"), name="one_wallet_per_user"),
            models.UniqueConstraint(fields=["kind"], condition=Q(kind="demo_funding"), name="one_funding_account"),
        ]


class JournalTransaction(UUIDModel):
    """Append only (database trigger). A correction is a new reversing transaction."""

    TYPES = ["topup", "allowance", "transfer", "payment", "bill", "money_request", "reversal",
             "savings_in", "savings_out"]

    type = models.CharField(max_length=14)
    initiated_by_id_value = models.UUIDField(null=True)
    category = models.CharField(max_length=20, default="other")
    memo = models.CharField(max_length=140, blank=True)
    from_label = models.CharField(max_length=80)
    to_label = models.CharField(max_length=80)
    public_ref = models.CharField(max_length=14, unique=True)
    reverses = models.OneToOneField("self", null=True, blank=True, on_delete=models.PROTECT,
                                    related_name="reversal")
    occurred_at = models.DateTimeField(default=timezone.now, db_index=True)


class Posting(models.Model):
    transaction = models.ForeignKey(JournalTransaction, on_delete=models.PROTECT, related_name="postings")
    account = models.ForeignKey(LedgerAccount, on_delete=models.PROTECT, related_name="postings")
    amount_millimes = models.BigIntegerField()
    balance_after_millimes = models.BigIntegerField()

    class Meta:
        constraints = [
            models.CheckConstraint(condition=~Q(amount_millimes=0), name="posting_not_zero"),
            models.UniqueConstraint(fields=["transaction", "account"], name="one_posting_per_account"),
        ]
        indexes = [models.Index(fields=["account", "-id"])]
