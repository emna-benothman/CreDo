"""Live check of the voice assistant, part 1 of 2 (see voice_live_check.mjs). Needs a backend and the voice service
on SEPARATE ports and database (see README.md), and VOICE_SERVICE_SECRET in the environment. It writes
%TEMP%/live/session.json and a few spoken phrases; pass your own natural-voice recordings as n_*.wav for a fair test
(the backend's Piper voice is pronounced badly enough that the recogniser mishears it).

Plays the part of the app: signs in with a device key, accepts the consents, asks for the voice session,
and makes spoken test phrases with the backend's own Piper voices."""
import base64, json, os, sys, urllib.request
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

API = "http://127.0.0.1:8020/api/v1"
OUT = os.environ["TEMP"] + "/live"
SECRET = os.environ["VOICE_SERVICE_SECRET"]
PASSWORD = "Demo-voix-2026-xyz"

def call(method, path, body=None, token=None, headers=None):
    req = urllib.request.Request(API + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"content-type": "application/json", **({"authorization": "Bearer " + token} if token else {}), **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")

key = ec.generate_private_key(ec.SECP256R1())
pub = base64.b64encode(key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()
sign = lambda m: base64.b64encode(key.sign(m.encode(), ec.ECDSA(hashes.SHA256()))).decode()
status, n = call("POST", "/auth/nonce", {"public_key": pub}); nonce = n["nonce"]
device = {"name": "Test voix", "platform": "ios", "public_key": pub, "key_tier": "software"}
status, session = call("POST", "/auth/login", {"login": "20 000 001", "password": PASSWORD, "device": device, "nonce": nonce, "signature": sign(f"credo.v1|auth|{nonce}")})
assert status == 200, session
token = session["access_token"]; print("login", status, "trust:", session["trust"], "user:", session["user"]["display_name"])
for purpose in ("voice_processing", "assistant_cloud"):
    print("consent", purpose, call("POST", "/consents", {"purpose": purpose}, token)[0])
status, voice = call("POST", "/voice/session", {}, token); print("voice/session", status, voice.get("url"))
status, status_body = call("GET", "/assistant/status", None, token); print("assistant/status", status, json.dumps(status_body)[:200])
accounts = call("GET", "/accounts", None, token)[1]["results"]
print("balances", [(a["owner"], a["balance_millimes"]) for a in accounts])
json.dump({"token": voice["token"], "url": voice["url"], "access": token, "parent": session["user"]["id"]}, open(OUT + "/session.json", "w"))

def speak(text, voice_name, name):
    req = urllib.request.Request(API + "/internal/voice/v1/audio/speech", method="POST", headers={"content-type": "application/json", "X-Voice-Secret": SECRET},
                                 data=json.dumps({"model": "piper", "voice": voice_name, "input": text, "response_format": "wav"}).encode())
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            open(f"{OUT}/{name}.wav", "wb").write(r.read()); print("spoken", name, "ok")
    except Exception as e:
        print("spoken", name, "FAILED", e)
speak("Credo, quel est mon solde ?", "default", "fr_credo_solde")
speak("Quel est mon solde ?", "default", "fr_sans_credo")
speak("كريدو، قداش عندي فلوس؟", "default", "ar_credo_solde")
speak("Credo, envoie cinq dinars à Adam", "default", "fr_credo_envoi")
speak("Credo", "default", "fr_credo_seul")
