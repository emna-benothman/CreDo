"""Real parallel requests against PostgreSQL: the locks must hold."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from django.db import connections

from ledger.services import discrepancies
from payments.management.commands.seed_demo import reference_data
from tests.helpers import add_teen, balance, new_key, register, send_money, shop_code, topup

pytestmark = pytest.mark.django_db(transaction=True)


def together(*calls):
    barrier = Barrier(len(calls))

    def run(call):
        try:
            barrier.wait(timeout=20)
            return call()
        finally:
            connections.close_all()

    with ThreadPoolExecutor(len(calls)) as pool:
        return list(pool.map(run, calls))


@pytest.fixture
def household():
    reference_data()
    parent = register()
    teen = add_teen(parent)
    topup(parent, 100_000)
    assert send_money(parent, teen, 15_000).status_code == 201
    return parent, teen, lambda amount: shop_code(teen, amount)["qr_id"]


def clone(phone):
    from rest_framework.test import APIClient

    client = APIClient()
    client.credentials(**phone.client._credentials)
    other = type(phone).__new__(type(phone))
    other.__dict__ = {**phone.__dict__, "client": client}
    return other


def test_parallel_payments_cannot_overdraw(household):
    _, teen, new_code = household
    qr_id = new_code(9000)  # one code, one price: four phones race to pay it
    results = together(*[
        (lambda phone: lambda: phone.post("/payments", {"qr_id": qr_id, "amount_millimes": 9000}, key=new_key()))(clone(teen))
        for _ in range(4)])
    codes = sorted(r.status_code for r in results)
    assert codes.count(201) == 1, codes
    assert balance(teen) == 6000
    assert discrepancies() == []


def test_parallel_duplicates_move_money_once(household):
    _, teen, new_code = household
    qr_id = new_code(4000)
    key = new_key()
    results = together(*[
        (lambda phone: lambda: phone.post("/payments", {"qr_id": qr_id, "amount_millimes": 4000}, key=key))(clone(teen))
        for _ in range(4)])
    assert {r.status_code for r in results} == {201}
    assert len({r.json()["transaction"]["id"] for r in results}) == 1
    assert balance(teen) == 11_000


def test_parallel_approvals_execute_once(household):
    parent, teen, new_code = household
    approval_id = teen.post("/payments", {"qr_id": new_code(12_000), "amount_millimes": 12_000}, key=new_key()).json()["approval_id"]
    proofs = [parent.stepup("approval.approve", {"approval_id": approval_id}) for _ in range(2)]
    results = together(*[
        (lambda phone, proof: lambda: phone.post(f"/approvals/{approval_id}/approve", {"stepup": proof}, key=new_key()))(
            clone(parent), proof) for proof in proofs])
    assert sorted(r.status_code for r in results) == [200, 409]
    assert balance(teen) == 3000
    assert discrepancies() == []


def test_opposite_transfers_do_not_deadlock(household):
    parent, teen, _ = household
    results = together(
        lambda: send_money(clone(parent), teen, 1000),
        lambda: clone(teen).post("/transfers", {"to_user_id": parent.user["id"], "amount_millimes": 500}, key=new_key()),
    )
    assert [r.status_code for r in results] == [201, 201]
    assert balance(teen) == 15_500
