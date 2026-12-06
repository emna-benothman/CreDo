from datetime import timedelta

from django.utils import timezone

from accounts.models import RecoveryCode, Session, User
from tests.helpers import PASSWORD, Phone, add_teen, login, register


def test_registration_opens_a_trusted_session(parent):
    me = parent.get("/me").json()
    assert me["trust"] == "full" and me["role"] == "parent" and me["login"] == "+21622111222"
    assert len(parent.codes) == 8
    stored = set(RecoveryCode.objects.values_list("code_hash", flat=True))
    assert not stored & set(parent.codes)  # hashes only
    user = User.objects.get(login="+21622111222")
    assert user.password.startswith("argon2")


def test_registration_rules(catalogue):
    phone = Phone()
    base = {"login": "22111222", "password": PASSWORD, "display_name": "Mia", "birth_year": 1990}
    weak = phone.post("/auth/register", {**base, "password": "12345678", **phone.proof()})
    assert weak.status_code == 400
    young = phone.post("/auth/register", {**base, "birth_year": timezone.localdate().year - 15, **phone.proof()})
    assert young.status_code == 400 and young.json()["error"]["field"] == "birth_year"
    bad_phone = phone.post("/auth/register", {**base, "login": "123", **phone.proof()})
    assert bad_phone.json()["error"]["field"] == "login"
    register()
    again = phone.post("/auth/register", {**base, **phone.proof()})
    assert again.status_code == 409 and again.json()["error"]["code"] == "login_taken"


def test_device_proof_is_required_and_single_use(catalogue):
    phone, thief = Phone(), Phone()
    base = {"login": "22111222", "password": PASSWORD, "display_name": "Mia", "birth_year": 1990}
    proof = phone.proof()
    forged = phone.post("/auth/register", {**base, **proof, "signature": thief.sign(f"credo.v1|auth|{proof['nonce']}")})
    assert forged.status_code == 401
    # the nonce is burnt even though the signature was wrong
    assert phone.post("/auth/register", {**base, **proof}).status_code == 401


def test_password_alone_gives_nothing_on_a_new_device(parent, teen):
    intruder = Phone("Téléphone inconnu")
    assert login(intruder).status_code == 200
    me = intruder.get("/me").json()
    assert me["trust"] == "quarantined"
    assert set(me) == {"id", "role", "display_name", "trust", "device_id"}
    for path in ["/accounts", "/transactions", "/family", "/approvals", "/notifications", "/devices",
                 "/sessions", "/avatar", "/consents"]:
        response = intruder.get(path)
        assert response.status_code == 403, path
        assert response.json()["error"]["code"] == "device_quarantined", path
    assert intruder.post("/stepup/challenges", {"action": "recovery.regenerate", "params": {}}).status_code == 403
    assert intruder.patch("/me", {"display_name": "Pirate"}).status_code == 403
    kinds = [n["kind"] for n in parent.get("/notifications").json()["results"]]
    assert "device.new_login" in kinds


def test_enrolment_by_number_matching(parent):
    new = Phone("Nouveau téléphone")
    login(new)
    request = new.post("/devices/enrollment-requests").json()
    pending = parent.get("/devices/enrollment-requests").json()["results"]
    assert pending[0]["id"] == request["id"] and "match_code" not in pending[0]
    done = parent.post(f"/devices/enrollment-requests/{request['id']}/approve", {
        "match_code": request["match_code"], "stepup": parent.stepup("device.approve", {"request_id": request["id"]})})
    assert done.status_code == 200, done.json()
    assert new.get("/devices/enrollment-requests/mine").json()["device_trusted"] is True
    new.signed_in(new.post("/auth/refresh", {"refresh_token": new.refresh_token}))
    assert new.get("/accounts").status_code == 200


def test_wrong_match_code_rejects_the_request(parent):
    new = Phone()
    login(new)
    request = new.post("/devices/enrollment-requests").json()
    wrong = "10" if request["match_code"] != "10" else "11"
    refused = parent.post(f"/devices/enrollment-requests/{request['id']}/approve", {
        "match_code": wrong, "stepup": parent.stepup("device.approve", {"request_id": request["id"]})})
    assert refused.status_code == 403
    assert new.get("/devices/enrollment-requests/mine").json() == {"status": "rejected", "device_trusted": False}
    assert new.post("/devices/enrollment-requests").status_code == 429


def test_recovery_code_trusts_the_device_with_a_cooldown(parent):
    new = Phone()
    login(new)
    assert new.post("/auth/recovery", {"recovery_code": "000000-000000"}).status_code == 401
    code = parent.codes[0]
    recovered = new.post("/auth/recovery", {"recovery_code": code})
    assert recovered.status_code == 200 and recovered.json()["cooldown_until"]
    big = new.post("/stepup/challenges", {"action": "topup.demo", "params": {"amount_millimes": 90_000}}).json()
    refused = new.post("/demo/topups", {"amount_millimes": 90_000, "stepup": {
        "challenge_id": big["challenge_id"], "signature": new.sign(big["message"])}}, key="k" * 20)
    assert refused.json()["error"]["code"] == "cooldown"
    other = Phone()
    login(other)
    assert other.post("/auth/recovery", {"recovery_code": code}).status_code == 401  # single use


def test_lockout_after_repeated_wrong_passwords(parent):
    phone = Phone()
    for _ in range(5):
        assert login(phone, password="mauvais-mot-de-passe").status_code == 401
    assert login(phone).status_code == 429


def test_refresh_rotation_and_reuse_detection(parent):
    first = parent.refresh_token
    parent.signed_in(parent.post("/auth/refresh", {"refresh_token": first}))
    assert parent.get("/me").status_code == 200
    reused = parent.post("/auth/refresh", {"refresh_token": first})
    assert reused.status_code == 401
    assert parent.get("/me").status_code == 401  # the whole session is gone


def test_logout_and_expiry(parent):
    Session.objects.update(access_expires_at=timezone.now() - timedelta(seconds=1))
    assert parent.get("/me").status_code == 401
    parent.client.credentials()
    parent.signed_in(parent.post("/auth/refresh", {"refresh_token": parent.refresh_token}))
    assert parent.post("/auth/logout").status_code == 204
    assert parent.get("/me").status_code == 401
    assert parent.post("/auth/refresh", {"refresh_token": parent.refresh_token}).status_code == 401
    parent.client.credentials()
    assert login(parent).json()["trust"] == "full"  # same key: still trusted


def test_anonymous_requests_are_refused(db):
    assert Phone().get("/accounts").status_code == 401


def test_revoking_a_device_kills_its_session(parent, teen):
    devices = parent.get("/devices").json()["results"]
    teen_device = next(d for d in devices if d["user_id"] == teen.user["id"])
    done = parent.confirmed(f"/devices/{teen_device['id']}", "device.revoke", {"device_id": teen_device["id"]},
                            data={}, method="delete")
    assert done.status_code == 204
    assert teen.get("/me").status_code == 401


def test_teen_signs_back_in_with_pin_on_the_paired_phone(parent, teen):
    teen.post("/auth/logout")
    teen.client.credentials()
    wrong = teen.post("/auth/pin-login", {"pin": "000001", **teen.proof()})
    assert wrong.status_code == 401
    good = teen.post("/auth/pin-login", {"pin": teen.pin, **teen.proof()})
    assert good.status_code == 200 and good.json()["trust"] == "full"
    other = Phone()
    assert other.post("/auth/pin-login", {"pin": teen.pin, **other.proof()}).status_code == 401


def test_pairing_code_is_single_use_and_weak_pins_refused(parent):
    params = {"display_name": "Sara", "birth_year": timezone.localdate().year - 14}
    created = parent.confirmed("/family/children", "child.add", params).json()
    phone = Phone()
    weak = phone.post("/auth/pair", {"pairing_code": created["pairing_code"], "pin": "111111", **phone.proof()})
    assert weak.status_code == 400
    ok = phone.post("/auth/pair", {"pairing_code": created["pairing_code"], "pin": "739104", **phone.proof()})
    assert ok.status_code == 201
    second = Phone()
    again = second.post("/auth/pair", {"pairing_code": created["pairing_code"], "pin": "739104", **second.proof()})
    assert again.json()["error"]["code"] == "pairing_invalid"


def test_seeded_parent_trusts_only_the_first_phone(catalogue):
    User.objects.create_user(role="parent", login="+21620000001", password=PASSWORD, display_name="Seed",
                             birth_year=1980, allow_first_device=True)
    first, second = Phone(), Phone()
    assert login(first, "20000001").json()["trust"] == "full"
    assert login(second, "20000001").json()["trust"] == "quarantined"


def test_profile_update(parent):
    updated = parent.patch("/me", {"display_name": "Leïla B.", "language": "aeb", "governorate": "Sfax"})
    assert updated.status_code == 200 and updated.json()["governorate"] == "Sfax"
    assert parent.patch("/me", {"governorate": "Atlantide"}).status_code == 400


def test_a_password_holder_cannot_flood_the_parent_with_requests(parent):
    intruder = Phone()
    login(intruder)
    statuses = [intruder.post("/devices/enrollment-requests").status_code for _ in range(5)]
    assert statuses == [201, 201, 201, 429, 429]
    assert len(parent.get("/devices/enrollment-requests").json()["results"]) == 1


# --- the sign-up questionnaire ---------------------------------------------------------

ANSWERS = {"goals": ["pocket_money", "bills"], "household": "two_children", "language": "aeb", "region": "Sfax",
           "protection": "strong", "assistant": "both", "avatar": "selfie"}


def test_questionnaire_answers_shape_the_account(catalogue):
    phone = register(login="22 333 444", questionnaire=ANSWERS)
    me = phone.get("/me").json()
    assert me["language"] == "aeb" and me["governorate"] == "Sfax"
    assert me["onboarding"]["goals"] == ["bills", "pocket_money"] and me["onboarding"]["protection"] == "strong"
    assert me["next_steps"] == ["recovery_codes", "avatar", "face", "add_child"]


def test_the_questions_are_public_and_complete(catalogue):
    reference = Phone().get("/reference").json()
    assert [q["id"] for q in reference["questions"]] == list(ANSWERS)
    assert "Sfax" in reference["governorates"]


def test_questionnaire_refuses_unknown_answers(catalogue):
    for bad in ({**ANSWERS, "protection": "none"}, {**ANSWERS, "region": "Atlantis"}, {**ANSWERS, "goals": []},
                {**ANSWERS, "goals": ["get_rich"]}, {k: v for k, v in ANSWERS.items() if k != "household"}):
        phone = Phone()
        reply = phone.post("/auth/register", {"login": "22 555 666", "password": PASSWORD, "display_name": "Mia",
                                              "birth_year": 1985, "questionnaire": bad, **phone.proof()})
        assert reply.status_code == 400, bad


def test_the_answers_can_be_changed_later(parent):
    changed = parent.put("/me/questionnaire", {**ANSWERS, "protection": "standard", "household": "alone"})
    assert changed.status_code == 200
    assert changed.json()["next_steps"] == ["recovery_codes", "avatar"]
    assert parent.get("/me").json()["language"] == "aeb"


def test_an_account_without_answers_still_works(parent):
    me = parent.get("/me").json()
    assert me["onboarding"] is None and me["next_steps"] == []
