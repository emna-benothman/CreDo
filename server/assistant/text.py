"""Text normalisation shared by the amount parser, the rules parser and the evaluations."""
import re
import unicodedata

ARABIC_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫٬", "01234567890123456789,,")
ARABIC_FOLD = str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ى": "ي", "ة": "ه", "ؤ": "و", "ئ": "ي",
                             "ڨ": "ق", "ڤ": "ف", "ـ": None})
DIACRITICS = re.compile("[ً-ٰٟۖ-ۭ]")


def normalise(text):
    """Lower case, no accents, no Arabic diacritics, one form per Arabic letter."""
    value = unicodedata.normalize("NFKC", text or "").translate(ARABIC_DIGITS)
    value = DIACRITICS.sub("", value).translate(ARABIC_FOLD)
    value = "".join(c for c in unicodedata.normalize("NFD", value.lower()) if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", value.replace("’", "'")).strip()


_ARABIC_TO_LATIN = {"ا": "", "ب": "b", "ت": "t", "ث": "t", "ج": "j", "ح": "h", "خ": "k", "د": "d", "ذ": "d",
                    "ر": "r", "ز": "z", "س": "s", "ش": "s", "ص": "s", "ض": "d", "ط": "t", "ظ": "d", "ع": "",
                    "غ": "g", "ف": "f", "ق": "k", "ك": "k", "ل": "l", "م": "m", "ن": "n", "ه": "", "و": "",
                    "ي": "", "ء": ""}


def skeleton(name):
    """Consonants only, so that « Adam » and « آدم » can be compared. Rough on purpose:
    callers must refuse when two family members match."""
    value = normalise(name)
    if re.search("[؀-ۿ]", value):
        letters = "".join(_ARABIC_TO_LATIN.get(c, "") for c in value)
    else:
        value = value.replace("ch", "s").replace("sh", "s").replace("kh", "k").replace("th", "t").replace("ou", "")
        letters = "".join(c for c in value.replace("c", "k").replace("q", "k") if c.isalpha() and c not in "aeiouyhw")
    return re.sub(r"(.)\1+", r"\1", letters)


def words(text):
    return re.findall(r"[^\W_]+(?:'[^\W_]+)?", normalise(text))
