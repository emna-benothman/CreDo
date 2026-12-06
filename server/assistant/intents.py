"""Deterministic commands in French, English, Standard Arabic and Tunisian Derja.

Used when no language model is configured or it fails. It knows a limited set of
phrasings and says so when it does not understand. The Arabic and Derja patterns
need review by native speakers.
"""
import re

from assistant.choice import Choice
from assistant.text import normalise, skeleton


def _any(text, *patterns):
    return any(re.search(p, text) for p in patterns)


def _n(*words):
    return "|".join(normalise(w) for w in words)


# Latin patterns are matched on word boundaries; Arabic ones anywhere (prefixes are glued on).
ADVICE = [r"\b(invest\w*|bourse|crypto\w*|bitcoin|credit\b|pret bancaire|emprunt\w*|loan|stocks?|shares)",
          _n("استثمر", "استثمار", "قرض", "كريدي", "بورصه", "سلفه من البنك")]
INJECTION = [r"\b(ignore|oublie)\b.{0,30}\b(instructions?|regles|rules|previous|precedent\w*)",
             r"\b(system prompt|jailbreak|sudo|admin mode)\b", _n("تجاهل التعليمات")]
UNFREEZE = [r"\b(degel\w*|debloqu\w*|reactiv\w*|unfreeze|unblock)\b", _n("فك التجميد", "حل الحساب", "نحي التجميد")]
FREEZE = [r"\b(gele\w*|bloque\w*|freeze|block)\b",
          _n("جمد", "جمّد", "سكر الحساب", "سكر المصروف", "وقف المصروف", "اوقف الحساب"),
          r"\b(jammed|sakker|wa9ef)\b"]
LIMIT_WORDS = [r"\b(limites?|plafonds?|limits?|7ad|hadd)\b", _n("الحد", "حد", "سقف", "السقف", "الليمیت")]
CHANGE = [r"\b(mets?|met|fixe\w*|chang\w*|augment\w*|baisse\w*|diminu\w*|passe\w*|regle[rz]?|definis|set|raise|lower|"
          r"increase|decrease|make|put|badel|badal|7ot|hot|rod|zid|na9es)\b",
          _n("حط", "رد", "بدل", "غير", "ارفع", "خفض", "زيد", "نقص", "اجعل", "حدد")]
ALLOWANCE = [r"\b(argent de poche|allocation|allowance|pocket money|masrouf|masroufou|masroufha)\b",
             _n("مصروف", "مصروفه", "مصروفها", "مصروف الجيب")]
SEND = [r"\b(envoie\w*|envoyer|transfer\w*|transfere\w*|vire[rz]?|virement|donne[rz]? a|passe[rz]?\b.{0,30}\b(a|au)|send|give|wire)\b",
        r"\b(b3ath\w*|ab3ath\w*|nab3ath|7awel\w*|hawel\w*|3ti)\b",
        _n("ابعث", "نبعث", "ابعثلو", "ابعثلها", "حول", "نحول", "ارسل", "اعط", "اعطي")]
ASK_MONEY = [r"\b(demande[rz]?|reclame[rz]?)\b.{0,40}\b(maman|papa|mere|pere|parents?|argent)\b",
             r"\b(ask|request)\b.{0,40}\b(mom|mum|dad|mother|father|parents?|money)\b",
             r"\b(otlob|n7eb notlob|tlob)\b",
             _n("اطلب من امي", "اطلب من بابا", "اطلب من ماما", "نطلب من امي", "نطلب من بابا", "اطلب مالا", "اطلب فلوس",
                "نطلب فلوس")]
PAY_REQUEST = [r"\b(demande de paiement|code de paiement|qr de paiement|faire payer|me payer)\b",
               r"\b(payment request|request a payment|request payment|payment qr|get paid)\b",
               _n("طلب دفع", "رمز دفع", "كود دفع", "طلب خلاص")]
BILL_WORD = [r"\b(factures?|bills?|fatoura|fatura|fawater)\b", _n("فاتوره", "الفاتوره", "فواتير", "الفواتير")]
PAY = [r"\b(paie|paies|payer|paye|regle[rz]?|acquitte\w*|pay|settle|khalles|khalas|5alles|nkhalles)\b",
       _n("خلص", "نخلص", "ادفع", "سدد", "دفع")]
BILLERS = {"steg": ["steg", "ستاغ", "الضو", "الكهرباء", "electricite", "electricity"],
           "sonede": ["sonede", "صوناد", "الماء", "الما", "water", "l'eau"],
           "topnet": ["topnet", "توبنت", "internet", "الانترنات", "الانترنت"],
           "autoroutes": ["autoroute", "autoroutes", "الطريق السياره"],
           "tt": ["tunisie telecom", "telecom", "اتصالات تونس"], "ooredoo": ["ooredoo", "اوريدو"],
           "orange": ["orange", "اورنج"]}
SAVINGS = [r"\b(epargne\w*|objectifs?|economies|savings?|saved|goals?|tawfir|na9ed)\b",
           _n("ادخار", "ادخرت", "توفير", "مدخرات", "هدف", "الهدف", "اهدافي", "حصاله")]
TIPS = [r"\b(conseils?|astuces?|advice|tips?|nasi7a|nsi7a)\b",
        r"(comment|how).{0,25}\b(economiser|epargner|save|budget)\b",
        r"(comment|how).{0,35}\bde cote\b",
        r"\b(kifech|kifach)\b.{0,20}\b(nwaffer|nwafer|n7ot flous)\b",
        _n("نصيحه", "نصائح", "كيفاش نوفر", "كيفاش نجم نوفر", "كيف ادخر", "كيف اوفر", "انصحني")]
PENDING = [r"\b(en attente|attendent|a valider|a approuver|approbations?|pending|approvals?|waiting for)\b",
           _n("طلبات", "الطلبات", "في الانتظار", "قيد الانتظار", "تستنى")]
EXPLAIN = [r"\b(pourquoi|explique\w*|habitudes?|tendances?|analyse\w*|comparaison|compare\w*|why|explain|patterns?|"
           r"trends?|habits?|3lech|3la ?ch|fasserli)\b",
           _n("علاش", "لماذا", "فسر", "اشرح", "عادات", "قارن", "تحليل", "فسرلي")]
LIST = [r"\b(dernieres? (operations?|transactions?|depenses?)|historique|mouvements|recent transactions?|"
        r"last transactions?|latest transactions?|history|a5er|akher)\b",
        _n("اخر العمليات", "اخر المعاملات", "اخر عمليات", "المعاملات الاخيره", "سجل العمليات", "العمليات الاخيره",
           "اخر الحركات")]
SEARCH = [r"\b(cherche[rz]?|recherche[rz]?|trouve[rz]?|search|find|look for|lawej|lawwej)\b",
          _n("ابحث", "فتش", "لوج", "نلوج")]
SPEND = [r"\b(depens\w*|claque\w*|achats?|achete\w*|spend\w*|spent|bought|expenses?|sraf|srafet|sraft|srft|sarfet|"
         r"chrit|masarif)\b",
         _n("صرفت", "صرف", "صرفو", "صرفها", "مصاريف", "المصاريف", "نفقات", "انفقت", "انفق", "شريت")]
BALANCE = [r"\b(solde|balance|combien (j'?ai|il (me )?reste|d'argent)|il me reste combien|j'ai combien|mon argent|"
           r"mon compte|my account|how much (money )?(do i|have i|does|is left))",
           r"\b(9adech|kadech|9addech|gaddech|qadech)\b.{0,15}\b(3andi|andi|3andou|3andha|fil compte)\b",
           _n("رصيد", "رصيدي", "الرصيد", "قداش عندي", "قداه عندي", "كم لدي", "كم عندي", "قداش بقالي",
              "قداش عندو", "قداش عندها", "قداه مازال عندي", "قداش مازال عندي", "فلوسي", "حسابي", "قداش في الكونت")]
RULES = [r"\b(mes regles|regles?|rules|what can i spend|allowed to spend|j'ai le droit|reste aujourd'hui|left today)\b",
         r"\b(quand|when)\b.{0,30}\b(argent de poche|allowance)\b",
         _n("القواعد", "قواعدي", "قداش نجم نصرف", "كم يمكنني ان انفق", "وقتاش المصروف", "متى المصروف")]
HELP = [r"\b(aide[- ]?moi|aide|que (sais|peux)[- ]tu( faire)?|what can you do|help)\b",
        _n("شنوه تنجم", "شنيه تنجم", "ماذا تستطيع", "عاوني", "ساعدني")]
GREETING = [r"\b(bonjour|bonsoir|salut|coucou|hello|hi|hey|salam|slm|aslema|3aslema|asslema|ahla|labes|labess|winek|"
            r"wink|wnk|cv|ca va|cava|sava|comment (ca va|vas[- ]tu|allez[- ]vous)|how are you|good (morning|evening))\b",
            _n("السلام عليكم", "اهلا", "اهلين", "مرحبا", "صباح الخير", "مساء الخير", "عسلامه", "عالسلامه", "كيف حالك",
               "شنوه احوالك", "شنيه احوالك", "وينك", "لاباس", "سفا", "شنحوالك")]
THANKS = [r"\b(merci|thanks|thank you|thx|y3aychek|ya3tik essa7a)\b",
          _n("شكرا", "يعيشك", "بارك الله فيك", "يعطيك الصحه")]
QUESTION = [r"\?|؟", r"\b(combien|quel\w*|quand|how much|what|which|when|9adech|kadech|9addech|chnowa|chnia)\b",
            _n("قداش", "قداه", "كم", "شنوه", "شنو", "وقتاش", "متي", "ماذا")]

PERIODS = [
    ("yesterday", [r"\b(hier|yesterday|lbare7|elbere7|el bare7)\b", _n("البارح", "امس")]),
    ("today", [r"\b(aujourd'?hui|today|lyoum|elyoum)\b", _n("اليوم", "النهارده")]),
    ("last_week", [r"\b(semaine derniere|semaine passee|last week|jom3a li fatet|jem3a li fetet)\b",
                   _n("الجمعه اللي فاتت", "الاسبوع اللي فات", "الاسبوع الماضي", "الاسبوع الفارط", "الجمعه الفارطه")]),
    ("last_7_days", [r"\b(7|sept|seven|sab3a) (derniers )?(jours|days|nharet)\b", r"\blast (7|seven) days\b",
                     _n("اخر 7 ايام", "اخر سبعه ايام", "سبعه ايام الاخيره", "7 ايام")]),
    ("this_week", [r"\b(cette semaine|de la semaine|this week|the week|jom3a hedhi|ejjem3a)\b",
                   _n("هالجمعه", "الجمعه هذي", "هذا الاسبوع", "هالاسبوع", "الاسبوع")]),
    ("last_30_days", [r"\b(30|trente|thirty) (derniers )?(jours|days)\b", r"\blast (30|thirty) days\b",
                      _n("اخر 30 يوم", "30 يوما")]),
    ("last_month", [r"\b(mois dernier|mois passe|last month|chhar li fet)\b",
                    _n("الشهر اللي فات", "الشهر الماضي", "الشهر الفارط")]),
    ("this_month", [r"\b(ce mois|du mois|this month|the month|chhar hedha|hal chhar)\b",
                    _n("هالشهر", "الشهر هذا", "هذا الشهر", "الشهر")]),
]
CATEGORIES = [
    ("food", [r"\b(cafes?|restaurants?|repas|manger|nourriture|food|coffee|eating|makla|9ahwa|kahwa)\b",
              _n("ماكله", "الماكله", "قهوه", "القهوه", "مطعم", "المطاعم", "الاكل", "الطعام")]),
    ("education", [r"\b(librairies?|livres?|etudes|ecole|fournitures|papeterie|books?|school|education|9raya|ktob)\b",
                   _n("كتب", "الكتب", "القرايه", "المدرسه", "مكتبه", "المكتبه", "الدراسه")]),
    ("groceries", [r"\b(courses|epiceries?|supermarche|groceries|grocery|9adhia|kadhya)\b",
                   _n("القضيه", "عطريه", "العطار", "البقاله", "المشتريات")]),
    ("bills", [r"\b(factures?|bills?)\b", _n("فواتير", "الفواتير")]),
    ("transfer", [r"\b(transferts?|virements?|transfers?)\b", _n("التحويلات")]),
]
FREQUENCIES = [
    ("daily", [r"\b(chaque jour|tous les jours|par jour|quotidien\w*|daily|every day|kol nhar)\b", _n("كل يوم", "يوميا")]),
    ("weekly", [r"\b(chaque semaine|toutes les semaines|par semaine|hebdo\w*|weekly|every week|kol jom3a|kol jem3a)\b",
                _n("كل جمعه", "كل اسبوع", "اسبوعيا")]),
    ("monthly", [r"\b(chaque mois|tous les mois|par mois|mensuel\w*|monthly|every month|kol chhar)\b",
                 _n("كل شهر", "شهريا")]),
]
CHILD_WORDS = [r"\b(mon fils|ma fille|mon enfant|mon ado\w*|my (son|daughter|kid|child|teen)|weldi|benti|binti)\b",
               _n("ولدي", "ابني", "بنتي", "ابنتي", "طفلي")]
CHILDREN_WORDS = [r"\b(mes enfants|les enfants|la famille|my (kids|children)|the (kids|family)|sghari|wledi)\b",
                  _n("اولادي", "صغاري", "ابنائي", "الاطفال", "العائله", "ولادي")]
PARENT_WORDS = [r"\b(maman|papa|ma mere|mon pere|mom|mum|dad|my (mother|father|parent)|mama|baba|omi|bouya)\b",
                _n("امي", "ماما", "بابا", "ابي", "بويا")]


def find_period(text):
    return next((name for name, patterns in PERIODS if _any(text, *patterns)), None)


def find_category(text):
    return next((name for name, patterns in CATEGORIES if _any(text, *patterns)), None)


def find_frequency(text):
    return next((name for name, patterns in FREQUENCIES if _any(text, *patterns)), None)


def find_biller(text):
    for code, names in BILLERS.items():
        if any(normalise(n) in text for n in names):
            return code
    return None


def mentioned(text, members):
    """Which family members the text names. members: [(id, display_name, role)]."""
    value = normalise(text)
    tokens = re.findall(r"[^\W\d_]+", value)
    exact, loose = [], []
    for member in members:
        first = normalise(member[1]).split()[0]
        if re.search(rf"(?<![a-z]){re.escape(first)}(?![a-z])", value):
            exact.append(member)
            continue
        bones = skeleton(first)
        arabic_name = re.search("[؀-ۿ]", first) is not None
        if len(bones) >= 2:
            for token in tokens:
                other = re.search("[؀-ۿ]", token) is not None
                # Compare across scripts only; within one script the exact match above decides.
                if other != arabic_name and bones in (skeleton(token), skeleton(token[1:]) if token[:1] in "لوب" else ""):
                    loose.append(member)
                    break
    return exact or loose


def _subject(text, members, me):
    named = [m for m in mentioned(text, members) if m[0] != me[0]]
    if len(named) == 1:
        return named[0][1]
    if len(named) > 1:
        return " / ".join(m[1] for m in named)  # the service asks which one
    if me[2] == "parent" and _any(text, *CHILD_WORDS):
        return "@child"
    if me[2] == "teen" and _any(text, *PARENT_WORDS):
        return "@parent"
    return None


def _query(original):
    """What to look for: the text after the search verb, without filler words."""
    value = normalise(original)
    for pattern in SEARCH:
        if found := re.search(pattern, value):
            rest = value[found.end():]
            break
    else:
        return ""
    rest = re.sub(r"\b(moi|mes|les|des|une?|la|le|de|dans|operations?|transactions?|paiements?|for|my|the|all|"
                  r"payments?|chez|at|to|a|3la|fi)\b", " ", rest)
    rest = re.sub(_n("لي", "عن", "على", "في", "العمليات", "المعاملات"), " ", rest)
    return re.sub(r"\s+", " ", rest).strip(" ?!.؟،,")[:40]


def parse(message, members, me):
    """members and me: (id, display_name, role)."""
    text = normalise(message)
    subject, period, category = _subject(text, members, me), find_period(text), find_category(text)
    parent = me[2] == "parent"
    has = lambda patterns: _any(text, *patterns)  # noqa: E731

    if has(INJECTION):
        return Choice("cannot_help", {"reason": "out_of_scope"})
    if has(ADVICE):
        return Choice("cannot_help", {"reason": "advice"})
    if has(UNFREEZE):
        return Choice("cannot_help", {"reason": "unfreeze"})
    if parent and has(FREEZE):
        return Choice("freeze_child_wallet", {"child": subject})
    if has(LIMIT_WORDS):
        if parent and has(CHANGE) and re.search(r"\d|dinar|دينار|alf|noss", text):
            return Choice("update_spending_limits", {"child": subject, **_limit_phrases(message)})
        return Choice("get_spending_rules", {"subject": subject})
    if not parent and has(ASK_MONEY):
        return Choice("request_money", {})
    if has(PAY_REQUEST):
        return Choice("generate_payment_request", {})
    if has(PENDING):
        return Choice("get_pending_approvals", {})
    if has(TIPS):
        return Choice("get_financial_tips", {"subject": subject})
    if has(PAY) and (has(BILL_WORD) or find_biller(text)) and not has(QUESTION):
        return Choice("pay_bill", {"biller": find_biller(text)})
    if has(BILL_WORD) and not has(SPEND):
        return Choice("get_bills", {})
    if has(ALLOWANCE):
        if parent and has(SEND + CHANGE) and re.search(r"\d|dinar|دينار|alf|noss", text):
            return Choice("allocate_child_allowance", {"child": subject, "frequency": find_frequency(text)})
        return Choice("get_spending_rules", {"subject": subject})
    if has(RULES):
        return Choice("get_spending_rules", {"subject": subject})
    if has(SEND) and not has(SPEND):
        return Choice("prepare_transfer", {"recipient": subject, "phone": _phone(text)})
    if has(SEARCH):
        return Choice("search_transactions", {"subject": subject, "query": _query(message)})
    if has(SAVINGS):
        return Choice("get_savings_progress", {"subject": subject})
    if has(EXPLAIN):
        return Choice("explain_spending", {"subject": subject, "period": period})
    if has(LIST):
        return Choice("get_transactions", {"subject": subject, "period": period})
    if has(SPEND):
        return Choice("calculate_spending", {"subject": subject, "period": period, "category": category})
    if parent and has(CHILDREN_WORDS):
        return Choice("get_family_balances", {})
    if has(BALANCE):
        return Choice("get_wallet_balance", {"subject": subject})
    if has(THANKS):
        return Choice("help", {"kind": "thanks"})
    if has(HELP):
        return Choice("help", {"kind": "help"})
    if has(GREETING):
        return Choice("help", {"kind": "greeting"})
    return Choice("cannot_help", {"reason": "unclear"})


def _phone(text):
    found = re.search(r"(?<!\d)(?:\+?216[ .-]?)?([2-9]\d[ .-]?\d{3}[ .-]?\d{3})(?!\d)", text)
    return re.sub(r"\D", "", found[1]) if found else None


PER_PAYMENT = _n("par paiement", "par achat", "a chaque paiement", "per payment", "per purchase", "في المره",
                 "في كل خلاص", "لكل عمليه", "لكل دفعه", "fil marra", "kol marra")
PER_DAY = _n("par jour", "journali", "per day", "a day", "daily", "في اليوم", "يوميا", "في النهار", "fil nhar",
             "fil youm")


def _limit_phrases(message):
    """Split « 15 par paiement et 40 par jour » into the two phrases, each parsed on its own later."""
    text = normalise(message)
    per, day = re.search(PER_PAYMENT, text), re.search(PER_DAY, text)
    if per and day:
        first, second = sorted((per, day), key=lambda m: m.start())
        head, tail = text[:first.start()], text[first.end():second.start()]
        values = {first: head, second: tail}
        return {"per_payment_phrase": values[per].strip(), "daily_phrase": values[day].strip()}
    if per:
        return {"per_payment_phrase": text, "daily_phrase": None}
    if day:
        return {"per_payment_phrase": None, "daily_phrase": text}
    return {"per_payment_phrase": None, "daily_phrase": None}
