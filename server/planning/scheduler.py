"""Everything that is due by time. There is no job server: requests that show money or
notices call this, and `manage.py run_scheduled --loop` (started by scripts/serve.py)
covers the case where nobody opens the app."""
from django.core.cache import cache

from payments.bills import settle_due

EVERY_SECONDS = 20


def run_due(force=False):
    settle_due()
    if not force and not cache.add("credo.scheduler", 1, EVERY_SECONDS):
        return
    from assistant.services import purge_expired
    from planning.services import remind_due_bills, run_due_allowances

    run_due_allowances()
    remind_due_bills()
    purge_expired()
