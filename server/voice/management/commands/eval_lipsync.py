"""How well the mouth follows the audio, per language.

    python manage.py eval_lipsync

Sentences are synthesised with Piper, which also reports when each sound occurs. The same
audio-to-viseme model as the avatar stage then analyses the audio, and its mouth shapes are
checked against those timings. This is synthetic speech only: nothing here measures real
human voices or how natural the result looks.
"""
import json
import shutil
import subprocess
import tempfile
import unicodedata
import wave
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from assistant.management.commands.eval_assistant import wilson
from voice import tts

SENTENCES = {
    "fr": ["Votre solde est de douze dinars.", "Adam a dépensé beaucoup pour le café ce mois.",
           "Vérifiez le montant puis confirmez sur votre appareil.", "Papa va payer la facture demain matin.",
           "Vous voulez envoyer vingt dinars à votre fils.", "La facture d'eau arrive à échéance vendredi.",
           "Bonjour, je suis votre assistant.", "Il reste de l'argent pour aujourd'hui."],
    "en": ["Your balance is twelve dinars.", "Adam spent a lot on coffee this month.",
           "Check the amount, then confirm on your phone.", "My father will pay the bill tomorrow morning.",
           "You want to send twenty dinars to your son.", "The water bill is due on Friday.",
           "Hello, I am your assistant.", "There is some money left for today."],
    "ar": ["رصيدك هو اثنا عشر دينارا.", "أنفق آدم كثيرا على القهوة هذا الشهر.", "تحقق من المبلغ ثم أكد على هاتفك.",
           "سيدفع أبي الفاتورة صباح الغد.", "تريد إرسال عشرين دينارا إلى ابنك.", "فاتورة الماء تستحق يوم الجمعة.",
           "مرحبا، أنا مساعدك.", "بقي بعض المال لهذا اليوم."],
    "aeb": ["الرصيد متاعك اثناش دينار.", "آدم صرف برشا على القهوة هالشهر.", "ثبت في المبلغ و بعد أكد من تليفونك.",
            "بابا باش يخلص الفاتورة غدوة الصباح.", "تحب تبعث عشرين دينار لولدك.", "فاتورة الماء لازم تتخلص نهار الجمعة.",
            "عسلامة، أنا المساعد متاعك.", "مازال شوية فلوس لليوم."],
}
PAUSES = set("^$_ ,.!?;:،؟")


def timed_phonemes(voice, text, path):
    """Write the WAV and return [{sound, start, end}] in milliseconds."""
    chunks = list(voice.synthesize(text, include_alignments=True))
    rate = chunks[0].sample_rate
    sounds, at = [], 0
    for chunk in chunks:
        if not chunk.phoneme_alignments:
            raise CommandError("This Piper installation gives no phoneme timings (is the onnx package present?)")
        position = at
        for item in chunk.phoneme_alignments:
            start, end = position, position + int(item.num_samples)
            position = end
            mark = item.phoneme
            if mark in PAUSES:
                continue
            # Stress, length and diacritics belong to a neighbouring sound.
            if all(unicodedata.category(c) in ("Mn", "Lm", "Sk") for c in mark):
                if sounds and sounds[-1]["end"] >= start * 1000 / rate - 1:
                    sounds[-1]["end"] = end * 1000 / rate
                continue
            sounds.append({"sound": mark, "start": start * 1000 / rate, "end": end * 1000 / rate})
        at += len(chunk.audio_float_array)
    with wave.open(str(path), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(b"".join(c.audio_int16_bytes for c in chunks))
    return rate, sounds


class Command(BaseCommand):
    help = "Measure lip sync against synthesiser phoneme timings."

    def handle(self, *args, **options):
        from piper_tts import PiperVoice

        vendor = settings.AVATAR_VENDOR_DIR / "talking-avatar" / "dist"
        node = shutil.which("node")
        if node is None or not (vendor / "lipsync.js").exists():
            raise CommandError("Needs Node.js and manage.py fetch_avatar_assets")
        voices = {}
        with tempfile.TemporaryDirectory() as folder:
            folder, cases = Path(folder), []
            for language, sentences in SENTENCES.items():
                stem = tts.PIPER_VOICES[language]
                if stem not in voices:
                    voices[stem] = PiperVoice.load(str(settings.MODEL_DIR / "piper" / f"{stem}.onnx"),
                                                   include_alignments=True)
                for number, sentence in enumerate(sentences):
                    name = f"{language}{number}.wav"
                    rate, sounds = timed_phonemes(voices[stem], sentence, folder / name)
                    cases.append({"lang": language, "wav": name, "rate": rate, "phonemes": sounds})
            (folder / "cases.json").write_text(json.dumps(cases), encoding="utf-8")
            run = subprocess.run(
                [node, str(Path(settings.BASE_DIR) / "evaluation" / "lipsync_score.mjs"), str(vendor / "lipsync.js"),
                 str(vendor / "viseme-model.bin"), str(folder / "cases.json")],
                capture_output=True, text=True, encoding="utf-8", timeout=600)
        if run.returncode:
            raise CommandError(run.stderr[-2000:])
        lines = ["Lip sync against synthesiser phoneme timings (SYNTHETIC speech; model trained on English)."]
        for language, row in json.loads(run.stdout).items():
            note = " (Derja text read by the Standard Arabic voice)" if language == "aeb" else ""
            lines.append(f"{language}{note}: {row['sentences']} sentences")
            for key, title in (("closure", "lips close on p/b/m"), ("labiodental", "lip-teeth shape on f/v"),
                               ("open_vowel", "mouth opens on a-like vowels"), ("rounded", "lips round on o/u")):
                good, total = row[key]
                lines.append(f"    {title:30} {wilson(good, total)}")
            lines.append(f"    {'mouth still during silence':30} {row['silence_quiet']}/{row['silence_frames']} frames")
            lines.append(f"    {'mouth moving during speech':30} {row['speech_moving']}/{row['speech_frames']} frames")
            lines.append(f"    {'model timeline not closed':30} {row['after_end_open']} sentence(s) (the stage releases the mouth when audio ends)")
        self.stdout.write("\n".join(lines))
        out = Path(settings.BASE_DIR) / "evaluation" / "results"
        out.mkdir(exist_ok=True)
        (out / "lipsync.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
