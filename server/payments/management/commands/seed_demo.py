"""Fictional demonstration data. Every movement goes through the ledger.

    python manage.py seed_demo            # reference data + demo family if absent
    python manage.py seed_demo --reset    # wipe the database first
"""
import os
import secrets
from datetime import timedelta

from django.core.management import call_command
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from accounts.models import User
from family.models import ChildRules
from family.services import add_child, create_family, new_pairing_code
from ledger.models import LedgerAccount
from ledger.services import funding_account, post, wallet_of
from payments.models import Biller, Merchant
from planning.services import add_bill, create_goal, move_savings, set_allowance, set_budget
from qr.services import merchant_text

MERCHANTS = [("Librairie El Amal (démo)", "education"), ("Café Jasmin (démo)", "food"),
             ("Papeterie Nour (démo)", "education"), ("Épicerie Carthage (démo)", "groceries")]
BILLERS = [
    ("steg", "STEG", "bill", "bolt", "Référence de facture", r"\d{6,13}"),
    ("sonede", "SONEDE", "bill", "drop", "Référence de facture", r"\d{6,13}"),
    ("topnet", "Topnet", "bill", "doc", "Identifiant client", r"\d{6,13}"),
    ("autoroutes", "Tunisie Autoroutes", "bill", "road", "Numéro de badge", r"\d{6,13}"),
    ("tt", "Tunisie Telecom", "topup", "phone", "Numéro à recharger", r"[2-9]\d{7}"),
    ("ooredoo", "Ooredoo", "topup", "phone", "Numéro à recharger", r"[2-9]\d{7}"),
    ("orange", "Orange", "topup", "phone", "Numéro à recharger", r"[2-9]\d{7}"),
]
PARENT_LOGIN = "+21620000001"


def reference_data():
    for name, category in MERCHANTS:
        if not Merchant.objects.filter(name=name).exists():
            account = LedgerAccount.objects.create(kind=LedgerAccount.MERCHANT, label=name)
            merchant = Merchant.objects.create(name=name, category=category, account=account)
            merchant_text(merchant)
    for code, name, kind, icon, label, regex in BILLERS:
        if not Biller.objects.filter(code=code).exists():
            account = LedgerAccount.objects.create(kind=LedgerAccount.BILLER, label=name)
            Biller.objects.create(code=code, name=name, kind=kind, icon=icon, reference_label=label,
                                  reference_regex=regex, account=account)


def history(parent, teen):
    funding, mine, theirs = funding_account(), wallet_of(parent), wallet_of(teen)
    now = timezone.now()

    def move(days, kind, source, target, amount, from_label, to_label, category, memo=""):
        post(kind, [(source, -amount), (target, amount)], actor=parent, from_label=from_label,
             to_label=to_label, category=category, memo=memo, occurred_at=now - timedelta(days=days, hours=2))

    move(27, "topup", funding, mine, 350_000, "Recharge simulée", parent.display_name, "topup")
    for week in (21, 14, 7):
        move(week, "allowance", mine, theirs, 20_000, parent.display_name, teen.display_name, "family",
             "Argent de poche")
    shops = {m.name: m for m in Merchant.objects.select_related("account")}
    for days, name, amount in [(20, MERCHANTS[1][0], 7_500), (13, MERCHANTS[0][0], 9_800),
                               (9, MERCHANTS[2][0], 4_200), (5, MERCHANTS[1][0], 6_000),
                               (3, MERCHANTS[3][0], 3_500), (1, MERCHANTS[0][0], 4_000)]:
        shop = shops[name]
        move(days, "payment", theirs, shop.account, amount, teen.display_name, name, shop.category)
    move(4, "payment", mine, shops[MERCHANTS[3][0]].account, 42_300, parent.display_name, MERCHANTS[3][0],
         "groceries")


def planned(parent, teen):
    """A savings goal, a budget and a bill to come, so that the assistant has something real to show."""
    today = timezone.localdate()
    goal = create_goal(teen, "Vélo", 120_000, today + timedelta(days=90))
    move_savings(teen, goal.pk, 15_000, "in")
    set_budget(parent, "groceries", 150_000)
    add_bill(parent, Biller.objects.get(code="steg").pk, "123456789", 64_500, today + timedelta(days=2), True)
    set_allowance(parent, teen, 20_000, "weekly", today + timedelta(days=7 - today.weekday()))


class Command(BaseCommand):
    help = "Create fictional demonstration data."

    def add_arguments(self, parser):
        parser.add_argument("--reset", action="store_true", help="erase the whole database first")

    def handle(self, *args, **options):
        if options["reset"]:
            call_command("flush", interactive=False, verbosity=0)
        with transaction.atomic():
            reference_data()
            if User.objects.filter(login=PARENT_LOGIN).exists():
                self.stdout.write("Demo family already present (use --reset to recreate it).")
                return
            password = os.environ.get("SEED_PASSWORD") or "Demo-" + secrets.token_urlsafe(9)
            year = timezone.localdate().year
            parent = User.objects.create_user(role=User.PARENT, login=PARENT_LOGIN, password=password,
                                              display_name="Leïla", birth_year=year - 42,
                                              allow_first_device=True, governorate="Ariana")
            create_family(parent, "Famille Ben Salah")
            teen = add_child(parent, "Adam", year - 15)
            ChildRules.objects.filter(teen=teen).update(per_payment_max_millimes=10_000, daily_max_millimes=20_000)
            history(parent, teen)
            planned(parent, teen)
            code, _ = new_pairing_code(parent, teen)
        self.stdout.write("\nFictional demo family created. No real money, no real people.\n"
                          f"  Parent login    : 20 000 001\n  Parent password : {password}\n"
                          f"  Teen pairing    : {code}  (valid 10 minutes; a parent can create another)\n"
                          "  Shop QR codes   : http://localhost:8000/demo/merchants\n")
