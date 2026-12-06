"""Amounts in four languages. A wrong amount shown without a question is the worst failure."""
import pytest

from assistant.amounts import AMBIGUOUS, MISSING, OK, SEVERAL, parse


@pytest.mark.parametrize("text,millimes", [
    ("envoie 10 dinars à Adam", 10_000), ("envoie 12,500 DT", 12_500), ("envoie 10dt", 10_000),
    ("12 dinars 500", 12_500), ("12 dinars et 500 millimes", 12_500), ("500 millimes", 500),
    ("mille cinq cents millimes", 1_500), ("un dinar", 1_000), ("quatre-vingt-dix dinars", 90_000),
    ("soixante quinze dinars", 75_000), ("cent cinquante dinars", 150_000), ("envoie 1 000 dinars", 1_000_000),
    ("send twenty five dinars", 25_000), ("send a dinar and a half", 1_500), ("two hundred dinars", 200_000),
    ("ابعث عشرة دنانير لآدم", 10_000), ("ابعث خمسة وعشرين دينار", 25_000), ("دينار و نص", 1_500),
    ("خمسة دنانير ونصف", 5_500), ("12 dinars et demi", 12_500), ("two dinars and a half", 2_500),
    ("زوز دنانير", 2_000), ("دينارين", 2_000), ("ابعث ٢٠ دينار", 20_000), ("خمسميه مليم", 500),
    ("b3ath 3achra dinar l adam", 10_000), ("ab3ath khamsa w 3echrin dinar", 25_000),
    ("envoie 10 dinars à Adam au 22 111 333", 10_000),
])
def test_clear_amounts(text, millimes):
    result = parse(text)
    assert (result.status, result.millimes) == (OK, millimes), result


@pytest.mark.parametrize("text", ["5000", "envoie 150 à Adam", "khamsa lef", "خمسة آلاف", "ابعث ميه لآدم"])
def test_large_bare_numbers_are_never_guessed(text):
    result = parse(text)
    assert result.status == AMBIGUOUS and len(result.candidates) == 2
    assert result.candidates[1] == result.candidates[0] * 1000


@pytest.mark.parametrize("text", ["envoie dix, non vingt dinars", "send 10 or 20 dinars",
                                  "ابعث عشرة لا عشرين دينار", "15 par paiement et 40 par jour"])
def test_two_different_amounts_ask_again(text):
    assert parse(text).status == SEVERAL


@pytest.mark.parametrize("text", ["combien j'ai dépensé les 7 derniers jours", "one of my bills", "quel est mon solde",
                                  "appelle le 22111333", "zéro dinar"])
def test_no_money_in_these(text):
    assert parse(text).status == MISSING


@pytest.mark.parametrize("text", [
    "give Adam two dinners and a half.",            # as heard: « 2 dinars and a half »
    "أرسل 5 الضنانيرة ونصفع إلى بني",                # as heard: « خمسة دنانير ونصف »
    "envoie un dinar et quart", "ابعث دينارين وربع"])
def test_a_fraction_that_cannot_be_placed_asks_instead_of_dropping_it(text):
    # Regression from the spoken-command evaluation: the half was silently lost.
    assert parse(text).status == MISSING, parse(text)


def test_small_bare_number_is_flagged_as_assumed_and_big_ones_as_large():
    assert parse("envoie 8 à Adam").assumed_unit is True
    assert parse("envoie 200 dinars").large is True and parse("envoie 20 dinars").large is False
