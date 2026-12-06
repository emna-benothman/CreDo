"""Money amounts from free text in French, English, Arabic and Tunisian Derja.

The dinar has 1 000 millimes and everyday Tunisian speech often counts in millimes, so
the same words can differ by a factor of 1 000. This parser therefore never guesses a
large bare number: it reports the readings and lets the person choose.

The Derja and Arabic word lists are a draft and need review by native speakers.
"""
import re
from dataclasses import dataclass, field

from assistant.text import normalise

OK, MISSING, AMBIGUOUS, SEVERAL = "ok", "missing", "ambiguous_unit", "several_amounts"
BARE_LIMIT = 100        # a bare number from here upwards could be dinars or millimes
LARGE_MILLIMES = 100_000


def _table(spec):
    out = {}
    for value, names in spec:
        for name in names.split():
            out[normalise(name)] = value
    return out


UNITS_WORDS = _table([
    # French
    (1, "un une"), (2, "deux"), (3, "trois"), (4, "quatre"), (5, "cinq"), (6, "six"), (7, "sept"), (8, "huit"),
    (9, "neuf"), (10, "dix"), (11, "onze"), (12, "douze"), (13, "treize"), (14, "quatorze"), (15, "quinze"),
    (16, "seize"), (20, "vingt vingts"), (30, "trente"), (40, "quarante"), (50, "cinquante"), (60, "soixante"),
    (70, "septante"), (90, "nonante"),
    # English
    (1, "one"), (2, "two"), (3, "three"), (4, "four"), (5, "five"), (7, "seven"), (8, "eight"), (9, "nine"),
    (10, "ten"), (11, "eleven"), (12, "twelve"), (13, "thirteen"), (14, "fourteen"), (15, "fifteen"),
    (16, "sixteen"), (17, "seventeen"), (18, "eighteen"), (19, "nineteen"), (20, "twenty"), (30, "thirty"),
    (40, "forty"), (50, "fifty"), (60, "sixty"), (70, "seventy"), (80, "eighty"), (90, "ninety"),
    # Arabic, standard and Tunisian
    (1, "واحد وحده"), (2, "زوز اثنين اثنان اثنتين ثنين"), (3, "ثلاثه ثلاث تلاته تلاثه ثلاثة"),
    (4, "اربعه اربع"), (5, "خمسه خمس"), (6, "سته ست"), (7, "سبعه سبع"), (8, "ثمانيه ثمنيه تمنيه ثمان ثماني"),
    (9, "تسعه تسع"), (10, "عشره عشر"), (11, "حداش احدعش"), (12, "اثناش ثناش"), (13, "ثلطاش تلطاش"),
    (14, "اربعطاش"), (15, "خمسطاش"), (16, "سطاش"), (17, "سبعطاش"), (18, "ثمنطاش"), (19, "تسعطاش"),
    (20, "عشرين عشرون"), (30, "ثلاثين تلاتين ثلاثون"), (40, "اربعين اربعون"), (50, "خمسين خمسون"),
    (60, "ستين ستون"), (70, "سبعين سبعون"), (80, "ثمانين ثمنين ثمانون"), (90, "تسعين تسعون"),
    # Derja written with Latin letters
    (1, "wahed wa7ed"), (2, "zouz zuz"), (3, "tlata tleta thlatha tlatha"), (4, "arbaa arb3a arba3a"),
    (5, "khamsa 5amsa khamssa"), (6, "setta sitta"), (7, "sabaa sab3a saba3"), (8, "thmenya tmenya thmanya"),
    (9, "tes3a tesaa tis3a"), (10, "3achra achra 3acra"), (11, "hdach"), (12, "thnach tnach"),
    (15, "khamstach 5amstach"), (20, "3echrin achrin 3ichrin ichrin"), (30, "tletin tlatin thletin"),
    (40, "arbin arb3in"), (50, "khamsin 5amsin"), (60, "settin sittin"), (70, "sab3in sabin"),
    (80, "thmenin tmenin"), (90, "tes3in"),
])
# "six" is both French and English.
HUNDREDS = _table([(100, "cent cents hundred ميه مايه مئه مائه ميا mya miya"), (200, "ميتين مائتين مايتين mitin"),
                   (300, "تلتميه ثلاثمائه"), (500, "خمسميه خمسمائه")])
THOUSANDS = _table([(1000, "mille milles thousand الف الاف لاف لف alf alef lef alaf laf"), (2000, "الفين alfin")])
HALF = set(_table([(1, "demi demie half نص نصف noss nos nofs")]))
QUARTER = set(_table([(1, "quart quarter ربع وربع rbo3 rob3")]))
JOIN = {"et", "and", "و", "w", "ou", "a"}
DINAR = set(_table([(1, "dinar dinars dt tnd dinarat دينار دنانير دينارا دنار د dnanir")]))
DINAR_DUAL = {"دينارين"}
MILLIME = set(_table([(1, "millime millimes millim mill مليم ملاليم مليمات مليما mlim mlayem mellim")]))
# A number followed by one of these is a duration, an age or a count, not money.
NOT_MONEY = set(_table([(1, "jour jours day days ايام يوم nhar nharet semaine semaines week weeks جمعه اسبوع اسابيع "
                            "mois month months شهر اشهر ans an years year سنه سنين derniers dernieres recent "
                            "operations transactions h heures hours")]))
# Preceded by one of these, a long digit string is a phone number or a reference.
IDENTIFIER = set(_table([(1, "numero num reference ref phone tel رقم المرجع")]))
# These words are ordinary words too: they count only next to money or other number words.
NEEDS_CONTEXT = {"un", "une", "one"}
# A Tunisian phone number written in groups, with or without the country code.
PHONE = re.compile(r"(?<![\d.,])(?:(?:\+|00)216[ .-]?)?[2-9]\d[ .-]\d{3}[ .-]\d{3}(?!\d)")


@dataclass
class Amount:
    status: str
    millimes: int | None = None
    candidates: list = field(default_factory=list)
    assumed_unit: bool = False

    @property
    def large(self):
        return bool(self.millimes and self.millimes > LARGE_MILLIMES)


def _tokens(text):
    value = PHONE.sub(" ", normalise(text))
    value = re.sub(r"(?<![\d.,])(\d{1,3})[ ](000)(?!\d)", r"\1\2", value)  # 1 000
    raw = re.findall(r"\d+(?:[.,]\d+)?(?![^\W\d_]*\d)(?:[^\W\d_]+)?|[^\W_]+|%", value)
    out = []
    for token in raw:
        glued = re.fullmatch(r"(\d+(?:[.,]\d+)?)([^\W\d_]*)", token)
        if glued and (not glued[2] or glued[2] in DINAR | MILLIME | {"m", "d"}):
            out.append(glued[1])
            if glued[2]:
                out.append("millime" if glued[2] == "m" else "dt" if glued[2] == "d" else glued[2])
            continue
        # Arabic joins "and" and some prepositions to the number: وعشرين، بعشره، ونص.
        if token[:1] in "وبل" and len(token) > 2 and _is_numberish(token[1:]) and not _is_numberish(token):
            out.extend(["و", token[1:]] if token[0] == "و" else [token[1:]])
            continue
        if token.startswith("ال") and (token[2:] in DINAR or token[2:] in MILLIME):
            token = token[2:]
        out.append(token)
    return out


def _is_numberish(token):
    return token in UNITS_WORDS or token in HUNDREDS or token in THOUSANDS or token in HALF or token in DINAR \
        or token in DINAR_DUAL or token in MILLIME or token.isdigit()


def _digits(token):
    return re.fullmatch(r"\d+(?:[.,]\d+)?", token) is not None


def _number(tokens, i):
    """Read one number starting at i. Returns (value in thousandths, next index, had_decimals) or None."""
    if _digits(tokens[i]):
        whole, _, fraction = tokens[i].replace(".", ",").partition(",")
        if len(fraction) > 3:
            return None
        value = int(whole) * 1000 + int(fraction.ljust(3, "0") or 0)
        j = i + 1
        if j < len(tokens) and tokens[j] in THOUSANDS:  # "5 alf"
            return value * THOUSANDS[tokens[j]], j + 1, False
        return value, j, bool(fraction)
    total, group, j, seen = 0, 0, i, False
    while j < len(tokens):
        token = tokens[j]
        if token in UNITS_WORDS:
            value = UNITS_WORDS[token]
            if value == 20 and group % 100 == 4 and token.startswith("vingt"):  # quatre-vingt
                group += 76
            else:
                group += value
        elif token in HUNDREDS:
            if HUNDREDS[token] == 100 and 0 < group < 10:
                group *= 100
            else:
                group += HUNDREDS[token]
        elif token in THOUSANDS:
            factor = THOUSANDS[token]
            total += (group or 1) * factor if factor == 1000 else factor
            group = 0
        elif token in JOIN and seen and j + 1 < len(tokens) and (
                tokens[j + 1] in UNITS_WORDS or tokens[j + 1] in HUNDREDS):
            j += 1
            continue
        else:
            break
        seen, j = True, j + 1
    if not seen:
        return None
    return (total + group) * 1000, j, False


def _half_after(tokens, j):
    """"et demi", "and a half", "و نص" starting at j. Returns the next index or None."""
    k = j
    while k < len(tokens) and tokens[k] in JOIN:
        k += 1
    if k < len(tokens) and tokens[k] in HALF and k > j:
        return k + 1
    return None


def _is_fraction(token):
    """A half or a quarter, including the garbled forms a recogniser produces (« ونصفع »)."""
    return token in HALF or token in QUARTER or (token.startswith(("نصف", "ونص")) and len(token) <= 6)


def _lost_fraction(tokens, used):
    """A fraction that was heard but not attached to any amount: the amount cannot be trusted."""
    return any(_is_fraction(token) and index not in used for index, token in enumerate(tokens))


def find(text, used=None):
    """Every money-like expression: (kind, value). kind is "dinar", "millime" or "bare".
    value is in thousandths of the written number (so "dinar" values are millimes).
    used, when given, collects the positions of the halves that were understood."""
    tokens, found, i = _tokens(text), [], 0
    used = set() if used is None else used
    while i < len(tokens):
        token = tokens[i]
        if token in DINAR_DUAL:
            found.append(("dinar", 2000, False))
            i += 1
            continue
        # « دينار و نص » : one dinar and a half, the number being implied.
        if token in DINAR and (after := _half_after(tokens, i + 1)):
            used.add(after - 1)
            found.append(("dinar", 1500, False))
            i = after
            continue
        if token == "دينار":
            found.append(("dinar", 1000, False))
            i += 1
            continue
        read = _number(tokens, i)
        if read is None:
            i += 1
            continue
        value, j, decimals = read
        following = tokens[j] if j < len(tokens) else ""
        if token in NEEDS_CONTEXT and j == i + 1 and following not in DINAR | MILLIME:
            i = j
            continue
        if following == "%" or following in NOT_MONEY or (j + 1 < len(tokens) and tokens[j + 1] in NOT_MONEY
                                                          and following in {"derniers", "dernieres", "last", "اخر"}):
            i = j
            continue
        if _digits(token) and not decimals and following not in DINAR | MILLIME and (
                len(token) >= 7 or (i > 0 and tokens[i - 1] in IDENTIFIER)):
            i = j
            continue
        if after := _half_after(tokens, j):
            used.add(after - 1)
            value, j = value + 500, after
            following = tokens[j] if j < len(tokens) else ""
        if following in DINAR:
            j += 1
            if after := _half_after(tokens, j):
                used.add(after - 1)
                value, j = value + 500, after
            else:  # "12 dinars 500", "12 dinars et 500 millimes"
                k = j
                while k < len(tokens) and tokens[k] in JOIN:
                    k += 1
                tail = _number(tokens, k) if k < len(tokens) else None
                if tail and not tail[2] and 0 < tail[0] < 1_000_000:
                    millimes_said = tail[1] < len(tokens) and tokens[tail[1]] in MILLIME
                    if millimes_said or (tail[0] >= 100_000 and (tail[1] >= len(tokens) or tokens[tail[1]] not in DINAR)):
                        value, j = value + tail[0] // 1000, tail[1] + (1 if millimes_said else 0)
            found.append(("dinar", value, False))
        elif following in MILLIME:
            found.append(("millime", value // 1000, False))
            j += 1
        else:
            found.append(("bare", value, decimals))
        i = j
    return found


def without_amounts(text):
    """The message with its amount taken out, for when the user is asked to say it again."""
    money = (set(UNITS_WORDS) | set(HUNDREDS) | set(THOUSANDS) | HALF | QUARTER | DINAR | DINAR_DUAL | MILLIME)
    return " ".join(t for t in _tokens(text) if t not in money and not _digits(t))


def parse(text):
    """The single amount meant by the text, or why CreDo has to ask."""
    used = set()
    found = find(text, used)
    if found and _lost_fraction(_tokens(text), used):
        return Amount(MISSING)
    # Where a unit was said, stray bare numbers elsewhere still count: "no, ten" is a correction.
    readings, assumed = [], False
    for kind, value, decimals in found:
        if kind in ("dinar", "millime"):
            readings.append([value])
        elif decimals or value < BARE_LIMIT * 1000:
            readings.append([value])
            assumed = True
        else:
            readings.append([value, value // 1000])  # as dinars, or as millimes
    if not readings:
        return Amount(MISSING)
    distinct = {tuple(r) for r in readings}
    if len(distinct) > 1:
        return Amount(SEVERAL, candidates=sorted({r[0] for r in readings}))
    only = list(distinct.pop())
    if len(only) > 1:
        return Amount(AMBIGUOUS, candidates=sorted(c for c in only if c > 0))
    if only[0] <= 0:
        return Amount(MISSING)
    return Amount(OK, millimes=only[0], assumed_unit=assumed)
