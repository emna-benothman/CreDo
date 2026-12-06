"""Simulated bill settlement. No biller is contacted.

A bill is debited at once and shows "processing". A little later it completes, or,
when the reference ends in 0000, fails and is refunded by a reversing entry.
"""
from django.db import transaction
from django.utils import timezone

from audit.services import record
from ledger import services as ledger
from notify.services import send
from payments.models import BillOrder
from planning.services import reopen_bill

FAIL_SUFFIX = "0000"


def settle_due():
    due = BillOrder.objects.filter(status="processing", settle_after__lte=timezone.now()).values_list("pk", flat=True)
    for pk in list(due):
        _settle(pk)


@transaction.atomic
def _settle(pk):
    order = (BillOrder.objects.select_for_update(of=("self",), skip_locked=True)
             .select_related("transaction", "payer", "biller")
             .filter(pk=pk, status="processing").first())
    if order is None:
        return
    original = order.transaction
    amount = -original.postings.get(account__owner=order.payer).amount_millimes
    if order.reference.endswith(FAIL_SUFFIX):
        refund = ledger.post(
            "reversal", [(order.biller.account, -amount), (ledger.wallet_of(order.payer), amount)],
            from_label=order.biller.name, to_label=order.payer.display_name, category="bills",
            memo=f"Remboursement {original.public_ref} (simulation)", reverses=original)
        order.status = "failed"
        reopen_bill(original)
        record(order.payer, "money.bill_failed", "money", refund, meta={"amount": amount})
    else:
        order.status = "completed"
    order.save(update_fields=["status"])
    send(order.payer, f"bill.{order.status}", "transaction", original.pk,
         {"biller": order.biller.name, "amount_millimes": amount})
