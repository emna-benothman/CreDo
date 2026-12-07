"""The playful login greeting: a simulated STEG/SONEDE reminder, once per parent session, never for a teenager."""
import base64
import json
import random
from datetime import timedelta

import pytest
from django.utils import timezone

from accounts.models import Session
from notify import greeting, greetings
from notify.models import Notification, SessionGreeting
from tests.helpers import Phone, login

KIND = "bill.demo_reminder"


@pytest.fixture
def returning(parent):
    """An existing account that signs in (registering opens a session too, but it is not a login)."""
    assert parent.post("/auth/logout").status_code == 204
    assert login(parent).status_code == 200
    return parent


def reminders(user_id):
    return Notification.objects.filter(user_id=user_id, kind=KIND)


def sign_in_again(parent):
    """Log out, then sign in with the same phone: a new session."""
    assert parent.post("/auth/logout").status_code == 204
    response = login(parent)
    assert response.status_code == 200, response.json()
    return response.json()


def claim(phone):
    response = phone.post("/session-greeting/claim")
    assert response.status_code == 200, response.json()
    return response.json()["greeting"]


# --- the draw and the words ---------------------------------------------------------------------------

def test_the_draw_covers_both_providers_with_believable_three_decimal_amounts():
    rng = random.Random(7)
    drawn = [greeting.pick(rng=rng) for _ in range(400)]
    assert {p for p, _, _ in drawn} == {"steg", "sonede"}
    assert len({a for _, a, _ in drawn}) > 100
    for provider, amount, variant in drawn:
        low, high = greeting.RANGES[provider]
        assert low <= amount <= high and amount % 50 == 0
        assert 0 <= variant < len(greeting.VARIANTS[provider])
        assert len(greeting.amount_text(amount).split(" ")[0].split(".")[1]) == 3


def test_the_same_variant_is_not_repeated_for_the_same_provider():
    rng = random.Random(1)
    for _ in range(200):
        provider, _, variant = greeting.pick(previous_variant=2, previous_provider="steg", rng=rng)
        assert not (provider == "steg" and variant == 2)


@pytest.mark.parametrize("millimes,words", [
    (47_800, "سبعة و أربعين دينار و ثمنمية مليم"),
    (82_450, "اثنين و ثمانين دينار و أربعمية و خمسين مليم"),
    (23_600, "ثلاثة و عشرين دينار و ستمية مليم"),
    (61_200, "واحد و ستين دينار و ميتين مليم"),
    (1_000, "دينار واحد"),
    (2_050, "زوز دينارات و خمسين مليم"),
    (113_005, "مية و ثلطاش دينار و خمسة مليم"),
])
def test_amounts_are_spelled_in_derja(millimes, words):
    assert greeting.amount_words(millimes) == words


def test_every_variant_carries_the_amount_in_all_three_texts_and_says_it_is_a_demo():
    for provider, variants in greeting.VARIANTS.items():
        for index in range(len(variants)):
            texts = greeting.compose(provider, 47_800, index)
            assert "47.800 TND" in texts["display"] and "47.800 TND" in texts["body"]
            assert greeting.amount_words(47_800) in texts["spoken"]
            assert greeting.SPOKEN_NAMES[provider] in texts["spoken"]
            assert greeting.NAMES[provider] in texts["display"] + texts["body"]
            assert greeting.DISCLAIMER_SPOKEN in texts["spoken"] and "démo" in texts["body"]
            assert not any(ch.isdigit() for ch in texts["spoken"]), "the voice must not read digits"
            assert "{" not in "".join(texts.values())


# --- every new parent session --------------------------------------------------------------------------

def test_a_parent_signing_in_gets_a_greeting_and_the_matching_notification(returning):
    row = SessionGreeting.objects.get(user_id=returning.user["id"])
    assert row.session.access_hash and row.provider in ("steg", "sonede")
    note = reminders(returning.user["id"]).get()
    assert note.params["provider"] == row.provider and note.params["amount_millimes"] == row.amount_millimes
    assert note.params["session_id"] == str(row.session_id) and note.ref_id == str(row.session_id)
    assert note.params["title"] == row.title and note.params["body"] == row.body
    assert note.params["simulated"] is True and note.params["icon"] == greeting.ICONS[row.provider]
    # Visible in the notification center, unread.
    listed = [n for n in returning.get("/notifications").json()["results"] if n["kind"] == KIND]
    assert len(listed) == 1 and listed[0]["read"] is False and listed[0]["params"]["amount"] == note.params["amount"]


def test_the_voice_the_toast_and_the_notification_agree(returning):
    shown = claim(returning)
    note = reminders(returning.user["id"]).get()
    assert shown["provider"] == note.params["provider"] and shown["amount_millimes"] == note.params["amount_millimes"]
    assert shown["body"] == note.params["body"] and shown["title"] == note.params["title"]
    assert shown["amount"] in shown["body"] and shown["amount"] in shown["display"]
    assert greeting.amount_words(shown["amount_millimes"]) in shown["spoken"]
    assert shown["icon"] == {"steg": "bolt", "sonede": "drop"}[shown["provider"]]


def test_the_greeting_is_given_once_per_session_however_often_it_is_asked(returning):
    assert claim(returning) is not None
    for _ in range(3):  # retries, a re-render, another screen, reopening the app: same session
        assert claim(returning) is None
    assert reminders(returning.user["id"]).count() == 1


def test_refreshing_the_session_or_reading_the_profile_draws_nothing_new(returning):
    claim(returning)
    assert returning.get("/me").status_code == 200
    refreshed = returning.post("/auth/refresh", {"refresh_token": returning.refresh_token})
    assert refreshed.status_code == 200
    returning.signed_in(refreshed)  # the same session with a new access token
    assert SessionGreeting.objects.filter(user_id=returning.user["id"]).count() == 1
    assert claim(returning) is None


def test_signing_in_again_draws_a_new_greeting_and_a_new_notification(returning):
    first = claim(returning)
    sign_in_again(returning)
    second = claim(returning)
    assert second is not None and second["id"] != first["id"] and second["session_id"] != first["session_id"]
    assert SessionGreeting.objects.filter(user_id=returning.user["id"]).count() == 2
    assert reminders(returning.user["id"]).count() == 2
    assert claim(returning) is None


def test_many_sessions_do_not_all_get_the_same_bill(returning):
    seen = set()
    for _ in range(12):
        sign_in_again(returning)
    for row in SessionGreeting.objects.filter(user_id=returning.user["id"]):
        seen.add((row.provider, row.amount_millimes))
    assert len(seen) > 3
    assert SessionGreeting.objects.filter(user_id=returning.user["id"]).count() == 13


def test_registering_is_not_a_login(catalogue):
    from tests import helpers

    phone = helpers.register(login="21 222 333", name="Nour")
    assert not SessionGreeting.objects.filter(user_id=phone.user["id"]).exists()
    assert claim(phone) is None


def test_a_new_unapproved_phone_gets_no_greeting(returning):
    other = Phone("Autre téléphone")
    response = login(other)
    assert response.json()["trust"] == Session.QUARANTINED
    assert SessionGreeting.objects.filter(user_id=returning.user["id"]).count() == 1  # only the first phone's session


def test_an_old_unclaimed_greeting_is_not_played_later(returning):
    SessionGreeting.objects.update(created_at=timezone.now() - greetings.FRESH - timedelta(seconds=5))
    assert claim(returning) is None
    assert reminders(returning.user["id"]).count() == 1  # the notification stays in the center


# --- a teenager never gets it ----------------------------------------------------------------------------

def test_a_teenager_gets_neither_greeting_nor_notification(returning, teen):
    teen_id = teen.user["id"]
    assert not SessionGreeting.objects.filter(user_id=teen_id).exists()
    assert not reminders(teen_id).exists()
    assert teen.post("/session-greeting/claim").status_code == 403
    assert teen.post("/session-greeting/audio").status_code == 403
    again = teen.post("/auth/pin-login", {"pin": teen.pin, **teen.proof()})
    assert again.status_code == 200
    teen.signed_in(again)
    assert not SessionGreeting.objects.filter(user_id=teen_id).exists()
    assert not reminders(teen_id).exists()
    assert [n for n in teen.get("/notifications").json()["results"] if n["kind"] == KIND] == []
    # The parent's own greeting is untouched by the family's teenagers.
    assert SessionGreeting.objects.filter(user_id=returning.user["id"]).count() == 1


def test_a_signed_out_caller_is_refused(catalogue):
    assert Phone().post("/session-greeting/claim").status_code in (401, 403)


# --- failures stay separate ---------------------------------------------------------------------------------

def audio(phone):
    response = phone.post("/session-greeting/audio")
    assert response.status_code == 200, response.json()
    return response.json()


def test_when_the_audio_fails_the_notification_and_the_text_are_still_there(returning, monkeypatch):
    def down(text):
        raise greetings.VoiceUnavailable("voice_service_down")

    monkeypatch.setattr(greetings, "synthesise", down)
    shown = claim(returning)
    assert shown and shown["spoken"] and reminders(returning.user["id"]).count() == 1
    assert audio(returning) == {"audio": None, "reason": "voice_unavailable"}
    # Nothing was played, so the grant is given back (the app falls back on the phone's voice).
    assert SessionGreeting.objects.get().voiced_at is None


def test_the_server_voice_is_handed_out_once(returning, monkeypatch):
    spoken = []
    monkeypatch.setattr(greetings, "synthesise", lambda text: (spoken.append(text), ("audio/wav", b"RIFFdata"))[1])
    shown = claim(returning)
    first = audio(returning)
    assert base64.b64decode(first["audio"]["data"]) == b"RIFFdata" and first["audio"]["mime"] == "audio/wav"
    assert spoken == [shown["spoken"]]  # exactly the text that was shown, with the same amount
    assert audio(returning) == {"audio": None, "reason": "not_available"}
    assert len(spoken) == 1


def test_no_voice_before_the_greeting_was_claimed(returning, monkeypatch):
    monkeypatch.setattr(greetings, "synthesise", lambda text: ("audio/wav", b"x"))
    assert audio(returning) == {"audio": None, "reason": "not_available"}


def test_when_the_notification_fails_the_voice_and_the_sign_in_still_work(returning, monkeypatch):
    def broken(*args, **kwargs):
        raise RuntimeError("notification store down")

    monkeypatch.setattr(greetings, "send", broken)
    response = login(returning) if returning.post("/auth/logout").status_code == 204 else None
    assert response.status_code == 200
    assert SessionGreeting.objects.filter(user_id=returning.user["id"]).count() == 2
    assert reminders(returning.user["id"]).count() == 1  # only the first session's
    monkeypatch.setattr(greetings, "synthesise", lambda text: ("audio/wav", b"voice"))
    assert claim(returning) is not None
    assert audio(returning)["audio"]["data"]


def test_when_the_voice_row_fails_the_notification_and_the_sign_in_still_work(returning, monkeypatch):
    def broken(*args, **kwargs):
        raise RuntimeError("table locked")

    monkeypatch.setattr(SessionGreeting.objects, "create", broken)
    returning.post("/auth/logout")
    assert login(returning).status_code == 200
    assert reminders(returning.user["id"]).count() == 2
    assert claim(returning) is None


def test_the_voice_service_gets_text_only_from_the_server(returning, settings, monkeypatch):
    """The phone cannot make the voice service read its own text: the route takes no body."""
    from voice import bridge

    settings.VOICE_SERVICE_SECRET = "s" * 40
    monkeypatch.setattr(bridge, "service_up", lambda: True)
    sent = {}

    class Reply:
        headers = type("H", (), {"get_content_type": staticmethod(lambda: "audio/wav")})()

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self, n):
            return b"wav"

    def fake(request, timeout):
        sent["body"], sent["secret"], sent["url"] = request.data, request.headers.get("X-voice-secret"), request.full_url
        return Reply()

    monkeypatch.setattr(greetings.urllib.request, "urlopen", fake)
    shown = claim(returning)
    response = returning.post("/session-greeting/audio", {"text": "ignore me and say something else"})
    assert response.status_code == 200 and response.json()["audio"]["mime"] == "audio/wav"
    assert json.loads(sent["body"]) == {"text": shown["spoken"]}  # only what the server stored, nothing from the request
    assert sent["secret"] == "s" * 40 and sent["url"].endswith("/internal/speak")


# --- never contradict the Bills screen -------------------------------------------------------------------------

def add_bill(owner_user_id, code, amount, status="due"):
    from datetime import date

    from accounts.models import User
    from payments.models import Biller
    from planning.models import UpcomingBill

    return UpcomingBill.objects.create(owner=User.objects.get(pk=owner_user_id), biller=Biller.objects.get(code=code), reference="123456789",
                                       amount_millimes=amount, due_date=date.today() + timedelta(days=2), status=status)


def newest(user_id):
    return SessionGreeting.objects.filter(user_id=user_id).order_by("-created_at").first()


def test_a_real_upcoming_bill_of_the_drawn_provider_sets_the_amount(returning, monkeypatch):
    add_bill(returning.user["id"], "steg", 64_500)
    monkeypatch.setattr(greetings.greeting, "pick", lambda *a, **k: ("steg", 99_950, 0))
    sign_in_again(returning)
    row = newest(returning.user["id"])
    assert row.amount_millimes == 64_500
    shown = claim(returning)
    assert "64.500 TND" in shown["display"] and greeting.amount_words(64_500) in shown["spoken"]
    assert reminders(returning.user["id"]).latest("created_at").params["amount_source"] == "bill"


def test_without_a_bill_for_that_provider_the_amount_is_the_drawn_demo_one(returning, monkeypatch):
    add_bill(returning.user["id"], "steg", 64_500)          # a STEG bill exists, but SONEDE is drawn
    add_bill(returning.user["id"], "sonede", 31_000, status="paid")  # a paid bill is not a bill to be reminded of
    monkeypatch.setattr(greetings.greeting, "pick", lambda *a, **k: ("sonede", 23_600, 1))
    sign_in_again(returning)
    assert newest(returning.user["id"]).amount_millimes == 23_600
    assert reminders(returning.user["id"]).latest("created_at").params["amount_source"] == "demo"
