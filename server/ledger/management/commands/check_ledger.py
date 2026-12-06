from django.core.management.base import BaseCommand, CommandError

from ledger.models import JournalTransaction, LedgerAccount
from ledger.services import discrepancies


class Command(BaseCommand):
    help = "Recompute every balance from the journal."

    def handle(self, *args, **options):
        problems = discrepancies()
        if problems:
            raise CommandError("\n".join(problems))
        self.stdout.write(f"Ledger consistent: {LedgerAccount.objects.count()} accounts, "
                          f"{JournalTransaction.objects.count()} transactions, 0 discrepancy.")
