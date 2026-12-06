"""A test client that behaves like the app: it holds a device key and signs with it."""
import base64
import uuid

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from django.utils import timezone
from rest_framework.test import APIClient

PASSWORD = "Une-phrase-solide-42"


class Phone:
    def __init__(self, name="iPhone de test"):
        self.name = name
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.public_key = base64.b64encode(self.key.public_key().public_bytes(
            serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()
        self.client = APIClient()
        self.refresh_token = None
        self.user = None

    def sign(self, message):
        return base64.b64encode(self.key.sign(message.encode(), ec.ECDSA(hashes.SHA256()))).decode()

    def device(self):
        return {"name": self.name, "platform": "ios", "public_key": self.public_key, "key_tier": "software"}

    def proof(self):
        nonce = self.post("/auth/nonce", {"public_key": self.public_key}).json()["nonce"]
        return {"device": self.device(), "nonce": nonce, "signature": self.sign(f"credo.v1|auth|{nonce}")}

    def signed_in(self, response):
        data = response.json()
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {data['access_token']}")
        self.refresh_token, self.user = data["refresh_token"], data["user"]
        return data

    # --- requests -----------------------------------------------------------
    def get(self, path, **kwargs):
        return self.client.get(f"/api/v1{path}", **kwargs)

    def post(self, path, data=None, key=None, **kwargs):
        if key:
            kwargs["HTTP_IDEMPOTENCY_KEY"] = key
        return self.client.post(f"/api/v1{path}", data or {}, format="json", **kwargs)

    def put(self, path, data):
        return self.client.put(f"/api/v1{path}", data, format="json")

    def patch(self, path, data):
        return self.client.patch(f"/api/v1{path}", data, format="json")

    def delete(self, path, data=None):
        return self.client.delete(f"/api/v1{path}", data or {}, format="json")

    # --- step-up ----------------------------------------------------------------
    def stepup(self, action, params):
        challenge = self.post("/stepup/challenges", {"action": action, "params": params})
        assert challenge.status_code == 201, challenge.json()
        body = challenge.json()
        return {"challenge_id": body["challenge_id"], "signature": self.sign(body["message"])}

    def confirmed(self, path, action, params, data=None, key=None, method="post"):
        payload = {**(params if data is None else data), "stepup": self.stepup(action, params)}
        if method == "put":
            return self.put(path, payload)
        if method == "delete":
            return self.delete(path, payload)
        return self.post(path, payload, key=key)


def new_key():
    return uuid.uuid4().hex


def register(phone=None, login="22 111 222", name="Leïla", password=PASSWORD, **extra):
    phone = phone or Phone()
    response = phone.post("/auth/register", {
        "login": login, "password": password, "display_name": name,
        "birth_year": timezone.localdate().year - 41, **phone.proof(), **extra})
    assert response.status_code == 201, response.json()
    phone.codes = phone.signed_in(response)["recovery_codes"]
    return phone


def login(phone, login_id="22111222", password=PASSWORD):
    response = phone.post("/auth/login", {"login": login_id, "password": password, **phone.proof()})
    if response.status_code == 200:
        phone.signed_in(response)
    return response


def add_teen(parent, name="Adam", age=15, pin="482915"):
    params = {"display_name": name, "birth_year": timezone.localdate().year - age}
    response = parent.confirmed("/family/children", "child.add", params)
    assert response.status_code == 201, response.json()
    teen = Phone(f"Téléphone de {name}")
    paired = teen.post("/auth/pair", {"pairing_code": response.json()["pairing_code"], "pin": pin, **teen.proof()})
    assert paired.status_code == 201, paired.json()
    teen.signed_in(paired)
    teen.pin = pin
    return teen


def topup(parent, amount=100_000):
    response = parent.confirmed("/demo/topups", "topup.demo", {"amount_millimes": amount}, key=new_key())
    assert response.status_code == 201, response.json()
    return response


def send_money(parent, to, amount, key=None):
    params = {"to_user_id": to.user["id"], "amount_millimes": amount}
    return parent.confirmed("/transfers", "transfer.send", params, key=key or new_key())


def shop_code(phone, amount, *, index=0, name=None):
    """What a shop's till does (one price, one code), then what the customer's scan does."""
    from payments.models import Merchant
    from qr.services import merchant_charge

    merchant = (Merchant.objects.get(name__startswith=name) if name else Merchant.objects.order_by("name")[index])
    _, text = merchant_charge(merchant, amount)
    resolved = phone.post("/qr/resolve", {"code": text})
    assert resolved.status_code == 200, resolved.json()
    return resolved.json()


def balance(phone):
    rows = phone.get("/accounts").json()["results"]
    return next(r["balance_millimes"] for r in rows if r["own"])
