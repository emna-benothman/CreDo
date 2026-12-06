"""Every QR code is single-use, and a shop's code carries its price: the customer types nothing."""
from datetime import timedelta

from django.utils import timezone

from ledger.services import discrepancies
from payments.models import Merchant
from qr import services
from qr.models import QrCode
from tests.helpers import Phone, balance, new_key, register, shop_code, topup
from tests.test_wallet import pay

TILL = "/till/charges"


def till_post(client, merchant, amount, key=None):
    return client.post(f"/api/v1{TILL}", {"amount_millimes": amount, "note": "Café + croissant"}, format="json",
                       HTTP_X_TILL_KEY=services.till_key(merchant) if key is None else key)


def test_till_makes_a_code_with_the_price_inside(parent):
    merchant = Merchant.objects.order_by("name")[1]
    reply = till_post(Phone().client, merchant, 4500)
    assert reply.status_code == 201, reply.json()
    body = reply.json()
    assert body["amount_millimes"] == 4500 and body["state"] == "waiting" and body["svg"].startswith("<svg")
    assert body["code"].startswith("credo://q/1/") and "4500" not in body["code"]
    seen = parent.post("/qr/resolve", {"code": body["code"]}).json()
    assert seen["amount_millimes"] == 4500 and seen["to"] == merchant.name and seen["note"] == "Café + croissant"


def test_the_customer_cannot_change_the_price(parent):
    topup(parent)
    code = shop_code(parent, 4500)
    cheaper = parent.post("/stepup/challenges", {"action": "payment.parent", "params": {
        "qr_id": code["qr_id"], "amount_millimes": 1}})
    assert cheaper.status_code == 400 and cheaper.json()["error"]["field"] == "amount_millimes"
    assert pay(parent, code["qr_id"], None).status_code == 201
    assert balance(parent) == 100_000 - 4500


def test_till_needs_its_own_key(parent):
    merchant = Merchant.objects.order_by("name")[0]
    assert till_post(Phone().client, merchant, 1000, key="").status_code == 401
    assert till_post(Phone().client, merchant, 1000, key="999999.abc").status_code == 401
    assert till_post(Phone().client, merchant, 1000, key=services.till_key(merchant)[:-1] + "gh"[services.till_key(merchant)[-1] == "g"]).status_code == 401
    assert till_post(Phone().client, merchant, 0).status_code == 400
    # a customer's session is no till key
    assert parent.post(TILL, {"amount_millimes": 1000}).status_code == 401


def test_a_paid_shop_code_is_dead(parent, stranger):
    topup(parent)
    code = shop_code(parent, 3000)
    first = pay(parent, code["qr_id"], None)
    assert first.status_code == 201
    again = parent.post("/stepup/challenges", {"action": "payment.parent", "params": {"qr_id": code["qr_id"]}})
    assert again.json()["error"]["code"] == "qr_used"
    merchant = Merchant.objects.get(name=code["to"])
    text = services.text_of(QrCode.objects.get(pk=code["qr_id"]))
    assert stranger.post("/qr/resolve", {"code": text}).json()["error"]["code"] == "qr_used"
    assert balance(parent) == 100_000 - 3000
    assert discrepancies() == [] and merchant


def test_first_scanner_owns_the_code(parent, stranger):
    topup(parent)
    topup(stranger)
    code = shop_code(parent, 3000)
    text = services.text_of(QrCode.objects.get(pk=code["qr_id"]))
    refused = stranger.post("/qr/resolve", {"code": text})
    assert refused.status_code == 409 and refused.json()["error"]["code"] == "qr_claimed"
    # the owner can look at it again (a failed camera read), and so cannot be locked out by it
    assert parent.post("/qr/resolve", {"code": text}).status_code == 200
    # knowing the id of a code is not enough to pay it
    stolen = stranger.post("/payments", {"qr_id": code["qr_id"]}, key=new_key())
    assert stolen.json()["error"]["code"] in ("qr_not_scanned", "stepup_required")
    assert balance(stranger) == 100_000


def test_a_scanned_code_expires_if_it_is_not_paid_in_time(parent):
    topup(parent)
    code = shop_code(parent, 3000)
    QrCode.objects.filter(pk=code["qr_id"]).update(claimed_at=timezone.now() - timedelta(seconds=services.SCAN_SECONDS + 1))
    text = services.text_of(QrCode.objects.get(pk=code["qr_id"]))
    assert parent.post("/qr/resolve", {"code": text}).json()["error"]["code"] == "qr_expired"
    late = parent.post("/stepup/challenges", {"action": "payment.parent", "params": {"qr_id": code["qr_id"]}})
    assert late.json()["error"]["code"] == "qr_expired"
    assert balance(parent) == 100_000


def test_an_unscanned_shop_code_expires(parent):
    merchant = Merchant.objects.order_by("name")[0]
    code, text = services.merchant_charge(merchant, 2000)
    QrCode.objects.filter(pk=code.pk).update(expires_at=timezone.now() - timedelta(seconds=1))
    assert parent.post("/qr/resolve", {"code": text}).json()["error"]["code"] == "qr_expired"


def test_the_till_sees_the_code_through_its_life(parent):
    topup(parent)
    merchant = Merchant.objects.order_by("name")[0]
    till = Phone().client
    key = services.till_key(merchant)
    made = till_post(till, merchant, 2500).json()

    def state():
        return till.get(f"/api/v1{TILL}/{made['charge_id']}", HTTP_X_TILL_KEY=key).json()["state"]

    assert state() == "waiting"
    seen = parent.post("/qr/resolve", {"code": made["code"]}).json()
    assert state() == "scanned"
    assert pay(parent, seen["qr_id"], None).status_code == 201
    assert state() == "paid"
    stranger_key = services.till_key(Merchant.objects.order_by("name")[1])
    assert till.get(f"/api/v1{TILL}/{made['charge_id']}", HTTP_X_TILL_KEY=stranger_key).status_code == 404


def test_my_code_is_replaced_once_it_was_scanned(parent, stranger):
    first = parent.get("/qr/me").json()
    assert parent.get("/qr/me").json()["code"] == first["code"] and first["state"] == "waiting"
    assert stranger.post("/qr/resolve", {"code": first["code"]}).status_code == 200
    assert parent.get(f"/qr/{first['qr_id']}/state").json()["state"] == "scanned"
    second = parent.get("/qr/me").json()
    assert second["qr_id"] != first["qr_id"] and second["code"] != first["code"]
    third = register(login="22 777 888", name="Sami")
    assert third.post("/qr/resolve", {"code": first["code"]}).json()["error"]["code"] == "qr_claimed"
    assert stranger.get(f"/qr/{first['qr_id']}/state").status_code == 404  # only its owner watches it


def test_a_received_payment_uses_up_my_code(parent, stranger):
    topup(stranger)
    mine = parent.get("/qr/me").json()
    seen = stranger.post("/qr/resolve", {"code": mine["code"]}).json()
    assert stranger.confirmed("/payments", "payment.parent", {"qr_id": seen["qr_id"], "amount_millimes": 2000},
                              data={"qr_id": seen["qr_id"], "amount_millimes": 2000}, key=new_key()).status_code == 201
    assert parent.get(f"/qr/{mine['qr_id']}/state").json()["state"] == "paid"
    assert parent.get("/qr/me").json()["qr_id"] != mine["qr_id"]
    assert balance(parent) == 2000


def test_the_demo_till_page_lists_every_shop(catalogue):
    reply = Phone().client.get("/demo/till")
    assert reply.status_code == 200
    page = reply.content.decode()
    assert "Caisse CreDo" in page and all(m.name in page for m in Merchant.objects.all())


def test_the_demo_till_page_can_be_switched_off(catalogue, settings):
    settings.DEMO_TILL = False
    assert Phone().client.get("/demo/till").status_code == 404
