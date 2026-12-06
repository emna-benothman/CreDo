"""A journal transaction as seen from one wallet."""


def transaction_row(posting):
    journal = posting.transaction
    incoming = posting.amount_millimes > 0
    order = getattr(journal, "bill_order", None)
    if journal.type == "reversal":
        status = "completed"
    elif getattr(journal, "reversal", None) is not None:
        status = "reversed"
    elif order is not None:
        status = order.status
    else:
        status = "completed"
    return {
        "id": journal.pk, "reference": journal.public_ref, "type": journal.type,
        "direction": "in" if incoming else "out", "amount_millimes": abs(posting.amount_millimes),
        "title": journal.from_label if incoming else journal.to_label,
        "category": journal.category, "memo": journal.memo, "status": status,
        "occurred_at": journal.occurred_at,
    }


def transaction_detail(posting):
    from planning.models import CategoryOverride

    journal = posting.transaction
    corrected = (CategoryOverride.objects.filter(user=posting.account.owner, transaction=journal)
                 .values_list("category", flat=True).first())
    return {**transaction_row(posting), "category": corrected or journal.category,
            "recorded_category": journal.category, "from": journal.from_label, "to": journal.to_label,
            "account_owner": posting.account.owner.display_name,
            "balance_after_millimes": posting.balance_after_millimes,
            "reverses_id": journal.reverses_id, "simulated": True}
