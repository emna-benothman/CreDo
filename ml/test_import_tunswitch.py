#!/usr/bin/env python3
"""
Tests de ml/import_tunswitch.py sur une FAUSSE archive au format TunSwitch (sinus synthétiques).
AVERTISSEMENT : TEST DU PIPELINE UNIQUEMENT — aucune donnée TunSwitch réelle n'est utilisée ici.
"""
from __future__ import annotations

import csv
import hashlib
import json
import shutil
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ML_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(ML_DIR))

import import_tunswitch as its  # noqa: E402
from finetune_whisper_lora import count_real_hours  # noqa: E402
from prepare_data import prepare_dataset  # noqa: E402
from test_pipeline import make_sine_wav  # noqa: E402


def wav_bytes(tmp: Path, name: str, freq: float, dur: float = 1.2, sr: int = 16000) -> bytes:
    p = tmp / "src" / name
    make_sine_wav(p, freq=freq, dur=dur, sr=sr)
    return p.read_bytes()


class ImportTunSwitchTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="credo_tunswitch_"))
        self.zips = self.tmp / "zips"
        self.zips.mkdir()
        self.out = self.tmp / "out"
        # Fausses sommes MD5 : les vraies archives ne sont pas utilisées dans les tests.
        self._known = dict(its.KNOWN_ARCHIVES)
        self._have_decoder = its.HAVE_DECODER

    def tearDown(self) -> None:
        its.KNOWN_ARCHIVES.clear()
        its.KNOWN_ARCHIVES.update(self._known)
        its.HAVE_DECODER = self._have_decoder
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _register(self, name: str) -> None:
        its.KNOWN_ARCHIVES[name] = hashlib.md5((self.zips / name).read_bytes()).hexdigest()

    def _build_fake_archives(self) -> None:
        # Archive « CS » : tables SpeechBrain (chemins à adapter, comme indiqué par les auteurs) + audio train/dev
        with zipfile.ZipFile(self.zips / "TunSwitchCS.zip", "w") as z:
            z.writestr("TunSwitchCS/train.csv",
                       "ID,duration,wav,spk_id,wrd\n"
                       "u1,1.2,/home/someone/data/cs/u1.wav,spkA,نحب نبعث فلوس l sarra\n"
                       "u2,1.2,/home/someone/data/cs/u2.wav,spkB,qaddech 3andi fel compte\n"
                       "u3,1.2,/home/someone/data/cs/u3.wav,spkB,audio introuvable\n"
                       "u4,1.2,/home/someone/data/cs/u4.wav,spkC,\n"
                       "u5,1.2,/home/someone/data/cs/u5.wav,spkC,mauvais echantillonnage\n")
            z.writestr("TunSwitchCS/dev.csv", "ID,duration,wav,spk_id,wrd\nd1,1.2,x/d1.wav,spkD,phrase de validation officielle\n")
            z.writestr("TunSwitchCS/wavs/u1.wav", wav_bytes(self.tmp, "u1.wav", 220))
            z.writestr("TunSwitchCS/wavs/u2.wav", wav_bytes(self.tmp, "u2.wav", 260))
            z.writestr("TunSwitchCS/wavs/u4.wav", wav_bytes(self.tmp, "u4.wav", 300))
            z.writestr("TunSwitchCS/wavs/u5.wav", wav_bytes(self.tmp, "u5.wav", 340, sr=44100))
            z.writestr("TunSwitchCS/wavs/d1.wav", wav_bytes(self.tmp, "d1.wav", 380))
            # Tentatives malveillantes (zip slip) et fichiers hors périmètre
            z.writestr("../../evil.wav", b"x")
            z.writestr("TunSwitchCS/../../evil2.csv", b"x")
            z.writestr("TunSwitchCS/notes.exe", b"MZ")
        # Archive « test » : table de test + audio
        with zipfile.ZipFile(self.zips / "test_wavs.zip", "w") as z:
            z.writestr("test_wavs/test_cs.csv", "ID,duration,wav,spk_id,wrd\nt1,1.2,whatever/t1.wav,spkT,phrase de test officielle\n")
            z.writestr("test_wavs/t1.wav", wav_bytes(self.tmp, "t1.wav", 420))
        self._register("TunSwitchCS.zip")
        self._register("test_wavs.zip")

    def test_import_respects_splits_security_and_quality(self) -> None:
        its.HAVE_DECODER = False  # sans décodeur : le 44,1 kHz est rejeté, jamais converti en silence
        self._build_fake_archives()
        rep = its.import_tunswitch(self.zips, self.out, archives=["TunSwitchCS.zip", "test_wavs.zip"])

        # Extraction sûre : rien hors du dossier, uniquement wav/csv
        self.assertFalse((self.tmp / "evil.wav").exists())
        self.assertFalse((self.out / "evil2.csv").exists())
        self.assertEqual(rep["archives"]["TunSwitchCS.zip"]["rejected_unsafe_path"], 2)
        self.assertEqual(rep["archives"]["TunSwitchCS.zip"]["skipped_other_type"], 1)

        # Splits officiels : train -> manifeste ; dev/test -> bancs d'essai séparés
        self.assertEqual(rep["splits"]["train"]["count"], 2)
        self.assertEqual(rep["splits"]["dev"]["count"], 1)
        self.assertEqual(rep["splits"]["test"]["count"], 1)
        self.assertEqual(rep["rejected"]["wav_not_found_or_ambiguous"], 1)
        self.assertEqual(rep["rejected"]["empty_transcript"], 1)
        self.assertEqual(sum(v for k, v in rep["rejected"].items() if k.startswith("audio_")), 1)  # 44,1 kHz refusé
        self.assertEqual(rep["test_overlap_with_train"], {"audio_test_in_train": 0, "text_test_in_train": 0})

        with open(self.out / "manifest_train.csv", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual({r["source"] for r in rows}, {"external"})
        self.assertEqual({r["license"] for r in rows}, {"CC-BY-4.0"})
        self.assertTrue(all(r["recording_id"].startswith("tunswitch:CS:") for r in rows))
        self.assertTrue(all(Path(r["wav_path"]).exists() for r in rows))
        test_rows = [json.loads(x) for x in (self.out / "benchmark_test.jsonl").read_text(encoding="utf-8").splitlines()]
        self.assertEqual(test_rows[0]["transcript_norm"], "phrase de test officielle")
        self.assertIn("CC-BY", (self.out / "ATTRIBUTION.md").read_text(encoding="utf-8"))

        # Ré-exécution idempotente (fichiers déjà extraits)
        rep2 = its.import_tunswitch(self.zips, self.out, archives=["TunSwitchCS.zip", "test_wavs.zip"])
        self.assertEqual(rep2["splits"]["train"]["count"], 2)

    def test_real_format_quirks_colon_names_and_duplicate_test_files(self) -> None:
        # Format réel observé : « : » dans la table mais « _ » dans le nom de fichier ; ID avec « .wav » ;
        # le même fichier de test présent dans deux archives.
        same = wav_bytes(self.tmp, "t.wav", 450)
        with zipfile.ZipFile(self.zips / "TunSwitchTO.zip", "w") as z:
            z.writestr("TunSwitchTO/train.csv", "ID,wav,wrd,duration\n11_15:19_g6j.wav,audio_files/11_15:19_g6j.wav,اسمي يمينة,1.2\n")
            z.writestr("TunSwitchTO/test.csv", "Unnamed: 0,ID,wav,wrd,duration\n974,33_09:06_eod.wav,/x/33_09_06_eod.wav,بدلي بلاستي من فضلك,1.2\n")
            z.writestr("TunSwitchTO/11_15_19_g6j.wav", wav_bytes(self.tmp, "a.wav", 230))
            z.writestr("TunSwitchTO/33_09_06_eod.wav", same)
        with zipfile.ZipFile(self.zips / "test_wavs.zip", "w") as z:
            z.writestr("test_wavs/33_09_06_eod.wav", same)
        self._register("TunSwitchTO.zip")
        self._register("test_wavs.zip")
        rep = its.import_tunswitch(self.zips, self.out, archives=["TunSwitchTO.zip", "test_wavs.zip"])
        self.assertEqual((rep["splits"]["train"]["count"], rep["splits"]["test"]["count"]), (1, 1))
        with open(self.out / "manifest_train.csv", encoding="utf-8") as f:
            self.assertEqual(next(csv.DictReader(f))["recording_id"], "tunswitch:TO:11_15_19_g6j")

    def test_float32_wav_is_converted_to_pcm16(self) -> None:
        import array, math, struct
        n = 16000
        samples = array.array("f", [0.3 * math.sin(2 * math.pi * 300 * i / 16000) for i in range(n)])
        data = samples.tobytes()
        fmt = struct.pack("<HHIIHH", 3, 1, 16000, 16000 * 4, 4, 32)
        wav = (b"RIFF" + struct.pack("<I", 4 + 8 + len(fmt) + 8 + len(data)) + b"WAVE" + b"fmt " + struct.pack("<I", len(fmt)) + fmt
               + b"data" + struct.pack("<I", len(data)) + data)
        with zipfile.ZipFile(self.zips / "TunSwitchTO.zip", "w") as z:
            z.writestr("TunSwitchTO/train.csv", "ID,wav,wrd,duration\nf1,x/f1.wav,جملة بصوت عائم,1.0\n")
            z.writestr("TunSwitchTO/f1.wav", wav)
        self._register("TunSwitchTO.zip")
        rep = its.import_tunswitch(self.zips, self.out, archives=["TunSwitchTO.zip"])
        self.assertEqual(rep["splits"]["train"]["count"], 1)
        self.assertEqual(rep["conversions"], {"float_to_pcm16": 1})
        with open(self.out / "manifest_train.csv", encoding="utf-8") as f:
            row = next(csv.DictReader(f))
        import wave
        with wave.open(row["wav_path"]) as w:
            self.assertEqual((w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()), (16000, 1, 2, n))

    @unittest.skipUnless(its.HAVE_DECODER, "PyAV/numpy non installés")
    def test_decoder_downmixes_resamples_and_reads_webm(self) -> None:
        import av
        import numpy as np
        import wave
        # 1) WAV PCM16 stéréo 44,1 kHz (cas des 930 fichiers TunSwitchCS)
        sr, dur = 44100, 1.5
        t = np.arange(int(sr * dur)) / sr
        st = (np.stack([np.sin(2 * np.pi * 300 * t), np.sin(2 * np.pi * 300 * t)], axis=1) * 0.4 * 32767).astype("<i2")
        stereo = self.tmp / "src" / "s.wav"
        stereo.parent.mkdir(parents=True, exist_ok=True)
        with wave.open(str(stereo), "wb") as w:
            w.setnchannels(2); w.setsampwidth(2); w.setframerate(sr); w.writeframes(st.tobytes())
        # 2) WebM/Opus nommé « .wav » (cas des fichiers TunSwitchTO)
        webm = self.tmp / "src" / "w.webm"
        with av.open(str(webm), "w", format="webm") as out:
            stream = out.add_stream("libopus", rate=48000)
            stream.layout = "mono"
            mono = (np.sin(2 * np.pi * 250 * np.arange(48000 * 2) / 48000) * 0.4 * 32767).astype(np.int16)
            for i in range(0, len(mono), 960):
                fr = av.AudioFrame.from_ndarray(mono[i:i + 960].reshape(1, -1), format="s16", layout="mono")
                fr.sample_rate = 48000
                fr.pts = i
                for pkt in stream.encode(fr):
                    out.mux(pkt)
            for pkt in stream.encode(None):
                out.mux(pkt)
        with zipfile.ZipFile(self.zips / "TunSwitchTO.zip", "w") as z:
            z.writestr("TunSwitchTO/train.csv", "ID,wav,wrd,duration\ns1,x/s1.wav,جملة ستيريو,1.5\nw1,x/w1.wav,جملة ويب,2.0\n")
            z.writestr("TunSwitchTO/s1.wav", stereo.read_bytes())
            z.writestr("TunSwitchTO/w1.wav", webm.read_bytes())
        self._register("TunSwitchTO.zip")
        rep = its.import_tunswitch(self.zips, self.out, archives=["TunSwitchTO.zip"])
        self.assertEqual(rep["splits"]["train"]["count"], 2, rep["rejected"])
        self.assertEqual(rep["conversions"], {"resampled_or_downmixed": 1, "webm_decoded": 1})
        with open(self.out / "manifest_train.csv", encoding="utf-8") as f:
            rows = {r["recording_id"]: r for r in csv.DictReader(f)}
        for rid, expected in (("tunswitch:TO:s1", 1.5), ("tunswitch:TO:w1", 2.0)):
            with wave.open(rows[rid]["wav_path"]) as w:
                self.assertEqual((w.getframerate(), w.getnchannels(), w.getsampwidth()), (16000, 1, 2))
                self.assertAlmostEqual(w.getnframes() / 16000, expected, delta=0.05)

    def test_md5_mismatch_is_refused(self) -> None:
        self._build_fake_archives()
        its.KNOWN_ARCHIVES["TunSwitchCS.zip"] = "0" * 32
        with self.assertRaises(SystemExit):
            its.import_tunswitch(self.zips, self.out, archives=["TunSwitchCS.zip"])

    def test_external_rows_stay_in_train_and_count_toward_real_hours(self) -> None:
        self._build_fake_archives()
        its.import_tunswitch(self.zips, self.out, archives=["TunSwitchCS.zip", "test_wavs.zip"])
        # Collecte CreDo minimale (3 locuteurs réels) + manifeste TunSwitch
        own = self.tmp / "own.csv"
        with open(own, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["recording_id", "speaker_id", "wav_path", "transcript", "source"])
            for i, txt in enumerate(["ab3ath 3echrin dinar l sarra", "qaddech 3andi flous tawa", "khallas fatouret steg"]):
                p = self.tmp / "own" / f"o{i}.wav"
                make_sine_wav(p, freq=500 + 40 * i)
                w.writerow([f"O{i}", f"credo_spk{i}", str(p), txt, "real"])
        prep = self.tmp / "prep"
        summary = prepare_dataset([own, self.out / "manifest_train.csv"], prep)
        # Avec PyAV, le fichier 44,1 kHz est rééchantillonné au lieu d'être rejeté.
        self.assertEqual(summary["splits"]["train"]["sources"].get("external"), 3 if its.HAVE_DECODER else 2)
        for split in ("val", "test"):
            self.assertEqual(set(summary["splits"][split]["sources"]), {"real"})
        self.assertGreater(count_real_hours(prep / "train.jsonl"), 0.0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
