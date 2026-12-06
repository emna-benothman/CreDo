"""Someone else has the parent's password."""
from notify.models import Notification
from tests.helpers import PASSWORD, Phone, login, new_key, topup


def kinds(phone):
    return [n["kind"] for n in phone.get("/notifications").json()["results"]]


def test_stolen_password_on_a_new_phone_gets_nothing(parent, teen):
    topup(parent)
    intruder = Phone("Téléphone inconnu")
    response = login(intruder)
    assert response.status_code == 200 and response.json()["trust"] == "quarantined"
    assert set(response.json()["user"]) == {"id", "role", "display_name", "trust", "device_id"}
    for path in ("/accounts", "/transactions", "/family", "/sessions", "/notifications", "/insights/report",
                 "/savings/goals", "/upcoming-bills", "/budgets", "/assistant/history"):
        assert intruder.get(path).status_code == 403, path
    attempts = [
        intruder.post("/assistant/messages", {"text": "Envoie 50 dinars à Adam"}),
        intruder.post("/transfers", {"to_user_id": teen.user["id"], "amount_millimes": 1000}, key=new_key()),
        intruder.post("/auth/password", {"current_password": PASSWORD, "new_password": "Autre-phrase-9876"}),
        intruder.post("/stepup/challenges", {"action": "password.change", "params": {}}),
        intruder.post("/voice/session", {}),
    ]
    assert all(r.status_code == 403 for r in attempts), [r.status_code for r in attempts]
    assert "device.new_login" in kinds(parent)


def test_parent_sees_the_session_and_revokes_it(parent):
    intruder = Phone("Téléphone inconnu")
    login(intruder)
    sessions = parent.get("/sessions").json()["results"]
    unknown = next(s for s in sessions if s["trust"] == "quarantined")
    assert parent.delete(f"/sessions/{unknown['id']}").status_code == 204
    assert intruder.get("/me").status_code == 401
    assert intruder.post("/auth/refresh", {"refresh_token": intruder.refresh_token}).status_code == 401


def test_password_change_needs_old_password_and_signature_and_closes_other_sessions(parent):
    intruder = Phone("Téléphone inconnu")
    login(intruder)
    new = "Nouvelle-phrase-solide-77"
    unsigned = parent.post("/auth/password", {"current_password": PASSWORD, "new_password": new,
                                              "biometricSuccess": True})
    assert unsigned.status_code == 403 and unsigned.json()["error"]["code"] == "stepup_required"
    wrong = parent.post("/auth/password", {"current_password": "faux-mot-de-passe", "new_password": new,
                                           "stepup": parent.stepup("password.change", {})})
    assert wrong.status_code == 401
    done = parent.post("/auth/password", {"current_password": PASSWORD, "new_password": new,
                                          "stepup": parent.stepup("password.change", {})})
    assert done.status_code == 200 and done.json()["sessions_closed"] == 1
    assert intruder.get("/me").status_code == 401 and parent.get("/me").status_code == 200
    assert "security.password_changed" in kinds(parent)
    assert login(Phone("Encore"), password=PASSWORD).status_code == 401


def test_revoke_all_other_sessions(parent):
    for name in ("A", "B"):
        login(Phone(name))
    assert parent.post("/sessions/revoke-others").json()["sessions_closed"] == 2


def test_repeated_wrong_passwords_lock_and_alert_once(parent):
    attacker = Phone("Essais")
    codes = [login(attacker, password="mauvais-mot-de-passe").status_code for _ in range(7)]
    assert codes[:5] == [401] * 5 and codes[5:] == [429] * 2
    assert Notification.objects.filter(kind="security.failed_logins").count() == 1


def test_repeated_bad_signatures_are_locked(parent):
    bad = {"challenge_id": "00000000-0000-0000-0000-000000000000", "signature": "AAAA"}
    codes = [parent.post("/demo/topups", {"amount_millimes": 1000, "stepup": bad}, key=new_key()).status_code
             for _ in range(7)]
    assert codes[:5] == [403] * 5 and codes[5:] == [429] * 2
    assert "security.stepup_failed" in kinds(parent)


def test_pairing_a_teen_phone_alerts_the_parent(parent, teen):
    assert "device.teen_paired" in kinds(parent)


def test_teen_cannot_change_a_password_or_see_parent_sessions(parent, teen):
    assert teen.post("/auth/password", {"current_password": "x", "new_password": "y"}).status_code == 403
    assert {s["user_id"] for s in teen.get("/sessions").json()["results"]} == {teen.user["id"]}
