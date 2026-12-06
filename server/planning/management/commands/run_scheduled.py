import time

from django.core.management.base import BaseCommand

from planning.scheduler import run_due


class Command(BaseCommand):
    help = "Pay due allowances, send bill reminders and apply retention limits."

    def add_arguments(self, parser):
        parser.add_argument("--loop", action="store_true", help="repeat every 60 seconds")

    def handle(self, *args, **options):
        while True:
            try:
                run_due(force=True)
            except Exception as error:  # keep running; the next pass may succeed
                self.stderr.write(f"scheduled tasks failed: {error!r}")
                if not options["loop"]:
                    raise
            if not options["loop"]:
                return
            time.sleep(60)
