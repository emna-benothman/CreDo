"""The playful login greeting: CreDo teases a parent about a SIMULATED STEG or SONEDE bill.

Nothing here is a real bill. The provider and the amount are drawn once, when a parent session opens,
and stored (SessionGreeting): the voice, the toast and the notification all read the same row, so they
can never disagree. The amount is never added to the ledger, to the bills of the account or to the
reminders of planning.

Texts exist twice, as everywhere in CreDo's voice path: `spoken` in Arabic letters (what the voice
reads, with the amount spelled in Derja) and `display` in Latin letters (arabizi, what is shown).
The number words are the same as api/src/domain/amounts.ts (millimesToDerja); a test compares them.
"""
import random

STEG, SONEDE = "steg", "sonede"
PROVIDERS = (STEG, SONEDE)
NAMES = {STEG: "STEG", SONEDE: "SONEDE"}
SPOKEN_NAMES = {STEG: "الستاغ", SONEDE: "الصوناد"}
ICONS = {STEG: "bolt", SONEDE: "drop"}  # the icons of the Biller catalogue (payments.Biller.icon)
# Believable household bills, in millimes, in steps of 50 millimes like the real ones (47.800, 82.450...).
RANGES = {STEG: (22_000, 185_000), SONEDE: (9_000, 96_000)}
STEP = 50

# --- amounts in words (Tunisian Derja, Arabic letters) -----------------------------------------------

UNITS = ["", "واحد", "اثنين", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمنية", "تسعة", "عشرة",
         "حداش", "اثناش", "ثلطاش", "أربعطاش", "خمسطاش", "سطاش", "سبعطاش", "ثمنطاش", "تسعطاش"]
TENS = ["", "", "عشرين", "ثلاثين", "أربعين", "خمسين", "ستين", "سبعين", "ثمانين", "تسعين"]
HUNDREDS = ["", "مية", "ميتين", "ثلاثمية", "أربعمية", "خمسمية", "ستمية", "سبعمية", "ثمنمية", "تسعمية"]


def _below_1000(n):
    hundreds, rest = divmod(n, 100)
    parts = []
    if hundreds:
        parts.append(HUNDREDS[hundreds])
    if rest:
        if rest < 20:
            parts.append(UNITS[rest])
        elif rest % 10:
            parts.append(f"{UNITS[rest % 10]} و {TENS[rest // 10]}")
        else:
            parts.append(TENS[rest // 10])
    return " و ".join(parts)


def number_words(n):
    if n == 0:
        return "صفر"
    millions, thousands, rest = n // 1_000_000, n % 1_000_000 // 1000, n % 1000
    parts = []
    if millions:
        parts.append("مليون" if millions == 1 else "زوز ملاين" if millions == 2
                     else f"{number_words(millions)} {'ملاين' if millions <= 10 else 'مليون'}")
    if thousands:
        parts.append("ألف" if thousands == 1 else "ألفين" if thousands == 2
                     else f"{_below_1000(thousands)} {'آلاف' if thousands <= 10 else 'ألف'}")
    if rest:
        parts.append(_below_1000(rest))
    return " و ".join(parts)


def amount_words(millimes):
    """772500 -> « سبعمية و اثنين و سبعين دينار و خمسمية مليم »."""
    dinars, rest = divmod(abs(int(millimes)), 1000)
    said = ("دينار واحد" if dinars == 1 else "زوز دينارات" if dinars == 2
            else f"{number_words(dinars)} دينار" if dinars else "")
    mill = f"{number_words(rest)} مليم" if rest else ""
    return " و ".join(p for p in (said, mill) if p) or "صفر دينار"


def amount_text(millimes):
    """47800 -> « 47.800 TND » (three decimals, as the TND is written)."""
    return f"{millimes // 1000}.{millimes % 1000:03d} TND"


# --- the variants -----------------------------------------------------------------------------------
# {A} is the amount. Each variant: (display, spoken, title, body-before-the-amount). The two sentences
# say the same thing; the spoken one is written for the ear (Arabic letters, no digits, no emoji).

VARIANTS = {
    STEG: [
        ("Aaslema! Ya weldi, STEG mazelt testanna fik! Famma facture b {A} ma khallasthech. Ma tkhallihech testanna barcha!",
         "أسلامة! يا ولدي، الستاغ مازالت تستنى فيك! فمّا فاتورة بـ {A} ما خلّصتهاش. ما تخلّيهاش تستنى برشا!",
         "Ya weldi, facturek! 😂", "Mazelt ma khallasthech!"),
        ("Chnouwa el akhbar! STEG t7eb tfakkrek: facture b {A}. Mazelt ma khallasthech, ya 3ammi, el dhaw ma yestannech!",
         "شنوّة الأخبار! الستاغ تحب تفكّرك: فاتورة بـ {A}. مازلت ما خلّصتهاش، يا عمّي، الضو ما يستناش!",
         "STEG tstanna fik ⚡", "El dhaw ma yestannech!"),
        ("Ya si, STEG b3athetlek salem w facture b {A}. Nans7ek ma tenshech fiha!",
         "يا سي، الستاغ بعثتلك سلام و فاتورة بـ {A}. ننصحك ما تنساش فيها!",
         "STEG b3athetlek salem 💡", "Ma tenshech fiha!"),
        ("Mar7be bik! STEG t9ollek: facture b {A}. Khallesha qbal ma yetfa el dhaw, 7ata el compteur yestahi!",
         "مرحبا بيك! الستاغ تقلّك: فاتورة بـ {A}. خلّصها قبل ما يطفى الضو، حتى العدّاد يستحي!",
         "El compteur yestahi 😅", "Khallesha qbal ma yetfa el dhaw!"),
        ("Ya3tik essa7a! El dhaw 3andou facture: STEG t7eb {A}. Ma tkhallihech tetkabbar!",
         "يعطيك الصحة! الضو عندو فاتورة: الستاغ تحب {A}. ما تخلّيهاش تتكبّر!",
         "El dhaw 3andou facture 😂", "Ma tkhallihech tetkabbar!"),
    ],
    SONEDE: [
        ("Aaslema! SONEDE t7eb tfakkrek: famma facture d'eau b {A}, mazelt ma khallasthech!",
         "أسلامة! الصوناد تحب تفكّرك: فمّا فاتورة ماء بـ {A}، مازلت ما خلّصتهاش!",
         "SONEDE tdhakkrek! 💧", "Ma tenshech tkhalles!"),
        ("Ya si, SONEDE mazelt testanna! {A} facture. Ma tkhallihomch yebdew yeb3thoulek rappels!",
         "يا سي، الصوناد مازالت تستنى! فاتورة بـ {A}. ما تخلّيهمش يبداو يبعثولك تذكيرات!",
         "SONEDE mazelt testanna 💧", "Ma tkhallihomch yeb3thoulek rappels!"),
        ("Chnouwa, el ma yjri w el facture waqfa? SONEDE t9ollek: {A}!",
         "شنوّة، الما يجري و الفاتورة واقفة؟ الصوناد تقلّك: {A}!",
         "El ma yjri, el facture la 😂", "El facture mazelt waqfa!"),
        ("Mar7be bik! SONEDE b3athetlek facture b {A}. Khalles qbal ma tnashef el robinet!",
         "مرحبا بيك! الصوناد بعثتلك فاتورة بـ {A}. خلّص قبل ما تنشّف الروبيني!",
         "SONEDE w el robinet 🚰", "Khalles qbal ma yenshef el robinet!"),
        ("Ya3tik essa7a! SONEDE tfakkrek b facture d'eau b {A}. Ma tensech, el ma ghali!",
         "يعطيك الصحة! الصوناد تفكّرك بفاتورة الماء بـ {A}. ما تنساش، الما غالي!",
         "Facture d'eau, ya weldi 💦", "Ma tensech, el ma ghali!"),
    ],
}

# Said or written after the amount, so that nobody takes the joke for a real notice.
DISCLAIMER_SPOKEN = "هذا تذكير للتسلية برك، مش فاتورة حقيقية."
DISCLAIMER_DISPLAY = "Hedha tdhkir démo bark, mich facture 7a9i9ia."
DEMO_TAG = "(démo)"  # right after the amount in the short texts: the notification must not hide it behind a truncation


def pick(previous_variant=None, previous_provider=None, rng=None):
    """A provider, an amount and a variant. Never the same variant twice in a row for the same provider."""
    rng = rng or random.SystemRandom()
    provider = rng.choice(PROVIDERS)
    low, high = RANGES[provider]
    amount = rng.randrange(low // STEP, high // STEP + 1) * STEP
    count = len(VARIANTS[provider])
    options = [i for i in range(count) if not (provider == previous_provider and i == previous_variant)]
    return provider, amount, rng.choice(options)


def compose(provider, amount_millimes, variant):
    """Every text of one greeting, from the three facts that were drawn."""
    display, spoken, title, tail = VARIANTS[provider][variant]
    shown_amount = amount_text(amount_millimes)
    return {
        "display": display.replace("{A}", shown_amount) + f" ({DISCLAIMER_DISPLAY})",
        "spoken": spoken.replace("{A}", amount_words(amount_millimes)) + f" {DISCLAIMER_SPOKEN}",
        "title": title,
        "body": f"{NAMES[provider]}: {shown_amount} {DEMO_TAG}. {tail}",
    }
