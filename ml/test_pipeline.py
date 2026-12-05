#!/usr/bin/env python3
"""
Tests du pipeline B3/B4 sur un mini jeu SYNTHÉTIQUE.
AVERTISSEMENT : TEST DU PIPELINE UNIQUEMENT (aucune donnée vocale réelle ni WER réel).
"""
from __future__ import annotations

import array
import csv
import json
import math
import shutil
import sys
import tempfile
import unittest
import wave
from pathlib import Path

ML_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(ML_DIR))

from prepare_data import check_leakage, inspect_wav, normalize_transcript, prepare_dataset
from augment import (
    augment_train_jsonl,
    build_source_report,
    cap_synthetic_and_pseudo,
    filter_pseudo_labels,
    generate_financial_phrases,
    verify_phrases_with_parse_amount,
)
from curriculum import build_curriculum_stages, mine_hard_negatives
from evaluate import compute_metrics, verdict_comparison
from finetune_whisper_lora import validate_preconditions
from review_feedback import review_feedback

SR = 16000


def make_sine_wav(path: Path, freq: float, dur: float = 1.2, sr: int = SR, ch: int = 1, amp: float = 0.25) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    n = int(dur * sr)
    pcm = array.array("h")
    for i in range(n):
        v = int(round(amp * 32767.0 * math.sin(2.0 * math.pi * freq * i / sr)))
        for _ in range(ch):
            pcm.append(v)
    if sys.byteorder != "little":
        pcm.byteswap()
    with wave.open(str(path), "wb") as w:
        w.setnchannels(ch)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm.tobytes())


class PipelineTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="credo_ml_pipe_"))

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_normalization_canonical(self) -> None:
        self.assertEqual(normalize_transcript("Ab3ath zouj dinnar wa 3achra!"), "ab3ath zouz dinar w achra")
        self.assertEqual(normalize_transcript("خَمْسِينْ دِينَار"), "خمسين دينار")
        self.assertEqual(normalize_transcript("12,500 DT."), "12,500 dt")

    def test_prepare_and_augment_synthetic_pipeline_only(self) -> None:
        # Mini jeu SYNTHÉTIQUE — TEST DU PIPELINE UNIQUEMENT
        phrases = [
            ("spk_01", "ab3ath zouz dinar l sarra"),
            ("spk_02", "qaddech 3andi flous tawa"),
            ("spk_03", "khallas fatouret steg b khamsin dinar"),
            ("spk_04", "warini ekher les transactions mte3i"),
            ("spk_05", "nheb nkhallas sonede b tlatin dinar"),
            ("spk_06", "7el el historique billehi"),
            ("spk_07", "batalt elgh el virement"),
            ("spk_08", "3andi qaddech fi compte credo"),
            ("spk_09", "envoie mitine dinar a yasmine"),
            ("spk_10", "ouvre mes objectifs d epargne"),
        ]
        manifest = self.tmp / "manifest.csv"
        with open(manifest, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["recording_id", "speaker_id", "wav_path", "transcript", "source", "note"])
            for i, (spk, txt) in enumerate(phrases):
                wav = self.tmp / "wav" / f"rec_{i}.wav"
                make_sine_wav(wav, freq=220 + i * 35, dur=1.0)
                w.writerow([f"R{i:03d}", spk, str(wav), txt, "real", "TEST DU PIPELINE UNIQUEMENT"])

        prep_dir = self.tmp / "prepared"
        summary = prepare_dataset(manifest, prep_dir, seed=42)
        self.assertEqual(sum(v["count"] for v in summary["splits"].values()), 10)
        self.assertEqual(summary["splits"]["val"]["sources"], {"real": summary["splits"]["val"]["count"]})
        self.assertEqual(summary["splits"]["test"]["sources"], {"real": summary["splits"]["test"]["count"]})

        # Augmentation sur train uniquement
        aug_dir = self.tmp / "aug"
        rep = augment_train_jsonl(prep_dir / "train.jsonl", aug_dir, copies_per_sample=2, seed=42)
        self.assertGreater(rep["by_source"]["augmented"]["count"], 0)
        self.assertTrue(rep["caps_ok"])

        # Vérifie que augment_train_jsonl refuse val/test
        with self.assertRaises(ValueError):
            augment_train_jsonl(prep_dir / "test.jsonl", aug_dir)
        with self.assertRaises(ValueError):
            augment_train_jsonl(prep_dir / "val.jsonl", aug_dir)

    def test_audio_quality_gates(self) -> None:
        silent = self.tmp / "silent.wav"
        make_sine_wav(silent, freq=440, amp=0.0)
        with self.assertRaises(ValueError):
            inspect_wav(silent)

        stereo = self.tmp / "stereo.wav"
        make_sine_wav(stereo, freq=440, ch=2)
        with self.assertRaises(ValueError):
            inspect_wav(stereo)

        bad_sr = self.tmp / "8k.wav"
        make_sine_wav(bad_sr, freq=440, sr=8000)
        with self.assertRaises(ValueError):
            inspect_wav(bad_sr)

    def test_anti_leakage_blocks_speaker_and_near_duplicates(self) -> None:
        base = {"recording_id": "1", "speaker_id": "s1", "audio_sha256": "h1", "transcript_norm": "ab3ath 3echrin dinar l sarra", "source": "real"}
        # Fuite locuteur
        errs = check_leakage([base], [], [{**base, "recording_id": "2", "audio_sha256": "h2", "transcript_norm": "autre phrase"}])
        self.assertTrue(any("locuteur" in e for e in errs))
        # Quasi-doublon
        errs2 = check_leakage([base], [], [{**base, "recording_id": "2", "speaker_id": "s2", "audio_sha256": "h2", "transcript_norm": "ab3ath 3echrin dinar l sara"}])
        self.assertTrue(any("Quasi-doublon" in e or "identique" in e for e in errs2))
        # Synthétique en test
        errs3 = check_leakage([base], [], [{**base, "recording_id": "2", "speaker_id": "s2", "audio_sha256": "h2", "transcript_norm": "autre phrase completement", "source": "synthetic"}])
        self.assertTrue(any("non-réelle" in e for e in errs3))

    def test_synthetic_pseudo_caps_and_phrase_verification(self) -> None:
        phrases = generate_financial_phrases(limit=24)
        verified = verify_phrases_with_parse_amount(phrases, ML_DIR.parent / "api")
        self.assertEqual(len(verified), len(phrases))

        real_rows = [{"recording_id": f"r{i}", "duration_sec": 10.0, "source": "real"} for i in range(10)]
        syn_rows = [{"recording_id": f"s{i}", "duration_sec": 10.0, "source": "synthetic"} for i in range(10)]
        pseudo_rows = [{"recording_id": f"p{i}", "duration_sec": 10.0, "source": "pseudo"} for i in range(10)]
        capped = cap_synthetic_and_pseudo(real_rows, syn_rows, pseudo_rows, max_synthetic_ratio=0.30, max_pseudo_ratio=0.20)
        rep = build_source_report(capped)
        self.assertTrue(rep["caps_ok"])
        self.assertLessEqual(rep["by_source"]["synthetic"]["share_pct"], 30.0)
        self.assertLessEqual(rep["by_source"]["pseudo"]["share_pct"], 20.0)

        kept = filter_pseudo_labels([
            {"recording_id": "a", "primary_text": "envoie 20 dinars", "primary_conf": 0.92, "secondary_text": "envoie 20 dinars", "duration_sec": 2.0, "wav_path": "x.wav"},
            {"recording_id": "b", "primary_text": "envoie 20 dinars", "primary_conf": 0.60, "secondary_text": "envoie 20 dinars", "duration_sec": 2.0, "wav_path": "y.wav"},
            {"recording_id": "c", "primary_text": "envoie 20 dinars", "primary_conf": 0.95, "secondary_text": "envoie 30 dinars", "duration_sec": 2.0, "wav_path": "z.wav"},
            {"recording_id": "d", "primary_text": "ab3ath zouz dinar l sarra", "primary_conf": 0.95, "secondary_text": "ab3ath thletha dinar l sarra", "duration_sec": 2.0, "wav_path": "w.wav"},
        ], api_dir=ML_DIR.parent / "api")
        self.assertEqual([k["recording_id"] for k in kept], ["a"])

    def test_curriculum_and_r5_min_hours_guard(self) -> None:
        tr = self.tmp / "train.jsonl"
        val = self.tmp / "val.jsonl"
        tr.write_text(
            json.dumps({"recording_id": "1", "duration_sec": 3.0, "source": "real", "condition": "calme", "mode": "read"}) + "\n"
            + json.dumps({"recording_id": "2", "duration_sec": 8.0, "source": "real", "condition": "bruit_rue", "mode": "free"}) + "\n",
            encoding="utf-8",
        )
        val.write_text(json.dumps({"recording_id": "v1", "duration_sec": 3.0, "source": "real"}) + "\n", encoding="utf-8")

        stages = build_curriculum_stages(tr, self.tmp / "curr", stage1_max_dur=6.0)
        self.assertEqual(stages["stage1_count"], 1)
        self.assertEqual(stages["stage2_count"], 2)

        val_det = self.tmp / "val_details.jsonl"
        val_det.write_text(
            json.dumps({"recording_id": "1", "wer": 0.5, "amount_error": True}) + "\n"
            + json.dumps({"recording_id": "2", "wer": 0.0, "amount_error": False}) + "\n",
            encoding="utf-8",
        )
        hn = mine_hard_negatives(val_det, tr, self.tmp / "train_hn.jsonl", top_pct=0.5, oversample_factor=3)
        self.assertEqual(hn["oversampled_added"], 2)

        with self.assertRaises(ValueError):
            mine_hard_negatives(self.tmp / "test_details.jsonl", tr, self.tmp / "bad.jsonl")

        cfg = json.loads((ML_DIR / "config/whisper_lora.json").read_text(encoding="utf-8"))
        with self.assertRaises(SystemExit):
            validate_preconditions(tr, val, cfg, allow_dry_run=True)

    def test_review_feedback_filters_phone_pii(self) -> None:
        fb = self.tmp / "fb.jsonl"
        fb.write_text(
            json.dumps({"speakerAnon": "spk_1", "transcript": "ab3ath 20 dt", "correctedTranscript": "ab3ath 20 dinars", "confidence": 0.4, "reason": "user_correction"}) + "\n"
            + json.dumps({"speakerAnon": "spk_2", "transcript": "mon numero 22334455", "confidence": 0.5, "reason": "low_confidence"}) + "\n",
            encoding="utf-8",
        )
        res = review_feedback(fb, self.tmp / "fb.csv")
        self.assertEqual(res["total"], 2)
        self.assertEqual(res["kept"], 1)
        self.assertEqual(res["dropped_pii"], 1)

    def test_evaluate_pipeline_only_synthetic(self) -> None:
        # TEST DU CODE D'ÉVALUATION UNIQUEMENT (aucun modèle réel)
        refs = [
            {"recording_id": "e1", "transcript_raw": "ab3ath 20 dinars l sarra", "region": "grand_tunis", "gender": "F", "condition": "calme"},
            {"recording_id": "e2", "transcript_raw": "khallas steg b khamsin dinar", "region": "sahel", "gender": "M", "condition": "bruit_rue"},
            {"recording_id": "e3", "transcript_raw": "qaddech 3andi flous", "region": "sfax", "gender": "F", "condition": "calme"},
        ]
        base_preds = [
            {"recording_id": "e1", "text": "ab3ath 20 dinars l sarra", "confidence": 0.9},
            {"recording_id": "e2", "text": "khallas steg b sittin dinar", "confidence": 0.8},
            {"recording_id": "e3", "text": "qaddech andi flous", "confidence": 0.7},
        ]
        ft_better = [
            {"recording_id": "e1", "text": "ab3ath 20 dinars l sarra", "confidence": 0.95},
            {"recording_id": "e2", "text": "khallas steg b khamsin dinar", "confidence": 0.92},
            {"recording_id": "e3", "text": "qaddech 3andi flous", "confidence": 0.91},
        ]
        ft_worse_amt = [
            {"recording_id": "e1", "text": "ab3ath 30 dinars l sarra", "confidence": 0.95},
            {"recording_id": "e2", "text": "khallas steg b sittin dinar", "confidence": 0.92},
            {"recording_id": "e3", "text": "qaddech 3andi flous", "confidence": 0.91},
        ]
        m_base = compute_metrics(refs, base_preds, api_dir=ML_DIR.parent / "api", bootstrap_iters=200)
        m_better = compute_metrics(refs, ft_better, api_dir=ML_DIR.parent / "api", bootstrap_iters=200)
        m_worse = compute_metrics(refs, ft_worse_amt, api_dir=ML_DIR.parent / "api", bootstrap_iters=200)

        self.assertEqual(m_base["n"], 3)
        self.assertEqual(m_base["amount_n"], 2)
        self.assertAlmostEqual(m_base["amount_error_rate"], 0.5)
        self.assertAlmostEqual(m_better["amount_error_rate"], 0.0)
        self.assertIn("MEILLEUR", verdict_comparison(m_base, m_better))
        self.assertIn("REJETÉ", verdict_comparison(m_base, m_worse))
        self.assertEqual(len(m_base["wer_ci95"]), 2)
        self.assertLessEqual(m_base["wer_ci95"][0], m_base["wer_ci95"][1])


if __name__ == "__main__":
    unittest.main(verbosity=2)
