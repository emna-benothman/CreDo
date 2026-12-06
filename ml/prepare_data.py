#!/usr/bin/env python3
"""
Pipeline de préparation et contrôle qualité / anti-fuite pour CreDo STT (B4).
- Normalisation canonique alignée sur ml/NORMALIZATION.md et api/src/domain/amounts.ts
- Vérifications audio : WAV 16 kHz mono PCM16, durée [0.5 s, 30 s], non-silence, pas de saturation excessive
- Séparation 80/10/10 PAR LOCUTEUR (aucun locuteur dans deux sous-ensembles)
- Contrôle anti-fuite (R2) : aucun locuteur partagé, aucun doublon ou quasi-doublon entre train et test/val,
  et aucune donnée synthétique/augmentée/pseudo-étiquetée dans validation ou test.
"""
from __future__ import annotations

import argparse
import array
import csv
import difflib
import hashlib
import json
import math
import os
import random
import re
import sys
import unicodedata
import wave
from pathlib import Path
from typing import Any

AR_DIACRITICS = re.compile(r"[\u064B-\u065F\u0670\u0640]")
HINDU_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")

CANONICAL_MAP: dict[str, str] = {
    "wahd": "wahed",
    "wa7ed": "wahed",
    "zouj": "zouz",
    "tleta": "thletha",
    "tlata": "thletha",
    "thlatha": "thletha",
    "tlet": "thletha",
    "thlet": "thletha",
    "tlat": "thletha",
    "arbaa": "arba3a",
    "5amsa": "khamsa",
    "setta": "sitta",
    "sabaa": "sab3a",
    "tmanya": "thmanya",
    "tis3a": "tes3a",
    "tesaa": "tes3a",
    "ashra": "achra",
    "3achra": "achra",
    "hdech": "hdhech",
    "tnach": "tnech",
    "tlatach": "thlatach",
    "khamestach": "khamstach",
    "achrin": "3echrin",
    "ashrin": "3echrin",
    "tlatin": "thlathin",
    "thalathin": "thlathin",
    "arbain": "arba3in",
    "tmanin": "thmanin",
    "tis3in": "tes3in",
    "mia": "miya",
    "miyya": "miya",
    "mitin": "mitine",
    "elf": "alf",
    "alef": "alf",
    "wa": "w",
    "we": "w",
    "dinnar": "dinar",
    "dinars": "dinar",
    "millim": "millime",
    "millimes": "millime",
}


def normalize_transcript(text: str) -> str:
    s = unicodedata.normalize("NFKC", text or "").translate(HINDU_DIGITS)
    s = AR_DIACRITICS.sub("", s)
    s = re.sub(r"[أإآ]", "ا", s)
    # Strip French combining marks only on Latin letters
    decomposed = unicodedata.normalize("NFD", s)
    s = "".join(ch for ch in decomposed if not (unicodedata.category(ch) == "Mn" and ord(ch) < 0x0600))
    s = unicodedata.normalize("NFC", s).lower()
    # Keep decimal dot/comma only inside numbers
    s = re.sub(r"(?<!\d)[.,]|[.,](?!\d)", " ", s)
    s = re.sub(r"[^\w\s.,\u0600-\u06FF]", " ", s)
    tokens = [CANONICAL_MAP.get(tok, tok) for tok in s.split()]
    return " ".join(tokens).strip()


def inspect_wav(wav_path: Path, min_dur: float = 0.5, max_dur: float = 30.0) -> dict[str, Any]:
    if not wav_path.exists():
        raise ValueError(f"Fichier audio introuvable: {wav_path}")
    with wave.open(str(wav_path), "rb") as w:
        channels = w.getnchannels()
        sampwidth = w.getsampwidth()
        framerate = w.getframerate()
        nframes = w.getnframes()
        raw = w.readframes(nframes)
    if channels != 1:
        raise ValueError(f"Audio non mono ({channels} canaux): {wav_path}")
    if framerate != 16000:
        raise ValueError(f"Fréquence != 16000 Hz ({framerate} Hz): {wav_path}")
    if sampwidth != 2:
        raise ValueError(f"Format != PCM 16-bit ({sampwidth * 8} bits): {wav_path}")
    duration = nframes / float(framerate)
    if duration < min_dur or duration > max_dur:
        raise ValueError(f"Durée hors plage [{min_dur}, {max_dur}]s ({duration:.2f}s): {wav_path}")

    samples = array.array("h")
    samples.frombytes(raw)
    if sys.byteorder != "little":
        samples.byteswap()
    if not samples:
        raise ValueError(f"Audio vide: {wav_path}")
    sq_sum = sum(float(x) * float(x) for x in samples)
    rms = math.sqrt(sq_sum / len(samples)) / 32768.0
    if rms < 0.001:
        raise ValueError(f"Audio silencieux (RMS={rms:.6f}): {wav_path}")
    clipped = sum(1 for x in samples if abs(x) >= 32760) / len(samples)
    if clipped > 0.05:
        raise ValueError(f"Audio saturé ({clipped:.1%}): {wav_path}")

    audio_hash = hashlib.sha256(raw).hexdigest()
    return {"duration_sec": round(duration, 3), "rms": round(rms, 5), "audio_sha256": audio_hash}


def similarity(a: str, b: str) -> float:
    if a == b:
        return 1.0
    if not a or not b:
        return 0.0
    return difflib.SequenceMatcher(None, a, b).ratio()


def split_by_speaker(
    rows: list[dict[str, Any]],
    seed: int = 42,
    train_ratio: float = 0.8,
    val_ratio: float = 0.1,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    real_rows = [r for r in rows if r.get("source", "real") == "real"]
    non_real_rows = [r for r in rows if r.get("source", "real") != "real"]

    speakers = sorted({r["speaker_id"] for r in real_rows})
    if len(speakers) < 3:
        raise ValueError(f"Au moins 3 locuteurs réels requis pour un split 80/10/10 par locuteur (trouvés: {len(speakers)})")

    rng = random.Random(seed)
    rng.shuffle(speakers)

    n_total = len(speakers)
    n_test = max(1, round(n_total * (1.0 - train_ratio - val_ratio)))
    n_val = max(1, round(n_total * val_ratio))
    n_train = n_total - n_val - n_test
    if n_train < 1:
        raise ValueError("Pas assez de locuteurs pour conserver >= 1 locuteur en train, val et test")

    train_spk = set(speakers[:n_train])
    val_spk = set(speakers[n_train : n_train + n_val])
    test_spk = set(speakers[n_train + n_val :])

    train = [r for r in real_rows if r["speaker_id"] in train_spk] + non_real_rows
    val = [r for r in real_rows if r["speaker_id"] in val_spk]
    test = [r for r in real_rows if r["speaker_id"] in test_spk]
    return train, val, test


def check_leakage(
    train: list[dict[str, Any]],
    val: list[dict[str, Any]],
    test: list[dict[str, Any]],
    near_dup_threshold: float = 0.90,
) -> list[str]:
    errors: list[str] = []

    for split_name, subset in [("val", val), ("test", test)]:
        bad_src = [r["recording_id"] for r in subset if r.get("source", "real") != "real"]
        if bad_src:
            errors.append(f"Fuite source non-réelle dans {split_name}: {bad_src[:5]}")

    train_spk = {r["speaker_id"] for r in train}
    val_spk = {r["speaker_id"] for r in val}
    test_spk = {r["speaker_id"] for r in test}
    if train_spk & val_spk:
        errors.append(f"Fuite locuteur train/val: {sorted(train_spk & val_spk)}")
    if train_spk & test_spk:
        errors.append(f"Fuite locuteur train/test: {sorted(train_spk & test_spk)}")
    if val_spk & test_spk:
        errors.append(f"Fuite locuteur val/test: {sorted(val_spk & test_spk)}")

    train_hashes = {r["audio_sha256"] for r in train}
    for split_name, subset in [("val", val), ("test", test)]:
        overlap_h = train_hashes & {r["audio_sha256"] for r in subset}
        if overlap_h:
            errors.append(f"Fuite hash audio identique train/{split_name}: {len(overlap_h)} fichier(s)")

    train_texts = [r["transcript_norm"] for r in train]
    val_texts = [r["transcript_norm"] for r in val]
    for split_name, subset in [("val", val), ("test", test)]:
        other_texts = train_texts if split_name == "val" else (train_texts + val_texts)
        other_set = set(other_texts)
        for r in subset:
            t = r["transcript_norm"]
            if t in other_set:
                errors.append(f"Fuite phrase identique dans {split_name} ({r['recording_id']}): '{t}'")
                continue
            if len(t) < 8:
                continue
            for ot in other_texts:
                # Bornes supérieures exactes du ratio difflib (2*min/(la+lb), puis quick_ratio) avant le calcul complet :
                # indispensable quand le train contient des dizaines de milliers de phrases externes.
                if 2.0 * min(len(t), len(ot)) / (len(t) + len(ot)) < near_dup_threshold:
                    continue
                sm = difflib.SequenceMatcher(None, t, ot)
                if sm.quick_ratio() < near_dup_threshold:
                    continue
                if similarity(t, ot) >= near_dup_threshold:
                    errors.append(f"Quasi-doublon ({similarity(t, ot):.2f}) dans {split_name}: '{t}' ~ '{ot}'")
                    break
    return errors


def _iter_manifest_rows(manifests: list[Path]):
    for manifest_csv in manifests:
        with open(manifest_csv, newline="", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                yield manifest_csv.parent, row


def prepare_dataset(
    manifest_csv: Path | list[Path],
    out_dir: Path,
    seed: int = 42,
    near_dup_threshold: float = 0.90,
) -> dict[str, Any]:
    """Accepte un ou plusieurs manifestes (ex. collecte CreDo + ml/data/external/tunswitch/manifest_train.csv).
    Les lignes source != "real" (external, synthetic, pseudo, augmented) vont TOUJOURS en train."""
    manifests = manifest_csv if isinstance(manifest_csv, list) else [manifest_csv]
    rows: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    seen_hashes: set[str] = set()

    for base_dir, row in _iter_manifest_rows(manifests):
        rec_id = (row.get("recording_id") or "").strip()
        spk_id = (row.get("speaker_id") or "").strip()
        wav_rel = (row.get("wav_path") or row.get("wav_filename") or "").strip()
        raw_text = (row.get("transcript") or row.get("transcript_romanized") or "").strip()
        source = (row.get("source") or "real").strip() or "real"
        if not rec_id or not spk_id or not wav_rel or not raw_text:
            raise ValueError(f"Champ obligatoire manquant dans manifeste: {row}")
        if rec_id in seen_ids:
            raise ValueError(f"Doublon recording_id: {rec_id}")
        seen_ids.add(rec_id)

        wav_path = Path(wav_rel) if Path(wav_rel).is_absolute() else (base_dir / wav_rel)
        audio_meta = inspect_wav(wav_path)
        if audio_meta["audio_sha256"] in seen_hashes:
            raise ValueError(f"Doublon audio SHA-256 détecté pour {rec_id} ({wav_path})")
        seen_hashes.add(audio_meta["audio_sha256"])

        norm_text = normalize_transcript(raw_text)
        if not norm_text:
            raise ValueError(f"Transcription vide après normalisation pour {rec_id}")

        rows.append({
            **row,
            "recording_id": rec_id,
            "speaker_id": spk_id,
            "wav_path": str(wav_path.resolve()),
            "transcript_raw": raw_text,
            "transcript_norm": norm_text,
            "source": source,
            **audio_meta,
        })

    train, val, test = split_by_speaker(rows, seed=seed)
    leak_errors = check_leakage(train, val, test, near_dup_threshold=near_dup_threshold)
    if leak_errors:
        raise ValueError("Contrôle anti-fuite échoué:\n - " + "\n - ".join(leak_errors))

    out_dir.mkdir(parents=True, exist_ok=True)
    summary: dict[str, Any] = {"splits": {}}
    for name, subset in [("train", train), ("val", val), ("test", test)]:
        jsonl_path = out_dir / f"{name}.jsonl"
        with open(jsonl_path, "w", encoding="utf-8") as out_f:
            for item in subset:
                out_f.write(json.dumps(item, ensure_ascii=False) + "\n")
        dur_h = sum(x["duration_sec"] for x in subset) / 3600.0
        summary["splits"][name] = {
            "count": len(subset),
            "speakers": len({x["speaker_id"] for x in subset}),
            "duration_hours": round(dur_h, 4),
            "sources": {s: sum(1 for x in subset if x["source"] == s) for s in sorted({x["source"] for x in subset})},
        }
    (out_dir / "summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
    return summary


def main() -> None:
    ap = argparse.ArgumentParser(description="Prépare les splits train/val/test pour Whisper STT.")
    ap.add_argument("--manifest", type=Path, required=True, nargs="+", help="CSV d'entrée (un ou plusieurs)")
    ap.add_argument("--out-dir", type=Path, required=True, help="Dossier de sortie JSONL")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--near-dup-threshold", type=float, default=0.90)
    args = ap.parse_args()
    summary = prepare_dataset(list(args.manifest), args.out_dir, seed=args.seed, near_dup_threshold=args.near_dup_threshold)
    print(json.dumps(summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
