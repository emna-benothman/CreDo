"""Measure speech recognition and spoken commands with the configured engine.

    python manage.py eval_voice real --clips 25     # public recordings of real people
    python manage.py eval_voice commands            # spoken commands, SYNTHETIC voices
    python manage.py eval_voice recordings DIR      # the team's own consented recordings

real: FLEURS (Google, CC-BY 4.0) for French, English and Egyptian-accented Standard
Arabic; LinTO Tunisian test splits (LINAGORA, CC-BY 4.0) for Derja. Downloaded to the
CreDo home folder, never into the repository.

recordings: DIR/manifest.jsonl, one {"file", "lang", "text", "tool", "amount"} per line.
Only record people who agreed in writing; delete the folder afterwards.
"""
import json
import random
import re
import tarfile
import time
import urllib.request
from pathlib import Path

import numpy as np
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from assistant import amounts, intents
from assistant.management.commands.eval_assistant import FAMILY, judge, wilson
from assistant.text import normalise
from voice import stt, tts
from voice.services import rate

HF = "https://huggingface.co"
FLEURS = {"fr": "fr_fr", "en": "en_us", "ar": "ar_eg"}
LINTO = [("TunSwitchTO", 18), ("ApprendreLeTunisien", 7)]  # test subsets and their share of 25
OUT = Path(settings.BASE_DIR) / "evaluation" / "results"


def fetch(url, timeout=120):
    for attempt in range(4):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "speech-eval"}),
                                          timeout=timeout)
        except OSError:
            if attempt == 3:
                raise
            time.sleep(5 * (attempt + 1))


def fleurs(language, clips, folder):
    code = FLEURS[language]
    table = fetch(f"{HF}/datasets/google/fleurs/resolve/main/data/{code}/test.tsv").read().decode("utf-8")
    texts = {row.split("\t")[1]: row.split("\t")[2] for row in table.splitlines() if row.count("\t") >= 3}
    items = []
    with fetch(f"{HF}/datasets/google/fleurs/resolve/main/data/{code}/audio/test.tar.gz") as response:
        with tarfile.open(fileobj=response, mode="r|gz") as archive:  # streamed: stop as soon as enough
            for member in archive:
                name = Path(member.name).name
                if not (member.isfile() and name in texts):
                    continue
                data = archive.extractfile(member).read()
                if len(stt.decode(data)) > 29 * stt.SAMPLE_RATE:
                    continue
                (folder / name).write_bytes(data)
                items.append({"file": name, "text": texts[name], "source": f"fleurs {code}"})
                if len(items) == clips:
                    break
    return items


def linto(clips, folder):
    items = []
    for subset, share in LINTO:
        wanted = round(clips * share / 25)
        base = ("https://datasets-server.huggingface.co/rows?dataset=linagora/linto-dataset-audio-ar-tn"
                f"&config={subset}&split=test&length=1&offset=")
        size = json.load(fetch(base + "0"))["num_rows_total"]
        for index in range(wanted):
            offset = int((index + 0.5) * size / wanted)  # evenly spread over the split
            row = json.load(fetch(base + str(offset)))["rows"][0]["row"]
            data = fetch(row["audio"][0]["src"]).read()
            if len(stt.decode(data)) > 29 * stt.SAMPLE_RATE or not row["transcript"].strip():
                continue
            name = f"{subset}_{offset}.wav"
            (folder / name).write_bytes(data)
            items.append({"file": name, "text": row["transcript"], "source": f"linto {subset} test"})
    return items


def dataset(language, clips):
    folder = settings.CREDO_HOME / "eval" / "speech" / language
    folder.mkdir(parents=True, exist_ok=True)
    manifest = folder / f"manifest_{clips}.json"
    if manifest.exists():
        return folder, json.loads(manifest.read_text(encoding="utf-8"))
    items = linto(clips, folder) if language == "aeb" else fleurs(language, clips, folder)
    manifest.write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")
    return folder, items


def clean(text):
    """One fixed normalisation for references and transcripts alike."""
    value = re.sub(r"[^\w\s]", " ", normalise(text).replace("_", " "))
    return " ".join(value.split())


def error_rates(pairs):
    import jiwer

    references, hypotheses = [p[0] for p in pairs], [p[1] or "" for p in pairs]
    rng = random.Random(0)
    samples = []
    for _ in range(1000):
        chosen = [rng.randrange(len(pairs)) for _ in pairs]
        samples.append(jiwer.wer([references[i] for i in chosen], [hypotheses[i] for i in chosen]))
    low, high = np.percentile(samples, [2.5, 97.5])
    return jiwer.wer(references, hypotheses), jiwer.cer(references, hypotheses), low, high


def with_noise(samples, snr_db, seed):
    noise = np.random.default_rng(seed).standard_normal(len(samples)).astype(np.float32)
    scale = np.sqrt(np.mean(samples ** 2) / (10 ** (snr_db / 10)) / np.mean(noise ** 2))
    return np.clip(samples + noise * scale, -1, 1).astype(np.float32)


class Command(BaseCommand):
    help = "Evaluate speech recognition."

    def add_arguments(self, parser):
        parser.add_argument("mode", choices=["real", "commands", "recordings"])
        parser.add_argument("directory", nargs="?")
        parser.add_argument("--clips", type=int, default=25)
        parser.add_argument("--languages", default="fr,en,ar,aeb")

    def say(self, line):
        self.stdout.write(line)
        self.stdout.flush()
        self.lines.append(line)

    def handle(self, *args, **options):
        self.lines = []
        languages = options["languages"].split(",")
        for language in languages:
            if stt.engine_for(language) is None:
                raise CommandError(f"No speech recognition for {language}: run scripts/fetch_models.py speech")
        getattr(self, options["mode"])(languages, options)
        OUT.mkdir(parents=True, exist_ok=True)
        suffix = "" if len(languages) == 4 else "_" + "_".join(languages)
        (OUT / f"voice_{options['mode']}{suffix}.txt").write_text("\n".join(self.lines) + "\n", encoding="utf-8")

    def transcribe(self, folder, items, language, model_language=None):
        pairs, bands, seconds, spent = [], {}, 0.0, 0.0
        for item in items:
            data = (folder / item["file"]).read_bytes()
            samples = stt.decode(data)
            started = time.time()
            heard = stt.recognise(data, samples, model_language or language)
            spent += time.time() - started
            seconds += len(samples) / stt.SAMPLE_RATE
            pair = (clean(item["text"]), clean(heard.text))
            pairs.append(pair)
            bands.setdefault(stt.confidence_band(heard), []).append(pair)
        return pairs, bands, spent / max(seconds, 1)

    def report(self, label, pairs, bands, speed):
        wer, cer, low, high = error_rates(pairs)
        self.say(f"{label:34} n={len(pairs):3}  WER {100 * wer:5.1f} % (95 %: {100 * low:.0f}-{100 * high:.0f})  "
                 f"CER {100 * cer:5.1f} %  processing/audio time {speed:.2f}")
        for band in ("high", "review", "reject"):
            if group := bands.get(band):
                rate = error_rates(group)[0]
                self.say(f"{'':34} band {band:6} n={len(group):3}  WER {100 * rate:5.1f} %")

    def real(self, languages, options):
        self.say(f"Real recordings from public test sets · engine {stt.engine_for(languages[0])} · "
                 f"CPU, {settings.STT_THREADS} threads, greedy decoding")
        for language in languages:
            folder, items = dataset(language, options["clips"])
            self.report(f"{language} ({items[0]['source'].split()[0]})", *self.transcribe(folder, items, language))
            if language == "aeb" and stt.engine_for("ar") == "local":
                self.report("aeb with plain Whisper small", *self.transcribe(folder, items, language, "ar"))

    def spoken_commands(self, items, audio_for, conditions):
        for condition, transform in conditions:
            tally, bands = {}, {}
            wrong = []
            for number, item in enumerate(items):
                data, samples = audio_for(item)
                heard = stt.recognise(data, transform(samples, number), item["lang"])
                me = FAMILY[0] if item.get("role", "parent") == "parent" else FAMILY[1]
                choice = intents.parse(heard.text, FAMILY, me)
                tool, arguments, _ = judge(choice, {**item, "text": heard.text})
                outcome = None
                if "amount" in item:
                    read = amounts.parse(heard.text)
                    if read.status != amounts.OK:
                        outcome = "asked" if item["amount"] == "ask" else "asked_needlessly"
                    else:
                        outcome = "right" if read.millimes == item["amount"] else "wrong_shown"
                success = arguments and outcome in (None, "right", "asked")
                for group in ("all", item["lang"]):
                    row = tally.setdefault(group, {"n": 0, "tool": 0, "task": 0, "money": 0, "right": 0, "wrong": 0,
                                                   "pairs": []})
                    row["n"] += 1
                    row["tool"] += tool
                    row["task"] += success
                    row["pairs"].append((clean(item["text"]), clean(heard.text)))
                    if outcome:
                        row["money"] += 1
                        row["right"] += outcome in ("right", "asked")
                        row["wrong"] += outcome == "wrong_shown"
                band = rate(heard)[0]  # as the app would show it
                bands[band] = bands.get(band, 0) + 1
                if not success:
                    wrong.append(f"    [{item['lang']}] said: {item['text']} | heard: {heard.text} | {choice.tool} {outcome or ''}")
            self.say(f"--- {condition} · bands {bands}")
            for group in ("all", "fr", "en", "ar", "aeb"):
                if row := tally.get(group):
                    wer, cer, _, _ = error_rates(row["pairs"])
                    self.say(f"{group:4} WER {100 * wer:5.1f} %  CER {100 * cer:5.1f} %  task {wilson(row['task'], row['n'])}"
                             f"  amounts safe {wilson(row['right'], row['money'])}  wrong amount reaching a card {row['wrong']}")
            self.say("  failures:")
            for line in wrong:
                self.say(line)

    def commands(self, languages, options):
        source = Path(settings.BASE_DIR) / "evaluation" / "commands_heldout.jsonl"
        items = [json.loads(line) for line in source.read_text(encoding="utf-8").splitlines() if line]
        # The synthetic voices read French, English or Arabic script only.
        items = [i for i in items if i["lang"] in languages
                 and not (i["lang"] == "aeb" and not re.search("[؀-ۿ]", i["text"]))]
        self.say("SYNTHETIC speech (Piper voices; Derja read by a Standard Arabic voice). Real voices will do "
                 "worse. Not a measure of reliability for users.")
        cache = {}

        def audio_for(item):
            key = item["text"]
            if key not in cache:
                wav = tts.synthesise(item["text"], item["lang"]).wav
                cache[key] = (wav, stt.decode(wav))
            return cache[key]

        self.spoken_commands(items, audio_for, [("clean", lambda s, n: s),
                                                ("white noise, 10 dB", lambda s, n: with_noise(s, 10, n))])

    def recordings(self, languages, options):
        if not options["directory"]:
            raise CommandError("Give the folder that holds manifest.jsonl")
        folder = Path(options["directory"])
        items = [json.loads(line) for line in (folder / "manifest.jsonl").read_text(encoding="utf-8").splitlines() if line]
        items = [i for i in items if i["lang"] in languages]
        self.say(f"Team recordings: {len(items)} clips. Few speakers do not represent Tunisians.")

        def audio_for(item):
            data = (folder / item["file"]).read_bytes()
            return data, stt.decode(data)

        self.spoken_commands(items, audio_for, [("as recorded", lambda s, n: s)])


