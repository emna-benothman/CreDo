"""Turn the feedback users agreed to share into a de-identified learning set for human review.

    python manage.py export_learning_set --out learning/2026-12.jsonl

What leaves the database: kind, language, what was said, what was expected, the tool and the engine, and a
helpful/not flag. Never the user, the family, a date or an id: names and numbers were already removed when the
feedback was written, and only users whose feedback consent is still active are included.

Nothing learns from it automatically. A person reads it, fixes the labels, adds the good cases to the held-out
command set (evaluation/commands_heldout.jsonl) or to the rules, and a change ships only if `eval_assistant`
shows no regression, amounts first (docs/improvement-loop.md).
"""
import json
from pathlib import Path

from django.core.management.base import BaseCommand

from accounts.models import Consent
from accounts.services import has_consent
from assistant.models import Feedback


class Command(BaseCommand):
    help = "Export consented, de-identified feedback as JSON lines for review and retraining."

    def add_arguments(self, parser):
        parser.add_argument("--out", required=True)

    def handle(self, *args, out, **options):
        rows, seen = [], {}
        for item in Feedback.objects.select_related("user").order_by("created_at"):
            if seen.setdefault(item.user_id, has_consent(item.user, Consent.FEEDBACK)) is False:
                continue
            rows.append({"kind": item.kind, "language": item.language, "helpful": item.helpful, "said": item.said,
                         "expected": item.expected, "tool": item.tool, "engine": item.engine})
        path = Path(out)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
        self.stdout.write(f"{len(rows)} de-identified examples written to {path}")
