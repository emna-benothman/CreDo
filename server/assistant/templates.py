"""Every sentence the assistant shows or speaks, in four languages.

Figures are inserted by code from computed results. The Standard Arabic and Tunisian
Derja texts were not reviewed by a native speaker: review them before any demo.
"""
from datetime import date, datetime

LANGUAGES = ("fr", "en", "ar", "aeb")


class Money(int):
    """Millimes."""


class Day(str):
    """An ISO date."""


def money(millimes, language, spoken=False):
    value = abs(int(millimes))
    dinars, rest = divmod(value, 1000)
    sign = "-" if millimes < 0 else ""
    if not spoken:
        if language == "fr":
            return f"{sign}{dinars},{rest:03d} DT"
        return f"{sign}{dinars}.{rest:03d} " + ("TND" if language == "en" else "دينار")
    if language == "fr":
        words = [f"{dinars} dinar{'s' if dinars > 1 else ''}"] if dinars or not rest else []
        words += [f"{rest} millimes"] if rest else []
        return ("moins " if sign else "") + " et ".join(words)
    if language == "en":
        words = [f"{dinars} dinar{'s' if dinars != 1 else ''}"] if dinars or not rest else []
        words += [f"{rest} millimes"] if rest else []
        return ("minus " if sign else "") + " and ".join(words)
    words = [f"{dinars} دينار"] if dinars or not rest else []
    words += [f"{rest} مليم"] if rest else []
    return ("ناقص " if sign else "") + " و ".join(words)


MONTHS = {
    "fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split(),
    "en": "January February March April May June July August September October November December".split(),
    "ar": "جانفي فيفري مارس أفريل ماي جوان جويلية أوت سبتمبر أكتوبر نوفمبر ديسمبر".split(),
}
MONTHS["aeb"] = MONTHS["ar"]


def day(value, language):
    d = value if isinstance(value, date) else datetime.fromisoformat(str(value)).date()
    return f"{d.day} {MONTHS[language][d.month - 1]}"


def _pick(fr, en, ar, aeb):
    return {"fr": fr, "en": en, "ar": ar, "aeb": aeb}


PERIODS = {
    "today": _pick("aujourd'hui", "today", "اليوم", "اليوم"),
    "yesterday": _pick("hier", "yesterday", "أمس", "البارح"),
    "this_week": _pick("cette semaine", "this week", "هذا الأسبوع", "هالجمعة"),
    "last_week": _pick("la semaine dernière", "last week", "الأسبوع الماضي", "الجمعة اللي فاتت"),
    "last_7_days": _pick("sur les 7 derniers jours", "over the last 7 days", "خلال آخر 7 أيام", "في آخر 7 أيام"),
    "last_30_days": _pick("sur les 30 derniers jours", "over the last 30 days", "خلال آخر 30 يوما", "في آخر 30 يوم"),
    "this_month": _pick("ce mois-ci", "this month", "هذا الشهر", "هالشهر"),
    "last_month": _pick("le mois dernier", "last month", "الشهر الماضي", "الشهر اللي فات"),
}
CATEGORIES = {
    "food": _pick("cafés et repas", "food", "المطاعم والمقاهي", "الماكلة والقهوة"),
    "education": _pick("études", "education", "الدراسة", "القراية"),
    "groceries": _pick("courses", "groceries", "المشتريات", "القضية"),
    "bills": _pick("factures", "bills", "الفواتير", "الفواتير"),
    "transfer": _pick("transferts", "transfers", "التحويلات", "التحويلات"),
    "family": _pick("famille", "family", "العائلة", "العايلة"),
    "topup": _pick("recharges", "top-ups", "الشحن", "الشحن"),
    "savings": _pick("épargne", "savings", "الادخار", "التوفير"),
    "other": _pick("autre", "other", "أخرى", "حاجات أخرى"),
}
FREQUENCIES = {
    "daily": _pick("chaque jour", "every day", "كل يوم", "كل يوم"),
    "weekly": _pick("chaque semaine", "every week", "كل أسبوع", "كل جمعة"),
    "monthly": _pick("chaque mois", "every month", "كل شهر", "كل شهر"),
}

TEXT = {
    "balance_own": _pick("Votre solde fictif est de {amount}.", "Your demo balance is {amount}.",
                         "رصيدك التجريبي هو {amount}.", "الرصيد متاعك {amount}."),
    "balance_other": _pick("Le solde fictif de {name} est de {amount}.", "{name}'s demo balance is {amount}.",
                           "رصيد {name} التجريبي هو {amount}.", "الرصيد متاع {name} {amount}."),
    "saved_aside": _pick("{amount} sont de côté dans l'épargne.", "{amount} is set aside in savings.",
                         "و{amount} موضوعة في الادخار.", "و {amount} في التوفير."),
    "no_history": _pick("Je n'ai encore aucune opération enregistrée pour {who}.",
                        "I have no recorded operation for {who} yet.", "لا توجد أي عملية مسجلة لـ{who} بعد.",
                        "ما عندي حتى عملية مسجلة لـ{who}."),
    "since": _pick("Attention : mes données commencent le {since}, la période est incomplète.",
                   "Note: my records start on {since}, so the period is incomplete.",
                   "تنبيه: البيانات تبدأ من {since}، لذلك الفترة غير كاملة.",
                   "رد بالك: المعطيات تبدا من {since}، المدة موش كاملة."),
    "spent": _pick("{who} : {total} dépensés {period}{category}, en {count} opération(s).",
                   "{who}: {total} spent {period}{category}, in {count} operation(s).",
                   "{who}: صرف {total} {period}{category} في {count} عملية.",
                   "{who}: صرف {total} {period}{category} في {count} عملية."),
    "spent_none": _pick("{who} : aucune dépense enregistrée {period}{category}.",
                        "{who}: no recorded spending {period}{category}.",
                        "{who}: لا توجد مصاريف مسجلة {period}{category}.",
                        "{who}: ما فما حتى مصروف مسجل {period}{category}."),
    "in_category": _pick(" en {name}", " on {name}", " في {name}", " في {name}"),
    "top_category": _pick("Principale catégorie : {name}, {amount}.", "Largest category: {name}, {amount}.",
                          "أكبر فئة: {name}، {amount}.", "أكثر حاجة: {name}، {amount}."),
    "list_intro": _pick("Voici {count} opération(s) de {who}.", "Here are {count} operation(s) for {who}.",
                        "هذه {count} عملية لـ{who}.", "هاذم {count} عمليات متاع {who}."),
    "list_intro_own": _pick("Voici vos {count} opération(s).", "Here are your {count} operation(s).",
                            "هذه {count} من عملياتك.", "هاذم {count} من العمليات متاعك."),
    "list_none": _pick("Aucune opération trouvée pour {who}.", "No operation found for {who}.",
                       "لم أجد أي عملية لـ{who}.", "ما لقيت حتى عملية لـ{who}."),
    "search_intro": _pick("{count} opération(s) contenant « {query} ».", "{count} operation(s) matching “{query}”.",
                          "{count} عملية تحتوي على «{query}».", "{count} عمليات فيهم «{query}»."),
    "search_need": _pick("Que dois-je chercher ? Donnez un nom de commerce ou de personne.",
                         "What should I search for? Give a shop or a person's name.",
                         "عمّ أبحث؟ اذكر اسم محل أو شخص.", "على شنوة نلوّج؟ قلي اسم حانوت ولا شخص."),
    "line_out": _pick("{date} · {title} : -{amount}", "{date} · {title}: -{amount}",
                      "{date} · {title}: -{amount}", "{date} · {title}: -{amount}"),
    "line_in": _pick("{date} · {title} : +{amount}", "{date} · {title}: +{amount}",
                     "{date} · {title}: +{amount}", "{date} · {title}: +{amount}"),
    "compare_more": _pick("C'est {diff} de plus que la période précédente ({before}).",
                          "That is {diff} more than the previous period ({before}).",
                          "هذا أكثر بـ{diff} من الفترة السابقة ({before}).",
                          "هاذا أكثر بـ{diff} من المدة اللي قبلها ({before})."),
    "compare_less": _pick("C'est {diff} de moins que la période précédente ({before}).",
                          "That is {diff} less than the previous period ({before}).",
                          "هذا أقل بـ{diff} من الفترة السابقة ({before}).",
                          "هاذا أقل بـ{diff} من المدة اللي قبلها ({before})."),
    "compare_same": _pick("Même montant que la période précédente.", "Same amount as the previous period.",
                          "نفس مبلغ الفترة السابقة.", "نفس المبلغ كيف المدة اللي قبلها."),
    "compare_unknown": _pick("Je n'ai pas assez d'historique pour comparer avec la période précédente.",
                             "I do not have enough history to compare with the previous period.",
                             "لا يوجد سجل كاف للمقارنة بالفترة السابقة.",
                             "ما عنديش تاريخ كافي باش نقارن."),
    "biggest": _pick("La plus grosse dépense : {title}, {amount}.", "The largest expense: {title}, {amount}.",
                     "أكبر مصروف: {title}، {amount}.", "أكبر مصروف: {title}، {amount}."),
    "why_unknown": _pick("Les données montrent les montants et les destinataires, pas les raisons des achats.",
                         "The records show amounts and recipients, not why things were bought.",
                         "البيانات تبين المبالغ والمستفيدين فقط، لا أسباب الشراء.",
                         "المعطيات توري المبالغ ولمن مشاو، ما توريش علاش."),
    "bills_intro": _pick("{count} facture(s) enregistrée(s) à payer, {total} au total.",
                         "{count} bill(s) recorded as due, {total} in total.",
                         "{count} فاتورة مسجلة للدفع، بمجموع {total}.", "عندك {count} فواتير باش تخلصهم، {total} الكل."),
    "bills_line": _pick("{biller} : {amount}, échéance le {date}{late}", "{biller}: {amount}, due {date}{late}",
                        "{biller}: {amount}، الأجل {date}{late}", "{biller}: {amount}، الأجل {date}{late}"),
    "late": _pick(" (en retard)", " (overdue)", " (متأخرة)", " (فاتها الوقت)"),
    "bills_none": _pick("Aucune facture à venir n'est enregistrée. CreDo ne les récupère pas chez les fournisseurs : "
                        "ajoutez-les dans « Factures ».",
                        "No upcoming bill is recorded. CreDo cannot fetch them from billers: add them under “Bills”.",
                        "لا توجد فاتورة قادمة مسجلة. أضفها في قسم الفواتير.",
                        "ما فما حتى فاتورة مسجلة. زيدها في «Factures»."),
    "goal_line": _pick("{name} : {saved} sur {target} ({percent} %).", "{name}: {saved} of {target} ({percent}%).",
                       "{name}: {saved} من {target} ({percent}%).", "{name}: {saved} من {target} ({percent}%)."),
    "goal_weekly": _pick("Il faudrait mettre {amount} par semaine pour atteindre la date visée.",
                         "Saving {amount} a week would reach the target date.",
                         "ادخار {amount} أسبوعيا يحقق الهدف في موعده.", "حط {amount} كل جمعة باش توصل في الوقت."),
    "goals_none": _pick("Aucun objectif d'épargne pour {who}.", "No savings goal for {who}.",
                        "لا يوجد هدف ادخار لـ{who}.", "ما فما حتى هدف توفير لـ{who}."),
    "family_line": _pick("{name} : {amount}{frozen}", "{name}: {amount}{frozen}", "{name}: {amount}{frozen}",
                         "{name}: {amount}{frozen}"),
    "frozen_mark": _pick(" (dépenses gelées)", " (spending frozen)", " (المصاريف مجمدة)", " (المصروف مجمّد)"),
    "no_children": _pick("Aucun adolescent n'est encore ajouté à la famille.", "No teenager has been added yet.",
                         "لم تتم إضافة أي طفل بعد.", "مازال ما زدت حتى صغير."),
    "rules": _pick("{who} : jusqu'à {per} par paiement et {daily} par jour sans demander. Il reste {left} aujourd'hui.",
                   "{who}: up to {per} per payment and {daily} a day without asking. {left} left today.",
                   "{who}: حتى {per} لكل عملية و{daily} يوميا دون إذن. المتبقي اليوم {left}.",
                   "{who}: حتى {per} في المرة و {daily} في النهار من غير ما تطلب. بقالك {left} اليوم."),
    "rules_above": _pick("Au-delà, le paiement attend l'accord du parent.", "Above that, the parent must approve.",
                         "ما زاد على ذلك ينتظر موافقة الوالد.", "كان تفوت، لازم موافقة الوالدين."),
    "rules_frozen": _pick("Les dépenses sont gelées pour le moment.", "Spending is frozen at the moment.",
                          "المصاريف مجمدة حاليا.", "المصروف مجمّد توا."),
    "rules_blocked": _pick("Catégories bloquées : {names}.", "Blocked categories: {names}.",
                           "الفئات المحظورة: {names}.", "الحاجات الممنوعة: {names}."),
    "rules_allowance": _pick("Argent de poche : {amount} {frequency}, prochain versement le {date}.",
                             "Pocket money: {amount} {frequency}, next on {date}.",
                             "المصروف: {amount} {frequency}، الدفعة القادمة {date}.",
                             "المصروف: {amount} {frequency}، المرة الجاية {date}."),
    "rules_no_allowance": _pick("Aucun versement automatique n'est programmé.", "No automatic pocket money is set.",
                                "لا يوجد مصروف آلي مبرمج.", "ما فما حتى مصروف أوتوماتيكي."),
    "rules_parent_self": _pick("Les limites concernent les adolescents. Dites pour qui, par exemple « limites d'Adam ».",
                               "Limits apply to teenagers. Say for whom, for example “Adam's limits”.",
                               "الحدود تخص الأطفال. اذكر الاسم.", "الحدود للصغار. قلي لشكون."),
    "pending_line": _pick("{teen} : {amount}, {label}", "{teen}: {amount}, {label}", "{teen}: {amount}، {label}",
                          "{teen}: {amount}، {label}"),
    "pending_intro": _pick("{count} demande(s) en attente. La décision se prend sur l'écran Famille.",
                           "{count} request(s) pending. Decide on the Family screen.",
                           "{count} طلب في الانتظار. القرار من شاشة العائلة.",
                           "{count} طلبات تستنى. قرّر من صفحة العايلة."),
    "pending_none": _pick("Aucune demande en attente.", "No pending request.", "لا يوجد أي طلب في الانتظار.",
                          "ما فما حتى طلب يستنى."),
    # --- questions back ---
    "ask_amount": _pick("Quel montant exactement ? Par exemple « 10 dinars ».",
                        "What amount exactly? For example “10 dinars”.", "ما هو المبلغ بالضبط؟ مثلا «10 دنانير».",
                        "قداش بالضبط؟ مثلا «10 دنانير»."),
    "ask_unit": _pick("Le montant est ambigu : {options} ? Redites-le avec « dinars » ou « millimes ».",
                      "The amount is ambiguous: {options}? Say it again with “dinars” or “millimes”.",
                      "المبلغ غير واضح: {options}؟ أعده مع «دينار» أو «مليم».",
                      "المبلغ موش واضح: {options}؟ عاودو و قول «دينار» ولا «مليم»."),
    "or": _pick(" ou ", " or ", " أو ", " ولا "),
    "ask_one_amount": _pick("J'entends plusieurs montants ({options}). Redites la demande avec un seul.",
                            "I hear several amounts ({options}). Repeat the request with only one.",
                            "سمعت عدة مبالغ ({options}). أعد الطلب بمبلغ واحد.",
                            "سمعت برشة مبالغ ({options}). عاود بمبلغ واحد."),
    "ask_recipient": _pick("À qui ? Choisissez : {names}. Ou donnez un numéro CreDo.",
                           "To whom? Choose: {names}. Or give a CreDo phone number.",
                           "لمن؟ اختر: {names}. أو أعط رقم CreDo.", "لشكون؟ اختار: {names}. ولا أعطيني نومرو CreDo."),
    "ask_child": _pick("Pour quel adolescent ? {names}.", "For which teenager? {names}.", "لأي طفل؟ {names}.",
                       "لأما صغير؟ {names}."),
    "ask_limit": _pick("Quelle limite ? Précisez « par paiement » ou « par jour », avec le montant en dinars.",
                       "Which limit? Say “per payment” or “per day”, with the amount in dinars.",
                       "أي حد؟ حدد «لكل عملية» أو «يوميا» مع المبلغ.",
                       "أما حد؟ قول «في المرة» ولا «في النهار» مع المبلغ."),
    "ask_bill": _pick("Quelle facture ? {names}.", "Which bill? {names}.", "أي فاتورة؟ {names}.", "أما فاتورة؟ {names}."),
    "no_such_bill": _pick("Je ne trouve pas cette facture parmi celles à payer. Ajoutez-la dans « Factures ».",
                          "I cannot find that bill among those due. Add it under “Bills”.",
                          "لم أجد هذه الفاتورة ضمن المطلوب دفعها.", "ما لقيتش الفاتورة هاذي. زيدها في «Factures»."),
    "insufficient": _pick("Le solde est insuffisant : {balance} disponibles pour {amount}.",
                          "Not enough money: {balance} available for {amount}.",
                          "الرصيد غير كاف: المتاح {balance} والمطلوب {amount}.",
                          "الرصيد ما يكفيش: عندك {balance} و المطلوب {amount}."),
    # --- proposals ---
    "confirm_transfer": _pick("Vous voulez envoyer {amount} à {name}. Vérifiez, puis confirmez sur l'écran.",
                              "You want to send {amount} to {name}. Check, then confirm on screen.",
                              "تريد إرسال {amount} إلى {name}. تحقق ثم أكد على الشاشة.",
                              "تحب تبعث {amount} لـ{name}. ثبّت و بعد أكّد على الشاشة."),
    "confirm_allowance": _pick("Vous voulez programmer {amount} {frequency} pour {name}, à partir d'aujourd'hui. "
                               "Vérifiez, puis confirmez.",
                               "You want to give {name} {amount} {frequency}, starting today. Check, then confirm.",
                               "تريد برمجة {amount} {frequency} لـ{name} ابتداء من اليوم. تحقق ثم أكد.",
                               "تحب تبرمج {amount} {frequency} لـ{name} من اليوم. ثبّت و أكّد."),
    "confirm_bill": _pick("Vous voulez payer la facture {biller} de {amount} (simulation). Vérifiez, puis confirmez.",
                          "You want to pay the {biller} bill of {amount} (simulated). Check, then confirm.",
                          "تريد دفع فاتورة {biller} بمبلغ {amount} (محاكاة). تحقق ثم أكد.",
                          "تحب تخلص فاتورة {biller} بـ{amount} (محاكاة). ثبّت و أكّد."),
    "confirm_request_qr": _pick("Je prépare une demande de paiement de {amount}. Confirmez pour créer le code.",
                                "I will prepare a payment request for {amount}. Confirm to create the code.",
                                "سأحضر طلب دفع بمبلغ {amount}. أكد لإنشاء الرمز.",
                                "باش نحضّر طلب خلاص بـ{amount}. أكّد باش نعمل الكود."),
    "confirm_money_request": _pick("Je vais demander {amount} à votre parent. Confirmez pour envoyer la demande.",
                                   "I will ask your parent for {amount}. Confirm to send the request.",
                                   "سأطلب {amount} من والدك. أكد لإرسال الطلب.",
                                   "باش نطلب {amount} من الوالدين. أكّد باش نبعث الطلب."),
    "confirm_limits": _pick("Nouvelles limites pour {name} : {per} par paiement, {daily} par jour. Confirmez.",
                            "New limits for {name}: {per} per payment, {daily} a day. Confirm.",
                            "حدود جديدة لـ{name}: {per} لكل عملية و{daily} يوميا. أكد.",
                            "الحدود الجديدة لـ{name}: {per} في المرة و {daily} في النهار. أكّد."),
    "confirm_freeze": _pick("Geler toutes les dépenses de {name} ? Confirmez.", "Freeze all of {name}'s spending? "
                            "Confirm.", "تجميد كل مصاريف {name}؟ أكد.", "نجمّدو المصروف الكل متاع {name}؟ أكّد."),
    "over_rules": _pick("Ce paiement dépasse les règles : il sera envoyé à votre parent pour accord.",
                        "This is above your rules: it will be sent to your parent for approval.",
                        "هذا يتجاوز القواعد وسيرسل إلى والدك للموافقة.", "هاذا يفوت القواعد، باش يمشي للوالدين."),
    "rule_denied": _pick("Cette dépense est refusée par les règles : {reason}.", "The rules refuse this: {reason}.",
                         "القواعد ترفض هذه العملية: {reason}.", "القواعد ترفض هاذي: {reason}."),
    "reason_spending_frozen": _pick("les dépenses sont gelées", "spending is frozen", "المصاريف مجمدة",
                                    "المصروف مجمّد"),
    "reason_category_blocked": _pick("la catégorie est bloquée", "the category is blocked", "الفئة محظورة",
                                     "الحاجة هاذي ممنوعة"),
    # --- refusals and help ---
    "advice": _pick("Je ne donne pas de conseil en investissement ni en crédit. Je peux expliquer vos opérations.",
                    "I do not give investment or credit advice. I can explain your own operations.",
                    "لا أقدم نصائح استثمارية أو قروض. أستطيع شرح عملياتك.",
                    "ما نعطيش نصائح في الاستثمار ولا الكريدي. نجم نفسرلك العمليات متاعك."),
    "out_of_scope": _pick("Je ne peux pas faire cela. Je réponds sur le portefeuille et je prépare des actions.",
                          "I cannot do that. I answer about the wallet and prepare actions.",
                          "لا أستطيع ذلك. أجيب عن المحفظة وأحضر العمليات.",
                          "ما نجمش نعمل هاذا. نجاوب على المحفظة و نحضّر العمليات."),
    "unclear": _pick("Je n'ai pas compris. Touchez un exemple ci-dessous, ou reformulez.",
                     "I did not understand. Tap an example below, or say it another way.",
                     "لم أفهم. اختر مثالا من الأسفل أو أعد الصياغة.",
                     "ما فهمتش. اختار مثال من لوطة ولا قولها بطريقة أخرى."),
    "hello": _pick("Bonjour {name} ! Je peux vous renseigner sur votre argent et préparer des opérations.",
                   "Hello {name}! I can tell you about your money and prepare operations.",
                   "مرحبا {name}! أستطيع إعلامك عن أموالك وتحضير العمليات.",
                   "عسلامة {name}! لاباس الحمد لله. نجم نعاونك في فلوسك و نحضّرلك العمليات."),
    "welcome_back": _pick("Avec plaisir.", "You are welcome.", "على الرحب والسعة.", "بالفرحة."),
    "cancelled": _pick("D'accord, j'annule.", "All right, cancelled.", "حسنا، ألغيت.", "باهي، بطّلنا."),
    "new_parent": _pick("Votre compte est neuf : touchez « Recharger » sur l'accueil pour ajouter de l'argent fictif.",
                        "This account is new: tap “Recharger” on the home screen to add demo money.",
                        "حسابك جديد: اضغط «Recharger» في الرئيسية لإضافة مال تجريبي.",
                        "الكونت متاعك جديد: انزل على «Recharger» باش تزيد فلوس تجريبية."),
    "new_teen": _pick("Rien encore sur ce compte : demandez de l'argent à votre parent.",
                      "Nothing on this account yet: ask your parent for money.",
                      "لا يوجد شيء بعد: اطلب من والدك.", "مازال ما فما شي: اطلب من الوالدين."),
    "unfreeze": _pick("Pour réactiver des dépenses, passez par l'écran de l'adolescent : une confirmation signée "
                      "est demandée.",
                      "To unfreeze spending, use the teenager's screen: it asks for a signed confirmation.",
                      "لفك التجميد استعمل صفحة الطفل، وهي تتطلب تأكيدا موقعا.",
                      "باش تفك التجميد امشي لصفحة الصغير، يلزم تأكيد."),
    "forbidden": _pick("Je ne peux pas partager ces informations avec vous.", "I cannot share that with you.",
                       "لا يمكنني مشاركة هذه المعلومات معك.", "ما نجمش نعطيك المعلومات هاذي."),
    "parent_only": _pick("Seul un parent peut faire cela.", "Only a parent can do that.", "الوالد فقط يمكنه ذلك.",
                         "الوالدين فقط ينجمو يعملو هاذا."),
    "help": _pick("Je peux donner un solde, calculer des dépenses, chercher une opération, montrer les factures et "
                  "l'épargne, et préparer un envoi ou une demande. Rien ne bouge sans votre confirmation.",
                  "I can give a balance, add up spending, find an operation, show bills and savings, and prepare a "
                  "transfer or a request. Nothing moves without your confirmation.",
                  "أستطيع عرض الرصيد وحساب المصاريف والبحث في العمليات وتحضير التحويلات. لا يتم شيء دون تأكيدك.",
                  "نجم نعطيك الرصيد، نحسب المصاريف، نلوّج على عملية، و نحضّرلك تحويل. ما يتعمل شي من غير موافقتك."),
    "not_heard": _pick("La transcription est trop incertaine. Corrigez le texte ou écrivez votre demande.",
                       "The transcription is too uncertain. Correct the text or type your request.",
                       "النسخ غير موثوق. صحح النص أو اكتب طلبك.", "ما سمعتكش مليح. صحّح النص ولا اكتب."),
    "greeting": _pick("Bonjour {name}, je suis votre assistant CreDo.", "Hello {name}, I am your CreDo assistant.",
                      "مرحبا {name}، أنا مساعدك CreDo.", "عسلامة {name}، أنا المساعد متاعك في CreDo."),
    # --- after a confirmation ---
    "done_transfer": _pick("C'est fait : {amount} envoyés à {name} (simulation). Nouveau solde {balance}.",
                           "Done: {amount} sent to {name} (simulated). New balance {balance}.",
                           "تم إرسال {amount} إلى {name} (محاكاة). الرصيد الجديد {balance}.",
                           "تمّ: {amount} مشاو لـ{name} (محاكاة). الرصيد الجديد {balance}."),
    "done_bill": _pick("Facture {biller} de {amount} en cours de traitement (simulation).",
                       "The {biller} bill of {amount} is processing (simulated).",
                       "فاتورة {biller} بمبلغ {amount} قيد المعالجة (محاكاة).",
                       "فاتورة {biller} بـ{amount} قاعدة تتخلص (محاكاة)."),
    "needs_approval": _pick("Rien n'est débité : la demande attend l'accord de votre parent.",
                            "Nothing was charged: the request is waiting for your parent.",
                            "لم يخصم شيء: الطلب ينتظر موافقة والدك.", "ما تنقص شي: الطلب يستنى الوالدين."),
    "done_request_qr": _pick("Le code de demande de {amount} est prêt.", "The request code for {amount} is ready.",
                             "رمز الطلب بمبلغ {amount} جاهز.", "كود الطلب بـ{amount} حاضر."),
    "done_money_request": _pick("Demande de {amount} envoyée à votre parent.", "Request for {amount} sent.",
                                "تم إرسال طلب {amount} إلى والدك.", "الطلب متاع {amount} مشى للوالدين."),
    "done_allowance": _pick("Argent de poche programmé : {amount} {frequency} pour {name}.",
                            "Pocket money set: {amount} {frequency} for {name}.",
                            "تمت برمجة {amount} {frequency} لـ{name}.", "المصروف تبرمج: {amount} {frequency} لـ{name}."),
    "done_limits": _pick("Les limites de {name} sont mises à jour.", "{name}'s limits are updated.",
                         "تم تحديث حدود {name}.", "الحدود متاع {name} تبدلت."),
    "done_freeze": _pick("Les dépenses de {name} sont gelées.", "{name}'s spending is frozen.",
                         "تم تجميد مصاريف {name}.", "المصروف متاع {name} تجمّد."),
    "you": _pick("Vous", "You", "أنت", "إنتي"),
    "you_inside": _pick("vous", "you", "حسابك", "الحساب متاعك"),  # the same, inside a sentence
}

# Examples offered as buttons. {teen} is replaced by a child's first name.
EXAMPLES = {
    "parent": _pick(["Quel est mon solde ?", "Combien j'ai dépensé ce mois ?", "Envoie 10 dinars à {teen}",
                     "Quelles factures à payer ?"],
                    ["What is my balance?", "How much did I spend this month?", "Send 10 dinars to {teen}",
                     "What bills are coming up?"],
                    ["كم رصيدي؟", "كم صرفت هذا الشهر؟", "أرسل 10 دنانير إلى {teen}", "ما هي الفواتير؟"],
                    ["قداش عندي؟", "قداش صرفت هالشهر؟", "ابعث 10 دنانير لـ {teen}", "شنوة الفواتير؟"]),
    "teen": _pick(["Quel est mon solde ?", "Mes règles", "Demande 5 dinars à maman", "Donne-moi un conseil"],
                  ["What is my balance?", "What can I spend today?", "Ask mom for 5 dinars", "Give me a tip"],
                  ["كم رصيدي؟", "ما هي قواعدي؟", "اطلب من امي 5 دنانير", "انصحني"],
                  ["قداش عندي؟", "قداش نجم نصرف؟", "اطلب من ماما 5 دنانير", "كيفاش نوفر؟"]),
}

TIPS = {
    "no_history": (_pick("Pas encore d'historique", "No history yet", "لا يوجد سجل بعد", "مازال ما فما تاريخ"),
                   _pick("Les conseils apparaîtront après vos premières opérations.",
                         "Tips will appear after your first operations.", "ستظهر النصائح بعد أولى العمليات.",
                         "النصائح تظهر بعد أول العمليات.")),
    "budget_over": (_pick("Budget dépassé", "Budget exceeded", "تجاوز الميزانية", "فتّ الميزانية"),
                    _pick("{category} : {spent} ce mois pour un budget de {limit}.",
                          "{category}: {spent} this month against a budget of {limit}.",
                          "{category}: {spent} هذا الشهر مقابل ميزانية {limit}.",
                          "{category}: {spent} هالشهر و الميزانية {limit}.")),
    "budget_near": (_pick("Budget bientôt atteint", "Budget nearly used", "الميزانية على وشك النفاد",
                          "الميزانية قربت تكمل"),
                    _pick("{category} : il reste {remaining} ce mois.", "{category}: {remaining} left this month.",
                          "{category}: المتبقي {remaining} هذا الشهر.", "{category}: بقالك {remaining} هالشهر.")),
    "goal_pace": (_pick("Votre objectif", "Your goal", "هدفك", "الهدف متاعك"),
                  _pick("Pour « {name} », mettre {weekly} par semaine suffit à tenir la date.",
                        "For “{name}”, saving {weekly} a week meets the date.",
                        "لهدف «{name}»، ادخار {weekly} أسبوعيا يكفي.", "لـ«{name}»، حط {weekly} كل جمعة و توصل.")),
    "allowance_pace": (_pick("Faire durer l'argent de poche", "Making pocket money last", "تدبير المصروف",
                             "خلي المصروف يكفيك"),
                       _pick("Prochain versement dans {days} jour(s) : {per_day} par jour permet de tenir.",
                             "Next payment in {days} day(s): {per_day} a day makes it last.",
                             "الدفعة القادمة بعد {days} يوم: {per_day} يوميا يكفي.",
                             "المصروف الجاي بعد {days} أيام: {per_day} في النهار و يكفيك.")),
    "limits": (_pick("Pourquoi des limites", "Why limits exist", "لماذا الحدود", "علاش الحدود"),
               _pick("Jusqu'à {per_payment} par paiement et {daily} par jour, vous décidez seul. Au-delà, on en parle "
                     "avec le parent avant de dépenser.",
                     "Up to {per_payment} per payment and {daily} a day you decide alone. Above that you talk to your "
                     "parent before spending.",
                     "حتى {per_payment} لكل عملية و{daily} يوميا تقرر وحدك، وما زاد يناقش مع الوالد.",
                     "حتى {per_payment} في المرة و {daily} في النهار تقرر وحدك، و الباقي تحكيو فيه.")),
    "spending_up": (_pick("Dépenses en hausse", "Spending is up", "المصاريف ارتفعت", "المصاريف طلعت"),
                    _pick("{now} depuis le début du mois, contre {before} à la même date le mois dernier.",
                          "{now} so far this month, against {before} by the same day last month.",
                          "{now} منذ بداية الشهر مقابل {before} في نفس التاريخ الشهر الماضي.",
                          "{now} من أول الشهر، و الشهر اللي فات كانو {before}.")),
    "recurring": (_pick("Dépenses qui reviennent", "Recurring expenses", "مصاريف متكررة", "مصاريف تتعاود"),
                  _pick("{names} reviennent d'un mois à l'autre, environ {total} au total. Sont-elles toutes utiles ?",
                        "{names} come back month after month, about {total} in all. Are they all still useful?",
                        "{names} تتكرر شهريا بحوالي {total}. هل كلها ضرورية؟",
                        "{names} يتعاودو كل شهر، تقريبا {total}. لازمين الكل؟")),
    "needs_wants": (_pick("Besoins et envies", "Needs and wants", "الحاجيات والرغبات", "اللازم و الزايد"),
                    _pick("Sur 30 jours : {needs} en factures, courses et études ; {wants} en cafés et repas ; "
                          "{other} non classés. Ce tri est indicatif.",
                          "Over 30 days: {needs} on bills, groceries and study; {wants} on food out; {other} not "
                          "classified. This split is only a guide.",
                          "خلال 30 يوما: {needs} للحاجيات، {wants} للمقاهي والمطاعم، {other} غير مصنفة.",
                          "في 30 يوم: {needs} للازم، {wants} للقهاوي و الماكلة، {other} موش مصنفين.")),
    "start_goal": (_pick("Mettre de côté", "Put some aside", "ابدأ الادخار", "ابدا وفّر"),
                   _pick("Avec {balance} disponibles, un premier objectif d'épargne aide à ne pas tout dépenser.",
                         "With {balance} available, a first savings goal helps keep some aside.",
                         "برصيد {balance}، هدف ادخار أول يساعدك.", "عندك {balance}، اعمل أول هدف توفير.")),
}


def text(key, language, spoken=False, **values):
    shown = {}
    for name, value in values.items():
        if isinstance(value, Money):
            value = money(value, language, spoken)
        elif isinstance(value, Day):
            value = day(value, language)
        shown[name] = value
    return TEXT[key][language].format(**shown)


def label(table, key, language):
    return table.get(key, CATEGORIES["other"])[language]


def tip_text(tip, language, own=True, name=""):
    """Title, text and spoken text for one computed tip."""
    language = language if language in LANGUAGES else "fr"
    kind, facts = tip["kind"], tip["facts"]

    def build(spoken):
        m = lambda value: money(value, language, spoken)  # noqa: E731
        values = {}
        if kind in ("budget_over", "budget_near"):
            values = {"category": label(CATEGORIES, facts["category"], language), "spent": m(facts["spent_millimes"]),
                      "limit": m(facts["limit_millimes"]), "remaining": m(facts["remaining_millimes"])}
        elif kind == "goal_pace":
            values = {"name": facts["name"], "weekly": m(facts["weekly_needed_millimes"])}
        elif kind == "allowance_pace":
            values = {"days": facts["days"], "per_day": m(facts["per_day_millimes"])}
        elif kind == "limits":
            values = {"per_payment": m(facts["per_payment_millimes"]), "daily": m(facts["daily_millimes"])}
        elif kind == "spending_up":
            values = {"now": m(facts["now_millimes"]), "before": m(facts["before_millimes"])}
        elif kind == "recurring":
            values = {"names": ", ".join(i["title"] for i in facts["items"]), "total": m(facts["total_millimes"])}
        elif kind == "needs_wants":
            values = {"needs": m(facts["needs_millimes"]), "wants": m(facts["wants_millimes"]),
                      "other": m(facts["unclassified_millimes"])}
        elif kind == "start_goal":
            values = {"balance": m(facts["balance_millimes"])}
        body = TIPS[kind][1][language].format(**values)
        return body if own else f"{name} · {body}"

    return {"title": TIPS[kind][0][language], "text": build(False), "speech": build(True)}
