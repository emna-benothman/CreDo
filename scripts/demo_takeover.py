"""The stolen-password scenario, played against a running backend with two simulated phones.

    <venv>/python scripts/demo_takeover.py [http://127.0.0.1:8000]

It creates a new fictional parent account each time, so it never touches the demo family.
The "phones" are P-256 keys held by this script: it shows what the server enforces, not
what a phone's keychain or Face ID do.
"""
import base64
import json
import random
import secrets
import sys
import urllib.error
import urllib.request
import uuid

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000").rstrip("/") + "/api/v1"


class Phone:
    def __init__(self, name):
        self.name, self.token = name, None
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.public = base64.b64encode(self.key.public_key().public_bytes(
            serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()

    def call(self, method, path, body=None, key=None):
        headers = {"Content-Type": "application/json"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        if key:
            headers["Idempotency-Key"] = key
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                raw = response.read()
                return response.status, json.loads(raw) if raw else None
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read() or b"null")

    def sign(self, message):
        return base64.b64encode(self.key.sign(message.encode(), ec.ECDSA(hashes.SHA256()))).decode()

    def proof(self):
        nonce = self.call("POST", "/auth/nonce", {"public_key": self.public})[1]["nonce"]
        return {"device": {"name": self.name, "platform": "ios", "public_key": self.public, "key_tier": "software"},
                "nonce": nonce, "signature": self.sign(f"credo.v1|auth|{nonce}")}

    def stepup(self, action, params):
        status, challenge = self.call("POST", "/stepup/challenges", {"action": action, "params": params})
        if status != 201:
            return None
        return {"challenge_id": challenge["challenge_id"], "signature": self.sign(challenge["message"])}


def step(text, ok, detail=""):
    print(f"  [{'ok' if ok else 'FAILED'}] {text}{' — ' + detail if detail else ''}")
    if not ok:
        sys.exit(1)


def main():
    parent, intruder = Phone("iPhone de la mère (simulé)"), Phone("Téléphone inconnu (simulé)")
    login = f"9{random.randrange(10**7):07d}"
    password = "Demo-" + secrets.token_urlsafe(12)
    print("1. A parent creates an account on their own phone and adds fictional money.")
    status, session = parent.call("POST", "/auth/register", {
        "login": login, "password": password, "display_name": "Parent démo", "birth_year": 1984, **parent.proof()})
    step("account created, this phone is trusted", status == 201 and session["trust"] == "full")
    parent.token = session["access_token"]
    status, _ = parent.call("POST", "/demo/topups", {
        "amount_millimes": 50_000, "stepup": parent.stepup("topup.demo", {"amount_millimes": 50_000})},
        key=uuid.uuid4().hex)
    step("signed top-up accepted", status == 201)

    print("2. Someone else signs in with the same password on another phone.")
    status, stolen = intruder.call("POST", "/auth/login", {"login": login, "password": password, **intruder.proof()})
    intruder.token = stolen["access_token"]
    step("the session is quarantined", stolen["trust"] == "quarantined", f"it sees only: {sorted(stolen['user'])}")
    for path in ("/accounts", "/transactions", "/family", "/sessions", "/assistant/history", "/savings/goals"):
        status, body = intruder.call("GET", path)
        step(f"GET {path} refused", status == 403 and body["error"]["code"] == "device_quarantined")
    status, body = intruder.call("POST", "/assistant/messages", {"text": "Quel est mon solde ?"})
    step("the assistant refuses too", status == 403)
    status, _ = intruder.call("POST", "/stepup/challenges", {"action": "password.change", "params": {}})
    step("it cannot even ask to sign a password change", status == 403)
    status, body = intruder.call("POST", "/demo/topups", {"amount_millimes": 1000, "biometricSuccess": True},
                                 key=uuid.uuid4().hex)
    step("claiming 'biometricSuccess' changes nothing", status == 403)

    print("3. The parent's phone is told, sees the session and closes it.")
    _, inbox = parent.call("GET", "/notifications")
    step("new-login alert received", any(n["kind"] == "device.new_login" for n in inbox["results"]))
    _, sessions = parent.call("GET", "/sessions")
    unknown = [s for s in sessions["results"] if s["trust"] == "quarantined"]
    step("the unknown session is listed", len(unknown) == 1, unknown[0]["device"] if unknown else "")
    status, _ = parent.call("DELETE", f"/sessions/{unknown[0]['id']}", {})
    step("session revoked", status == 204)
    status, _ = intruder.call("GET", "/me")
    step("the other phone is signed out", status == 401)

    print("4. The parent changes the password, confirming on the trusted phone.")
    status, changed = parent.call("POST", "/auth/password", {
        "current_password": password, "new_password": password + "-nouveau",
        "stepup": parent.stepup("password.change", {})})
    step("password changed", status == 200, f"{changed.get('sessions_closed')} other session(s) closed")
    status, _ = intruder.call("POST", "/auth/login", {"login": login, "password": password, **intruder.proof()})
    step("the stolen password no longer works", status == 401)
    print("\nDone. Not covered: someone holding the unlocked phone and its passcode, or persuading "
          "the parent to approve their device.")


if __name__ == "__main__":
    main()
