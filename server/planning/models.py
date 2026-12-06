from django.db import models
from django.db.models import Q

from accounts.models import UUIDModel


class AllowanceSchedule(UUIDModel):
    """Pocket money paid automatically. The parent signs once, when creating or changing it."""

    FREQUENCIES = ["daily", "weekly", "monthly"]

    teen = models.OneToOneField("accounts.User", on_delete=models.CASCADE, related_name="allowance_schedule")
    parent = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="+")
    amount_millimes = models.PositiveBigIntegerField()
    frequency = models.CharField(max_length=8)
    next_date = models.DateField()
    anchor_day = models.PositiveSmallIntegerField()  # day of month the monthly schedule aims at
    active = models.BooleanField(default=True)

    class Meta:
        constraints = [models.CheckConstraint(condition=Q(amount_millimes__gt=0), name="allowance_positive")]


class AllowanceRun(UUIDModel):
    schedule = models.ForeignKey(AllowanceSchedule, on_delete=models.CASCADE, related_name="runs")
    due_date = models.DateField()
    status = models.CharField(max_length=8)  # paid | failed
    amount_millimes = models.PositiveBigIntegerField()
    transaction = models.ForeignKey("ledger.JournalTransaction", null=True, blank=True, on_delete=models.PROTECT)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["schedule", "due_date"], name="one_run_per_due_date")]


class SavingsGoal(UUIDModel):
    owner = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="savings_goals")
    name = models.CharField(max_length=60)
    target_millimes = models.PositiveBigIntegerField()
    target_date = models.DateField(null=True, blank=True)
    account = models.OneToOneField("ledger.LedgerAccount", on_delete=models.PROTECT, related_name="goal")
    milestone = models.PositiveSmallIntegerField(default=0)  # highest percentage already announced
    closed_at = models.DateTimeField(null=True, blank=True)


class Budget(UUIDModel):
    owner = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="budgets")
    category = models.CharField(max_length=20)
    monthly_limit_millimes = models.PositiveBigIntegerField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=["owner", "category"], name="one_budget_per_category")]


class UpcomingBill(UUIDModel):
    """A bill the user entered to be reminded of. CreDo cannot look bills up at a biller."""

    owner = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="upcoming_bills")
    biller = models.ForeignKey("payments.Biller", on_delete=models.PROTECT)
    reference = models.CharField(max_length=20)
    amount_millimes = models.PositiveBigIntegerField()
    due_date = models.DateField()
    monthly = models.BooleanField(default=False)
    status = models.CharField(max_length=10, default="due")  # due | paid | cancelled
    reminded_at = models.DateTimeField(null=True, blank=True)
    transaction = models.ForeignKey("ledger.JournalTransaction", null=True, blank=True, on_delete=models.PROTECT)
    previous = models.OneToOneField("self", null=True, blank=True, on_delete=models.SET_NULL, related_name="following")


class CategoryOverride(UUIDModel):
    """The user's correction of a category, for their own statistics. The journal is not rewritten,
    and spending rules keep using the shop's own category."""

    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE)
    transaction = models.ForeignKey("ledger.JournalTransaction", on_delete=models.PROTECT)
    category = models.CharField(max_length=20)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "transaction"], name="one_override_per_user")]
