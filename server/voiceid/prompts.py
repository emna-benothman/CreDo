"""The sentences read aloud at enrolment. The model recognises the voice, not the words, so any speech
works; short, varied sentences with many different sounds give a better profile than one repeated phrase."""
import random

SENTENCES = {
    "fr": [
        "Bonjour CreDo, c'est moi, et je veux protéger mon argent avec ma voix.",
        "Aujourd'hui, le soleil se lève sur Tunis et le marché ouvre ses portes.",
        "Je voudrais payer la facture d'électricité avant la fin de la semaine.",
        "Mon frère a acheté trois kilos de dattes et une bouteille d'huile d'olive.",
        "Quand il pleut à Sfax, nous restons à la maison et nous buvons du thé.",
        "Pouvez-vous me dire combien j'ai dépensé pendant le mois de décembre ?",
        "Ma famille et moi partons vendredi matin pour la mer, près de Hammamet.",
    ],
    "en": [
        "Hello CreDo, this is me, and I want to protect my money with my voice.",
        "This morning the sun rises over Tunis and the market opens its doors.",
        "I would like to pay the electricity bill before the end of the week.",
        "My brother bought three kilos of dates and a bottle of olive oil.",
        "When it rains in Sfax, we stay at home and drink a glass of hot tea.",
        "Can you tell me how much money I spent during the month of December?",
        "My family and I leave on Friday morning for the sea, near Hammamet.",
    ],
    "ar": [
        "مرحبا كريدو، هذا أنا، وأريد أن أحمي مالي بصوتي.",
        "في هذا الصباح تشرق الشمس على تونس ويفتح السوق أبوابه.",
        "أريد أن أدفع فاتورة الكهرباء قبل نهاية هذا الأسبوع.",
        "اشترى أخي ثلاثة كيلوغرامات من التمر وقارورة من زيت الزيتون.",
        "عندما تمطر في صفاقس نبقى في البيت ونشرب كأسا من الشاي.",
        "هل يمكنك أن تخبرني كم أنفقت خلال شهر ديسمبر؟",
        "أسافر مع عائلتي صباح الجمعة إلى البحر قرب الحمامات.",
    ],
}
SENTENCES["aeb"] = SENTENCES["ar"]


def pick(language, count):
    pool = SENTENCES.get(language) or SENTENCES["fr"]
    return random.sample(pool, count)
