import pytest
from django.db import IntegrityError, connection, transaction

from audit.models import AuditEvent
from ledger.models import JournalTransaction, LedgerAccount, Posting
from ledger.services import discrepancies, funding_account, post, wallet_of
from payments.models import Biller, BillOrder, Merchant
from qr.services import merchant_text
from tests.helpers import balance, new_key, send_money, topup


def shop_code(phone, index=0):
    merchant = Merchant.objects.order_by("name")[index]
    resolved = phone.post("/qr/resolve", {"code": merchant_text(merchant)})
    assert resolved.status_code == 200, resolved.json()
    return resolved.json()


def pay(phone, qr_id, amount, key=None):
    data = {"qr_id": qr_id, "amount_millimes": amount}
    if phone.user["role"] == "parent":
        return phone.confirmed("/payments", "payment.parent", data, key=key or new_key())
    return phone.post("/payments", data, key=key or new_key())


def books_are_clean():
    assert discrepancies() == []


# --- amounts and signatures ----------------------------------------------------

@pytest.mark.parametrize("amount", [0, -5000, 10.5, "5000", True, None, 10 ** 12])
def test_invalid_amounts_are_refused(parent, teen, amount):
    response = parent.post("/transfers", {"to_user_id": teen.user["id"], "amount_millimes": amount}, key=new_key())
    assert response.status_code == 400
    assert Posting.objects.count() == 0


def test_topup_and_allowance(parent, teen):
    topup(parent, 100_000)
    sent = send_money(parent, teen, 20_000)
    assert sent.status_code == 201, sent.json()
    assert sent.json()["transaction"]["type"] == "allowance"
    assert balance(parent) == 80_000 and balance(teen) == 20_000
    received = teen.get("/transactions").json()["results"][0]
    assert received["direction"] == "in" and received["title"] == "Leïla"
    assert "money.received" in [n["kind"] for n in teen.get("/notifications").json()["results"]]
    books_are_clean()


def test_parent_cannot_send_without_signing_or_with_a_changed_amount(parent, teen):
    topup(parent)
    unsigned = parent.post("/transfers", {"to_user_id": teen.user["id"], "amount_millimes": 5000}, key=new_key())
    assert unsigned.json()["error"]["code"] == "stepup_required"
    proof = parent.stepup("transfer.send", {"to_user_id": teen.user["id"], "amount_millimes": 5000})
    tampered = parent.post("/transfers", {"to_user_id": teen.user["id"], "amount_millimes": 50_000,
                                          "stepup": proof}, key=new_key())
    assert tampered.json()["error"]["code"] == "stepup_invalid"
    good = parent.post("/transfers", {"to_user_id": teen.user["id"], "amount_millimes": 5000, "stepup": proof},
                       key=new_key())
    assert good.status_code == 201
    replayed = parent.post("/transfers", {"to_user_id": teen.user["id"], "amount_millimes": 5000, "stepup": proof},
                           key=new_key())
    assert replayed.json()["error"]["code"] == "stepup_invalid"
    assert balance(teen) == 5000
    assert AuditEvent.objects.filter(action="stepup.failed").count() == 2


def test_no_overdraft(parent, teen):
    topup(parent, 1000)
    response = send_money(parent, teen, 1001)
    assert response.status_code == 409 and response.json()["error"]["code"] == "insufficient_funds"
    assert balance(parent) == 1000 and balance(teen) == 0
    books_are_clean()


def test_idempotency(parent, teen):
    topup(parent)
    key = new_key()
    first = send_money(parent, teen, 7000, key=key)
    second = send_money(parent, teen, 7000, key=key)
    assert second.status_code == 201 and second.headers["Idempotent-Replay"] == "true"
    assert second.json()["transaction"]["id"] == first.json()["transaction"]["id"]
    different = send_money(parent, teen, 8000, key=key)
    assert different.json()["error"]["code"] == "idempotency_conflict"
    missing = parent.post("/transfers", {"to_user_id": teen.user["id"], "amount_millimes": 1})
    assert missing.status_code == 400
    assert balance(teen) == 7000


def test_a_failed_operation_does_not_burn_its_key(parent, teen):
    key = new_key()
    assert send_money(parent, teen, 3000, key=key).status_code == 409
    topup(parent)
    assert send_money(parent, teen, 3000, key=key).status_code == 201


# --- ledger guarantees -------------------------------------------------------------

def test_database_refuses_to_rewrite_history(parent):
    topup(parent)
    for model in (Posting, JournalTransaction, AuditEvent):
        with pytest.raises(IntegrityError), transaction.atomic():
            model.objects.all().delete() if model is AuditEvent else model.objects.update(
                **({"amount_millimes": 1} if model is Posting else {"memo": "x"}))


def test_database_refuses_an_unbalanced_transaction(parent):
    with pytest.raises(IntegrityError), transaction.atomic():
        journal = JournalTransaction.objects.create(type="topup", from_label="a", to_label="b", public_ref="CD-X")
        Posting.objects.create(transaction=journal, account=funding_account(), amount_millimes=5,
                               balance_after_millimes=5)
        with connection.cursor() as cursor:
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")


def test_ledger_service_refuses_bad_entries(parent):
    wallet = LedgerAccount.objects.get(kind="wallet")
    funding = funding_account()
    for entries in ([(funding, -5), (wallet, 4)], [(funding, -5)], [(wallet, 5), (wallet, -5)],
                    [(funding, -1.5), (wallet, 1.5)]):
        with pytest.raises(ValueError):
            post("topup", entries, from_label="a", to_label="b")
    with pytest.raises(IntegrityError), transaction.atomic():
        LedgerAccount.objects.filter(pk=wallet.pk).update(balance_millimes=-1)


# --- teenager rules ----------------------------------------------------------------

def funded(parent, teen, amount=50_000):
    topup(parent, 200_000)
    assert send_money(parent, teen, amount).status_code == 201


def test_teen_pays_within_limits_then_needs_approval(parent, teen):
    funded(parent, teen)
    code = shop_code(teen)
    assert code["to"].endswith("(démo)") and code["amount_millimes"] is None
    paid = pay(teen, code["qr_id"], 6500)
    assert paid.status_code == 201 and paid.json()["balance_after_millimes"] == 43_500
    waiting = pay(teen, code["qr_id"], 14_000)
    assert waiting.status_code == 202 and waiting.json()["reasons"] == ["over_per_payment_limit", "over_daily_limit"]
    assert balance(teen) == 43_500  # nothing moved
    approval_id = waiting.json()["approval_id"]
    key = new_key()
    params = {"approval_id": approval_id}
    done = parent.confirmed(f"/approvals/{approval_id}/approve", "approval.approve", params, data={}, key=key)
    assert done.status_code == 200, done.json()
    assert balance(teen) == 29_500
    replay = parent.post(f"/approvals/{approval_id}/approve", {}, key=key)
    assert replay.status_code == 200 and balance(teen) == 29_500
    rules = teen.get(f"/family/children/{teen.user['id']}/rules").json()
    assert rules["spent_today_millimes"] == 20_500 and rules["remaining_today_millimes"] == 0
    books_are_clean()


def test_daily_limit_accumulates(parent, teen):
    funded(parent, teen)
    code = shop_code(teen)
    assert pay(teen, code["qr_id"], 10_000).status_code == 201
    assert pay(teen, code["qr_id"], 10_000).status_code == 201
    third = pay(teen, code["qr_id"], 100)
    assert third.status_code == 202 and third.json()["reasons"] == ["over_daily_limit"]


def test_frozen_teen_cannot_spend_even_with_an_older_approval(parent, teen):
    funded(parent, teen)
    code = shop_code(teen)
    approval_id = pay(teen, code["qr_id"], 14_000).json()["approval_id"]
    parent.post(f"/family/children/{teen.user['id']}/freeze")
    assert pay(teen, code["qr_id"], 100).json()["error"]["code"] == "rule_denied"
    refused = parent.confirmed(f"/approvals/{approval_id}/approve", "approval.approve",
                               {"approval_id": approval_id}, data={}, key=new_key())
    assert refused.json()["error"]["code"] == "rule_denied"
    assert balance(teen) == 50_000


def test_teen_without_funds_gets_no_approval_request(parent, teen):
    code = shop_code(teen)
    assert pay(teen, code["qr_id"], 14_000).json()["error"]["code"] == "insufficient_funds"
    assert parent.get("/approvals").json()["results"] == []


def test_teen_sending_outside_the_family_needs_approval(parent, teen, stranger):
    funded(parent, teen)
    outside = teen.post("/transfers", {"to_user_id": stranger.user["id"], "amount_millimes": 1000}, key=new_key())
    assert outside.status_code == 202 and outside.json()["reasons"] == ["outside_family"]
    inside = teen.post("/transfers", {"to_user_id": parent.user["id"], "amount_millimes": 1000}, key=new_key())
    assert inside.status_code == 201


def test_strangers_cannot_send_to_a_teen(parent, teen, stranger):
    topup(stranger)
    refused = stranger.post("/stepup/challenges", {"action": "transfer.send", "params": {
        "to_user_id": teen.user["id"], "amount_millimes": 1000}})
    assert refused.status_code == 404


# --- QR -----------------------------------------------------------------------------

def test_payment_request_is_single_use_and_amount_is_fixed(parent, teen, stranger):
    topup(stranger)
    made = parent.post("/qr/requests", {"amount_millimes": 9000, "note": "Cadeau"}).json()
    assert made["code"].startswith("credo://q/1/") and "9000" not in made["code"]
    seen = stranger.post("/qr/resolve", {"code": made["code"]}).json()
    assert seen["amount_millimes"] == 9000 and seen["to"] == "Leïla" and seen["in_family"] is False
    changed = stranger.post("/stepup/challenges", {"action": "payment.parent", "params": {
        "qr_id": seen["qr_id"], "amount_millimes": 1}})
    assert changed.status_code == 400
    key = new_key()
    first = stranger.confirmed("/payments", "payment.parent", {"qr_id": seen["qr_id"]}, key=key)
    assert first.status_code == 201, first.json()
    replay = stranger.post("/payments", {"qr_id": seen["qr_id"]}, key=key)
    assert replay.status_code == 201 and replay.headers["Idempotent-Replay"] == "true"
    again = stranger.post("/qr/resolve", {"code": made["code"]})
    assert again.json()["error"]["code"] == "qr_used"
    assert balance(parent) == 9000
    books_are_clean()


def test_qr_refusals(parent):
    own = parent.get("/qr/me").json()
    assert parent.post("/qr/resolve", {"code": own["code"]}).status_code == 400
    assert parent.post("/qr/resolve", {"code": "https://example.com"}).json()["error"]["code"] == "qr_foreign"
    assert parent.post("/qr/resolve", {"code": "credo://q/1/inconnu"}).status_code == 404


def test_receive_code_expires(parent, stranger):
    from django.utils import timezone

    from qr.models import QrCode

    own = parent.get("/qr/me").json()
    QrCode.objects.filter(pk=own["qr_id"]).update(expires_at=timezone.now())
    assert stranger.post("/qr/resolve", {"code": own["code"]}).json()["error"]["code"] == "qr_expired"


# --- bills -------------------------------------------------------------------------

def pay_bill(phone, code, reference, amount):
    biller = Biller.objects.get(code=code)
    data = {"biller_id": biller.pk, "reference": reference, "amount_millimes": amount}
    if phone.user["role"] == "parent":
        return phone.confirmed("/bills", "bill.parent", data, key=new_key())
    return phone.post("/bills", data, key=new_key())


def test_bill_processes_then_completes(parent, settings):
    settings.BILL_SETTLE_SECONDS = 3600
    topup(parent)
    response = pay_bill(parent, "steg", "12345678", 40_000)
    assert response.status_code == 201 and response.json()["transaction"]["status"] == "processing"
    assert balance(parent) == 60_000
    BillOrder.objects.update(settle_after="2000-01-01T00:00:00Z")
    latest = parent.get("/transactions").json()["results"][0]
    assert latest["status"] == "completed" and latest["title"] == "STEG"


def test_failed_bill_is_refunded_by_reversal(parent, settings):
    settings.BILL_SETTLE_SECONDS = 0
    topup(parent)
    pay_bill(parent, "sonede", "55550000", 12_000)
    rows = parent.get("/transactions").json()["results"]
    assert [r["type"] for r in rows[:2]] == ["reversal", "bill"]
    assert rows[1]["status"] == "reversed"
    assert balance(parent) == 100_000
    spent = parent.get("/insights/spending?period=this_week").json()
    assert spent["total_millimes"] == 0
    books_are_clean()


def test_bill_reference_is_validated(parent):
    topup(parent)
    biller = Biller.objects.get(code="tt")
    bad = parent.post("/bills", {"biller_id": biller.pk, "reference": "abc", "amount_millimes": 1000}, key=new_key())
    assert bad.status_code == 400 and bad.json()["error"]["field"] == "reference"


def test_teen_bill_follows_the_rules(parent, teen):
    funded(parent, teen)
    assert pay_bill(teen, "ooredoo", "22123456", 5000).status_code == 201
    assert pay_bill(teen, "ooredoo", "22123456", 12_000).status_code == 202


# --- history and insights --------------------------------------------------------

def test_history_filters_and_receipt(parent, teen):
    funded(parent, teen)
    code = shop_code(teen, 1)
    pay(teen, code["qr_id"], 2500)
    assert len(teen.get("/transactions?direction=out").json()["results"]) == 1
    found = teen.get(f"/transactions?q={code['to'][:5]}").json()["results"]
    assert len(found) == 1
    detail = teen.get(f"/transactions/{found[0]['id']}").json()
    assert detail["simulated"] is True and detail["balance_after_millimes"] == 47_500
    as_parent = parent.get(f"/transactions?owner={teen.user['id']}").json()["results"]
    assert len(as_parent) == 2
    page = parent.get("/transactions?limit=1").json()
    assert page["next_offset"] == 1
    assert parent.get("/transactions?from=2026-13-40").status_code == 400
    insight = parent.get(f"/insights/spending?subject={teen.user['id']}&period=last_7_days").json()
    assert insight["total_millimes"] == 2500 and insight["count"] == 1 and len(insight["by_day"]) == 7


def test_wallet_is_created_once(parent):
    from accounts.models import User

    user = User.objects.get(pk=parent.user["id"])
    assert wallet_of(user).pk == wallet_of(user).pk
    assert LedgerAccount.objects.filter(owner=user).count() == 1
