from django.utils import timezone

from tests.helpers import add_teen, balance, new_key, topup


def test_family_view_respects_roles(parent, teen):
    topup(parent)
    seen_by_parent = parent.get("/family").json()["members"]
    assert {m["role"] for m in seen_by_parent} == {"parent", "teen"}
    assert all("balance_millimes" in m for m in seen_by_parent)
    seen_by_teen = teen.get("/family").json()["members"]
    mother = next(m for m in seen_by_teen if m["role"] == "parent")
    assert "balance_millimes" not in mother and "rules" not in mother


def test_adding_a_child_needs_a_signature_and_a_teen_age(parent):
    params = {"display_name": "Nour", "birth_year": timezone.localdate().year - 15}
    unsigned = parent.post("/family/children", params)
    assert unsigned.status_code == 403 and unsigned.json()["error"]["code"] == "stepup_required"
    young = {"display_name": "Nour", "birth_year": timezone.localdate().year - 9}
    assert parent.confirmed("/family/children", "child.add", young).status_code == 400


def test_teen_cannot_use_parent_powers(parent, teen):
    topup(parent)
    teen_id = teen.user["id"]
    assert teen.post("/demo/topups", {"amount_millimes": 1000}, key=new_key()).status_code == 403
    assert teen.put(f"/family/children/{teen_id}/rules", {
        "per_payment_max_millimes": 999_000, "daily_max_millimes": 999_000, "version": 1}).status_code == 403
    assert teen.post(f"/family/children/{teen_id}/unfreeze").status_code == 403
    assert teen.post("/stepup/challenges", {"action": "topup.demo", "params": {"amount_millimes": 1}}).status_code == 403
    request = teen.post("/approvals", {"amount_millimes": 5000}, key=new_key()).json()
    assert teen.post(f"/approvals/{request['id']}/approve", {}, key=new_key()).status_code == 403
    assert teen.post(f"/approvals/{request['id']}/reject").status_code == 403
    assert teen.get(f"/transactions?owner={parent.user['id']}").status_code == 404
    assert teen.get(f"/insights/spending?subject={parent.user['id']}").status_code == 404
    assert teen.post("/face/sessions", {"purpose": "enroll"}).status_code == 403


def test_other_families_are_invisible(parent, teen, stranger):
    topup(parent)
    transaction_id = parent.get("/transactions").json()["results"][0]["id"]
    teen_id = teen.user["id"]
    assert stranger.get(f"/transactions/{transaction_id}").status_code == 404
    assert stranger.get(f"/transactions?owner={teen_id}").status_code == 404
    assert stranger.get(f"/family/children/{teen_id}/rules").status_code == 404
    assert stranger.post(f"/family/children/{teen_id}/freeze").status_code == 404
    assert stranger.post(f"/family/children/{teen_id}/pairing-code").status_code == 404
    request = teen.post("/approvals", {"amount_millimes": 5000}, key=new_key()).json()
    assert stranger.get("/approvals").json()["results"] == []
    assert stranger.post(f"/approvals/{request['id']}/reject").status_code == 404
    challenge = stranger.post("/stepup/challenges", {"action": "approval.approve",
                                                     "params": {"approval_id": request["id"]}})
    assert challenge.status_code == 404
    device = parent.get("/devices").json()["results"][0]
    assert stranger.post("/stepup/challenges", {"action": "device.revoke",
                                                "params": {"device_id": device["id"]}}).status_code == 404


def test_rules_need_a_signature_and_the_current_version(parent, teen):
    teen_id = teen.user["id"]
    path = f"/family/children/{teen_id}/rules"
    params = {"teen_id": teen_id, "per_payment_max_millimes": 15_000, "daily_max_millimes": 40_000, "version": 1}
    data = {k: v for k, v in params.items() if k != "teen_id"}
    changed = parent.confirmed(path, "rules.update", params, data=data, method="put")
    assert changed.status_code == 200 and changed.json()["version"] == 2
    stale = parent.confirmed(path, "rules.update", params, data=data, method="put")
    assert stale.status_code == 409
    assert teen.get(path).json()["daily_max_millimes"] == 40_000


def test_freeze_is_easy_unfreeze_is_signed(parent, teen):
    teen_id = teen.user["id"]
    assert parent.post(f"/family/children/{teen_id}/freeze").json()["spending_frozen"] is True
    assert parent.post(f"/family/children/{teen_id}/unfreeze").status_code == 403
    done = parent.confirmed(f"/family/children/{teen_id}/unfreeze", "rules.unfreeze", {"teen_id": teen_id})
    assert done.json()["spending_frozen"] is False


def test_money_request_flow(parent, teen):
    topup(parent)
    request = teen.post("/approvals", {"amount_millimes": 12_500, "note": "Sortie scolaire"}, key=new_key())
    assert request.status_code == 201
    approval_id = request.json()["id"]
    done = parent.confirmed(f"/approvals/{approval_id}/approve", "approval.approve",
                            {"approval_id": approval_id}, data={}, key=new_key())
    assert done.status_code == 200 and done.json()["status"] == "executed"
    assert balance(teen) == 12_500 and balance(parent) == 87_500
    again = parent.post("/stepup/challenges", {"action": "approval.approve", "params": {"approval_id": approval_id}})
    assert again.status_code == 409


def test_cancel_and_reject(parent, teen):
    first = teen.post("/approvals", {"amount_millimes": 1000}, key=new_key()).json()["id"]
    second = teen.post("/approvals", {"amount_millimes": 2000}, key=new_key()).json()["id"]
    assert teen.post(f"/approvals/{first}/cancel").json()["status"] == "cancelled"
    assert parent.post(f"/approvals/{second}/reject").json()["status"] == "rejected"
    assert parent.post(f"/approvals/{first}/reject").status_code == 409


def test_second_teen_is_separate(parent, teen):
    sister = add_teen(parent, "Sara", 13, "908172")
    assert sister.get(f"/transactions?owner={teen.user['id']}").status_code == 404
    assert len(parent.get("/accounts").json()["results"]) == 3
