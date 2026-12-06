"""Measure how often a message is understood, on a fixed set of typed commands.

    python manage.py eval_assistant                      # the deterministic rules
    python manage.py eval_assistant --engine llm         # the configured language model
    python manage.py eval_assistant --show-errors

Counts carry a 95 % Wilson interval. The set is small and written by the developers:
it does not represent Tunisian users.
"""
import json
import math
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from assistant import amounts, intents, llm
from assistant.choice import Choice

DATA = Path(settings.BASE_DIR) / "evaluation"
FAMILY = [("p", "Leïla", "parent"), ("t", "Adam", "teen")]
SUBJECT_KEYS = ("subject", "child", "recipient")
MONEY = {"prepare_transfer", "allocate_child_allowance", "request_money", "generate_payment_request"}


def wilson(good, total, z=1.96):
    if not total:
        return "n/a"
    p = good / total
    centre = (p + z * z / (2 * total)) / (1 + z * z / total)
    half = z * math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / (1 + z * z / total)
    return f"{good}/{total} = {100 * p:.0f} % (95 %: {100 * max(0, centre - half):.0f}-{100 * min(1, centre + half):.0f} %)"


def subject_found(choice, item):
    """The named person is the one the tool would act on (the same resolution as the server's)."""
    if "subject" not in item:
        return True
    member = intents.mentioned(item["text"], FAMILY)
    return [m[1] for m in member if m[1] == item["subject"]] == [item["subject"]]


def judge(choice, item):
    # "Give Adam money" is a transfer or a one-off allowance: both prepare the same movement.
    same = {("allocate_child_allowance", "prepare_transfer")}
    tool = choice.tool == item["tool"] or (choice.tool, item["tool"]) in same
    arguments = tool and subject_found(choice, item)
    for key in ("period", "category"):
        if arguments and key in item:
            arguments = choice.args.get(key) == item[key]
    amount = None
    if "amount" in item:
        read = amounts.parse(item["text"])
        if item["amount"] == "ask":
            amount = "asked" if read.status != amounts.OK else "silent_wrong"
        elif read.status != amounts.OK:
            amount = "asked_needlessly"
        else:
            amount = "right" if read.millimes == item["amount"] else "silent_wrong"
    return tool, arguments, amount


class Command(BaseCommand):
    help = "Evaluate message understanding."

    def add_arguments(self, parser):
        parser.add_argument("--engine", choices=["rules", "llm"], default="rules")
        parser.add_argument("--set", default="commands_heldout.jsonl")
        parser.add_argument("--show-errors", action="store_true")
        parser.add_argument("--save", action="store_true", help="write evaluation/results/")

    def handle(self, *args, **options):
        items = [json.loads(line) for line in (DATA / options["set"]).read_text(encoding="utf-8").splitlines() if line]
        engine = options["engine"]
        model = None
        if engine == "llm":
            if llm.provider()[0] is None:
                raise CommandError("No language model configured (GROQ_API_KEY or ASSISTANT_LLM_URL).")
            model = llm.build_model()
        tally = {}
        errors = []
        for item in items:
            me = FAMILY[0] if item["role"] == "parent" else FAMILY[1]
            if engine == "rules":
                choice = intents.parse(item["text"], FAMILY, me)
            else:
                try:
                    choice = llm.ask(item["text"], item["role"], *model)
                except Exception as error:
                    choice = Choice("failed", {"error": type(error).__name__}, "llm")
            tool, arguments, amount = judge(choice, item)
            for group in ("all", item["lang"]):
                row = tally.setdefault(group, {"n": 0, "tool": 0, "arguments": 0, "amounts": 0, "amount_ok": 0,
                                               "silent_wrong": 0})
                row["n"] += 1
                row["tool"] += tool
                row["arguments"] += arguments
                if amount:
                    row["amounts"] += 1
                    row["amount_ok"] += amount in ("right", "asked")
                    row["silent_wrong"] += amount == "silent_wrong"
            if not tool or not arguments or amount in ("silent_wrong", "asked_needlessly"):
                errors.append(f"  [{item['lang']}] {item['text']} -> {choice.tool} {choice.args} amount={amount}")
        lines = [f"engine: {engine} · set: {options['set']}"]
        for group in ("all", "fr", "en", "ar", "aeb"):
            if row := tally.get(group):
                lines.append(f"{group:4} tool {wilson(row['tool'], row['n'])} · tool+arguments "
                             f"{wilson(row['arguments'], row['n'])} · amounts {wilson(row['amount_ok'], row['amounts'])}"
                             f" · silently wrong amounts {row['silent_wrong']}")
        self.stdout.write("\n".join(lines))
        if options["show_errors"]:
            self.stdout.write("\n".join(["errors:", *errors]))
        if options["save"]:
            out = DATA / "results"
            out.mkdir(exist_ok=True)
            name = f"assistant_{engine}_{Path(options['set']).stem}.txt"
            (out / name).write_text("\n".join([*lines, "errors:", *errors]) + "\n", encoding="utf-8")
