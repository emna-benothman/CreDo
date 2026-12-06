"""Allowances, restrictions, savings, budgets, bills and analytics."""
from datetime import date, timedelta

import pytest
from django.utils import timezone

from audit.models import AuditEvent
from insights import services as insights
from ledger.services import discrepancies, funding_account, post, wallet_of
from planning.models import AllowanceRun, AllowanceSchedule
from planning.services import following_date, run_due_allowances
from tests.helpers import balance, new_key, send_money, topup


def allowance(parent, teen, amount=5_000, frequency="weekly", first=None):
    teen_id = teen.user["id"]
    first = (first or timezone.localdate()).isoformat()
    body = {"amount_millimes": amount, "frequency": frequency, "first_date": first}
    return parent.confirmed(f"/family/children/{teen_id}/allowance", "allowance.set", {"teen_id": teen_id, **body},
                            data=body, method="put")


def shop_qr(phone, name):
    from payments.models import Merchant
    from qr.services import merchant_text

    return phone.post("/qr/resolve", {"code": merchant_text(Merchant.objects.get(name__startswith=name))}).json()


def pay(phone, name, amount):
    return phone.post("/payments", {"qr_id": shop_qr(phone, name)["qr_id"], "amount_millimes": amount}, key=new_key())


def kinds(phone):
    return [n["kind"] for n in phone.get("/notifications").json()["results"]]


def test_allowance_pays_once_per_date_and_needs_a_signature(parent, teen):
    topup(parent)
    teen_id = teen.user["id"]
    unsigned = parent.put(f"/family/children/{teen_id}/allowance", {
        "amount_millimes": 5_000, "frequency": "daily", "first_date": timezone.localdate().isoformat()})
    assert unsigned.status_code == 403
    response = allowance(parent, teen, frequency="daily")
    assert response.status_code == 200, response.json()
    assert balance(teen) == 5_000
    run_due_allowances()
    assert balance(teen) == 5_000, "the same date is never paid twice"
    tomorrow = timezone.localdate() + timedelta(days=1)
    run_due_allowances(tomorrow)
    run_due_allowances(tomorrow)
    assert balance(teen) == 10_000 and discrepancies() == []
    assert "allowance.paid" in kinds(teen)
    assert len(teen.get(f"/family/children/{teen_id}/allowance").json()["history"]["received"]) == 2


def test_missed_dates_are_not_paid_in_a_batch(parent, teen):
    topup(parent)
    allowance(parent, teen, frequency="daily", first=timezone.localdate() + timedelta(days=1))
    run_due_allowances(timezone.localdate() + timedelta(days=10))
    assert balance(teen) == 5_000
    assert AllowanceSchedule.objects.get().next_date == timezone.localdate() + timedelta(days=11)


def test_allowance_without_funds_fails_visibly(parent, teen):
    response = allowance(parent, teen)
    assert response.status_code == 200 and balance(teen) == 0
    assert AllowanceRun.objects.get().status == "failed" and "allowance.failed" in kinds(parent)


def test_only_the_parent_controls_the_allowance(parent, teen, stranger):
    teen_id = teen.user["id"]
    assert teen.delete(f"/family/children/{teen_id}/allowance").status_code == 403
    assert stranger.get(f"/family/children/{teen_id}/allowance").status_code == 404
    assert teen.get(f"/family/children/{teen_id}/allowance").status_code == 200


def test_monthly_dates_keep_their_day():
    first = date(2027, 1, 31)
    second = following_date(first, "monthly", 31)
    assert second == date(2027, 2, 28) and following_date(second, "monthly", 31) == date(2027, 3, 31)


def rules_with(parent, teen, blocked):
    teen_id = teen.user["id"]
    current = parent.get(f"/family/children/{teen_id}/rules").json()
    body = {"per_payment_max_millimes": 10_000, "daily_max_millimes": 20_000, "version": current["version"],
            "blocked_categories": blocked}
    return parent.confirmed(f"/family/children/{teen_id}/rules", "rules.update", {"teen_id": teen_id, **body},
                            data=body, method="put")


def test_blocked_category_is_refused_recorded_and_alerted(parent, teen):
    topup(parent)
    send_money(parent, teen, 30_000)
    assert rules_with(parent, teen, ["food"]).status_code == 200
    refused = pay(teen, "Café", 3_000)
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "rule_denied"
    assert balance(teen) == 30_000
    # Regression: the refusal used to disappear with the rolled-back transaction.
    assert AuditEvent.objects.filter(action="money.denied").count() == 1
    assert "family.blocked" in kinds(parent)
    assert pay(teen, "Librairie", 3_000).status_code == 201


def test_approval_cannot_bypass_a_category_blocked_meanwhile(parent, teen):
    topup(parent)
    send_money(parent, teen, 30_000)
    waiting = pay(teen, "Café", 15_000)
    assert waiting.status_code == 202
    rules_with(parent, teen, ["food"])
    approval = waiting.json()["approval_id"]
    response = parent.confirmed(f"/approvals/{approval}/approve", "approval.approve", {"approval_id": approval},
                                data={}, key=new_key())
    assert response.status_code == 403 and balance(teen) == 30_000


def test_parent_is_alerted_to_spending_and_to_a_nearly_used_limit(parent, teen):
    topup(parent)
    send_money(parent, teen, 30_000)
    pay(teen, "Café", 9_000)
    assert "family.spent" in kinds(parent) and "limit.near" not in kinds(parent)
    pay(teen, "Librairie", 8_000)
    assert kinds(parent).count("limit.near") == 1


def test_savings_pot_moves_money_and_announces_progress(parent, teen):
    topup(parent)
    send_money(parent, teen, 30_000)
    goal = teen.post("/savings/goals", {"name": "Vélo", "target_millimes": 20_000}).json()
    moved = teen.post(f"/savings/goals/{goal['id']}/in", {"amount_millimes": 12_000}, key=new_key())
    assert moved.status_code == 201 and moved.json()["percent"] == 60
    assert balance(teen) == 18_000 and "savings.progress" in kinds(teen)
    assert "savings.child_progress" in kinds(parent)
    too_much = teen.post(f"/savings/goals/{goal['id']}/in", {"amount_millimes": 100_000}, key=new_key())
    assert too_much.status_code == 409
    seen = parent.get(f"/savings/goals?owner={teen.user['id']}").json()
    assert seen["own"] is False and seen["results"][0]["saved_millimes"] == 12_000
    assert parent.post(f"/savings/goals/{goal['id']}/out", {"amount_millimes": 1_000}, key=new_key()).status_code == 404
    spent = teen.get("/insights/spending?period=this_month").json()
    assert spent["total_millimes"] == 0, "saving is not spending"
    teen.post(f"/savings/goals/{goal['id']}/close")
    assert balance(teen) == 30_000 and discrepancies() == []


def test_recurring_bill_is_reminded_paid_and_reopened_when_refused(parent, settings):
    settings.BILL_SETTLE_SECONDS = 0
    topup(parent)
    biller = next(b for b in parent.get("/billers").json()["results"] if b["code"] == "steg")
    due = (timezone.localdate() + timedelta(days=1)).isoformat()
    item = parent.post("/upcoming-bills", {"biller_id": biller["id"], "reference": "990000", "monthly": True,
                                           "amount_millimes": 10_000, "due_date": due}).json()
    assert "bill.due" in kinds(parent)
    params = {"biller_id": biller["id"], "reference": "990000", "amount_millimes": 10_000}
    paid = parent.confirmed(f"/upcoming-bills/{item['id']}/pay", "bill.parent", params, data={}, key=new_key())
    assert paid.status_code == 201, paid.json()
    rows = parent.get("/upcoming-bills").json()["results"]  # settles: reference 0000 fails
    assert [r["id"] for r in rows] == [item["id"]] and balance(parent) == 100_000 and discrepancies() == []


def test_removing_a_child_returns_the_money_and_closes_access(parent, teen):
    topup(parent)
    send_money(parent, teen, 30_000)
    goal = teen.post("/savings/goals", {"name": "Jeu", "target_millimes": 20_000}).json()
    teen.post(f"/savings/goals/{goal['id']}/in", {"amount_millimes": 5_000}, key=new_key())
    teen_id = teen.user["id"]
    assert parent.post(f"/family/children/{teen_id}/remove", {}).status_code == 403
    done = parent.confirmed(f"/family/children/{teen_id}/remove", "child.remove", {"teen_id": teen_id}, data={})
    assert done.status_code == 204, done.content
    assert balance(parent) == 100_000 and teen.get("/me").status_code == 401 and discrepancies() == []
    assert [m["role"] for m in parent.get("/family").json()["members"]] == ["parent"]


# --- analytics against known records ----------------------------------------------------

def record_history(user, shop_name, days_ago, amount):
    from payments.models import Merchant

    shop = Merchant.objects.select_related("account").get(name__startswith=shop_name)
    when = timezone.now() - timedelta(days=days_ago)
    wallet = wallet_of(user)
    return post("payment", [(wallet, -amount), (shop.account, amount)], from_label=user.display_name,
                to_label=shop.name, category=shop.category, occurred_at=when)


@pytest.fixture
def spender(parent):
    from accounts.models import User

    user = User.objects.get(pk=parent.user["id"])
    post("topup", [(funding_account(), -500_000), (wallet_of(user), 500_000)], from_label="Recharge",
         to_label=user.display_name, category="topup", occurred_at=timezone.now() - timedelta(days=100))
    return parent, user


def test_month_report_adds_up(spender):
    phone, user = spender
    record_history(user, "Café", 0, 4_000)
    record_history(user, "Librairie", 0, 6_500)
    report = phone.get("/insights/report").json()
    assert report["expense_millimes"] == 10_500
    assert sum(c["total_millimes"] for c in report["by_category"]) == 10_500
    assert report["top_recipients"][0]["total_millimes"] == 6_500
    assert report["partial"] in (True, False) and report["no_data"] is False
    assert phone.get("/insights/report?month=2999-01").status_code == 400
    old = phone.get("/insights/report?month=2020-01").json()
    assert old["no_data"] is True and old["expense_millimes"] == 0


def test_unusual_spending_needs_history_and_explains_itself(spender):
    phone, user = spender
    record_history(user, "Café", 1, 80_000)
    assert insights.unusual(user) == [], "too little history to call anything unusual"
    for days in (60, 50, 40, 30, 20, 10):
        record_history(user, "Café", days, 5_000)
    found = insights.unusual(user)
    assert [f["amount_millimes"] for f in found] == [80_000]
    assert found[0]["kind"] == "much_larger_than_usual" and found[0]["typical_millimes"] == 5_000


def test_recurring_expense_and_tips(spender):
    phone, user = spender
    for days in (75, 45, 15):
        record_history(user, "Épicerie", days, 30_000)
    repeats = insights.recurring(user)
    assert repeats and repeats[0]["typical_millimes"] == 30_000 and repeats[0]["months"] >= 2
    found = {t["kind"] for t in phone.get("/insights/tips").json()["results"]}
    assert "recurring" in found


def test_budget_status_and_category_correction(spender):
    phone, user = spender
    journal = record_history(user, "Café", 0, 9_000)
    status = phone.put("/budgets", {"category": "food", "monthly_limit_millimes": 10_000}).json()["results"][0]
    assert (status["spent_millimes"], status["percent"]) == (9_000, 90)
    fixed = phone.put(f"/transactions/{journal.pk}/category", {"category": "groceries"})
    assert fixed.status_code == 200 and fixed.json()["recorded"] == "food"
    assert phone.get("/budgets").json()["results"][0]["spent_millimes"] == 0
    journal.refresh_from_db()
    assert journal.category == "food", "the ledger is never rewritten"
    assert phone.get(f"/transactions/{journal.pk}").json()["category"] == "groceries"


def test_another_family_sees_no_analytics(parent, teen, stranger):
    for path in (f"/insights/report?subject={teen.user['id']}", f"/insights/alerts?subject={teen.user['id']}",
                 f"/insights/tips?subject={teen.user['id']}", f"/savings/goals?owner={teen.user['id']}",
                 f"/budgets?owner={teen.user['id']}", f"/upcoming-bills?owner={teen.user['id']}"):
        assert stranger.get(path).status_code == 404, path
        assert teen.get(path.replace(teen.user["id"], parent.user["id"])).status_code == 404, path
