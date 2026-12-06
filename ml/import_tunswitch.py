#!/usr/bin/env python3
"""
Import du corpus TunSwitch (Zenodo 8370566, licence CC-BY-4.0) dans le pipeline CreDo.

Ce script NE TÉLÉCHARGE RIEN : il lit les ZIP déjà téléchargés depuis la page officielle
https://zenodo.org/records/8370566 et les place dans le format attendu par prepare_data.py.

Règles appliquées (cohérentes avec ml/README.md et docs/datasets.md) :
- Intégrité : vérification MD5 des archives contre les sommes publiées par Zenodo.
- Sécurité : extraction protégée (aucun chemin absolu, aucun « .. », aucun lien), WAV et CSV uniquement.
- Splits officiels respectés (demande des auteurs) :
    * train TunSwitch        -> manifest_train.csv, source="external" (TOUJOURS en entraînement, jamais en val/test CreDo)
    * dev TunSwitch          -> benchmark_dev.jsonl  (évaluation externe, jamais entraîné)
    * test TunSwitch         -> benchmark_test.jsonl (évaluation externe, jamais entraîné)
  Le jeu de test CreDo (collecte propre) reste la seule référence pour décider d'un déploiement.
- Qualité audio : mêmes contrôles que prepare_data.inspect_wav (16 kHz mono PCM16, 0,5–30 s, non silencieux).
  Conversion vers 16 kHz mono PCM16 : flottant 16 kHz en stdlib ; stéréo, 44,1/48 kHz et WebM via PyAV
  (FFmpeg) s'il est installé. Chaque conversion est comptée dans le rapport ; sinon le fichier est rejeté.
- Attribution CC-BY : ATTRIBUTION.md est écrit à côté des données.

Exemple :
  python ml/import_tunswitch.py --zips-dir D:/datasets/tunswitch --out-dir ml/data/external/tunswitch
"""
from __future__ import annotations

import argparse
import array
import csv
import hashlib
import json
import re
import shutil
import struct
import sys
import wave
import zipfile
from collections import Counter
from pathlib import Path, PurePosixPath
from typing import Any, Iterable

ML_DIR = Path(__file__).resolve().parent
TARGET_SR = 16000
sys.path.insert(0, str(ML_DIR))
from prepare_data import inspect_wav, normalize_transcript  # noqa: E402

DATASET = "tunswitch"
LICENSE = "CC-BY-4.0"
SOURCE_URL = "https://zenodo.org/records/8370566"

# Sommes MD5 publiées sur Zenodo (API records/8370566, consultée le 2026-12-05).
KNOWN_ARCHIVES: dict[str, str] = {
    "TunSwitchCS.zip": "6bbb3c6014819d28c6cb08692d27a31e",
    "TunSwitchTO.zip": "dce80d1ee335c602ae38637828b87e9e",
    "test_wavs.zip": "7cdd5b100f2f1f4429b74a920ca338fa",
}
# weakly_labeled_tn.zip (16 Go, étiquettes faibles) est volontairement exclu : il relève du pseudo-étiquetage (augment.py).

ATTRIBUTION = f"""# Attribution — TunSwitch

Données : **TunSwitch: Code-Switched Tunisian Arabic Speech Dataset** — Salah Zaiem, Ahmed Amine Ben Abdallah et al.
Source : {SOURCE_URL} (DOI 10.5281/zenodo.8370566) — Licence : Creative Commons Attribution 4.0 International (CC-BY-4.0).
Modifications par CreDo : sélection des fichiers conformes (16 kHz mono PCM16, 0,5–30 s), normalisation des transcriptions
(ml/NORMALIZATION.md), réorganisation des fichiers. Aucun contenu n'a été ajouté.

Citation demandée par les auteurs :

    A. A. Ben Abdallah, A. Kabboudi, A. Kanoun, S. Zaiem, « Leveraging Data Collection and Unsupervised Learning for
    Code-switched Tunisian Arabic Automatic Speech Recognition », arXiv:2309.11327, 2023.

Cette attribution doit accompagner tout modèle distribué ou documenté qui a été entraîné avec ces données.
"""

ID_COLS = ("id", "utt_id", "utterance_id", "recording_id")
WAV_COLS = ("wav", "path", "wav_path", "file", "audio", "filename")
TEXT_COLS = ("wrd", "transcript", "text", "sentence", "transcription", "words")
SPK_COLS = ("spk_id", "speaker_id", "speaker", "spk", "client_id")


def md5sum(path: Path, chunk: int = 1 << 20) -> str:
    h = hashlib.md5()
    with open(path, "rb") as f:
        while block := f.read(chunk):
            h.update(block)
    return h.hexdigest()


def safe_member_path(name: str) -> PurePosixPath | None:
    """Refuse les chemins absolus, les lecteurs Windows et toute remontée « .. » (zip slip)."""
    norm = name.replace("\\", "/")
    p = PurePosixPath(norm)
    if not norm or norm.endswith("/") or p.is_absolute() or re.match(r"^[A-Za-z]:", norm):
        return None
    if any(part in ("..", "") for part in p.parts):
        return None
    return p


def extract_archive(zip_path: Path, dest: Path) -> dict[str, int]:
    """Extrait uniquement les .wav et .csv/.tsv, sans liens symboliques, dans dest/<nom de l'archive>/."""
    stats = Counter()
    root = (dest / zip_path.stem).resolve()
    with zipfile.ZipFile(zip_path) as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            rel = safe_member_path(info.filename)
            if rel is None:
                stats["rejected_unsafe_path"] += 1
                continue
            is_link = (info.external_attr >> 16) & 0o170000 == 0o120000
            if is_link:
                stats["rejected_symlink"] += 1
                continue
            if rel.suffix.lower() not in (".wav", ".csv", ".tsv"):
                stats["skipped_other_type"] += 1
                continue
            target = (root / Path(*rel.parts)).resolve()
            if root not in target.parents:
                stats["rejected_unsafe_path"] += 1
                continue
            if target.exists() and target.stat().st_size == info.file_size:
                stats["already_extracted"] += 1
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(info) as src, open(target, "wb") as dst:
                shutil.copyfileobj(src, dst)
            stats["extracted"] += 1
    return dict(stats)


WAVE_FORMAT_PCM, WAVE_FORMAT_IEEE_FLOAT, WAVE_FORMAT_EXTENSIBLE = 1, 3, 0xFFFE
FLOAT_SUBFORMAT = bytes.fromhex("0300000000001000800000aa00389b71")
PCM_SUBFORMAT_PREFIX = bytes([1, 0])


def read_wav_header(path: Path) -> dict[str, Any] | None:
    """Lit l'en-tête RIFF (fmt + position des données) sans dépendance externe."""
    with open(path, "rb") as f:
        head = f.read(12)
        if len(head) < 12 or head[:4] != b"RIFF" or head[8:12] != b"WAVE":
            return None
        fmt = None
        while True:
            ch = f.read(8)
            if len(ch) < 8:
                return None
            cid, size = ch[:4], struct.unpack("<I", ch[4:])[0]
            if cid == b"fmt ":
                body = f.read(size)
                tag, channels, rate, _, _, bits = struct.unpack("<HHIIHH", body[:16])
                if tag == WAVE_FORMAT_EXTENSIBLE and len(body) >= 40:
                    tag = WAVE_FORMAT_IEEE_FLOAT if body[24:40] == FLOAT_SUBFORMAT else (WAVE_FORMAT_PCM if body[24:26] == PCM_SUBFORMAT_PREFIX else tag)
                fmt = {"tag": tag, "channels": channels, "rate": rate, "bits": bits}
            elif cid == b"data":
                if fmt is None:
                    return None
                return {**fmt, "data_offset": f.tell(), "data_size": size}
            else:
                f.seek(size + (size & 1), 1)
            if fmt is not None and cid == b"fmt " and size & 1:
                f.seek(1, 1)


def float_wav_to_pcm16(src: Path, dst: Path, hdr: dict[str, Any]) -> None:
    """WAV flottant (32/64 bits) 16 kHz -> PCM16 mono 16 kHz. Aucun rééchantillonnage (refusé ailleurs si rate != 16 kHz)."""
    with open(src, "rb") as f:
        f.seek(hdr["data_offset"])
        raw = f.read(hdr["data_size"])
    samples = array.array("f" if hdr["bits"] == 32 else "d")
    raw = raw[: len(raw) - (len(raw) % samples.itemsize)]
    samples.frombytes(raw)
    if sys.byteorder != "little":
        samples.byteswap()
    ch = max(1, hdr["channels"])
    n = len(samples) // ch
    out = array.array("h", bytes(2 * n))
    for i in range(n):
        v = sum(samples[i * ch + c] for c in range(ch)) / ch if ch > 1 else samples[i]
        v = -1.0 if v < -1.0 else (1.0 if v > 1.0 else v)
        out[i] = int(round(v * 32767.0))
    if sys.byteorder != "little":
        out.byteswap()
    dst.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(dst), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(hdr["rate"])
        w.writeframes(out.tobytes())


def _have_decoder() -> bool:
    try:
        import av  # noqa: F401  (PyAV embarque FFmpeg)
        import numpy  # noqa: F401
        return True
    except ImportError:
        return False


HAVE_DECODER = _have_decoder()


def decode_to_pcm16_mono_16k(src: Path, dst: Path) -> None:
    """Décode n'importe quel conteneur lisible par FFmpeg (WAV, WebM/Opus…) -> PCM16 mono 16 kHz.
    Mixage stéréo -> mono et rééchantillonnage par libswresample (anti-repliement inclus)."""
    import av
    import numpy as np
    chunks = []
    with av.open(str(src)) as container:
        if not container.streams.audio:
            raise ValueError("no_audio_stream")
        stream = container.streams.audio[0]
        res = av.AudioResampler(format="s16", layout="mono", rate=TARGET_SR)
        for frame in container.decode(stream):
            for out in res.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in res.resample(None):  # vide le tampon du rééchantillonneur
            chunks.append(out.to_ndarray().reshape(-1))
    pcm = np.concatenate(chunks).astype("<i2") if chunks else np.zeros(0, dtype="<i2")
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(".part")
    with wave.open(str(tmp), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(TARGET_SR)
        w.writeframes(pcm.tobytes())
    tmp.replace(dst)


def _converted_path(wav: Path, converted_dir: Path) -> Path:
    return converted_dir / (hashlib.sha1(str(wav.resolve()).encode()).hexdigest()[:16] + "_" + wav.stem + ".wav")


def normalize_audio_file(wav: Path, converted_dir: Path) -> tuple[Path, str | None, str | None]:
    """Renvoie (fichier utilisable, motif de rejet éventuel, type de conversion éventuel).
    - PCM16 mono 16 kHz : utilisé tel quel.
    - Flottant mono/multi 16 kHz : converti sans dépendance (stdlib).
    - Tout le reste (stéréo, 44,1/48 kHz, WebM nommé .wav…) : décodé via PyAV si installé, sinon rejeté."""
    hdr = read_wav_header(wav)
    if hdr and hdr["tag"] == WAVE_FORMAT_PCM and (hdr["channels"], hdr["rate"], hdr["bits"]) == (1, TARGET_SR, 16):
        return wav, None, None
    if hdr and hdr["tag"] == WAVE_FORMAT_IEEE_FLOAT and hdr["bits"] in (32, 64) and hdr["rate"] == TARGET_SR:
        dst = _converted_path(wav, converted_dir)
        if not dst.exists():
            float_wav_to_pcm16(wav, dst, hdr)
        return dst, None, "float_to_pcm16"
    if HAVE_DECODER:
        dst = _converted_path(wav, converted_dir)
        if not dst.exists():
            try:
                decode_to_pcm16_mono_16k(wav, dst)
            except Exception:  # fichier corrompu / codec inconnu : compté, jamais silencieux
                return wav, "undecodable", None
        return dst, None, ("webm_decoded" if hdr is None else "resampled_or_downmixed")
    if hdr is None:
        return wav, "unreadable_wav", None
    if hdr["tag"] == WAVE_FORMAT_IEEE_FLOAT:
        return wav, "float_not_16khz", None
    if hdr["tag"] == WAVE_FORMAT_PCM:
        return wav, None, None  # inspect_wav donnera le motif précis (non mono, mauvais taux…)
    return wav, f"unsupported_wav_format_{hdr['tag']}", None


def pick(cols: dict[str, str], candidates: Iterable[str]) -> str | None:
    for c in candidates:
        if c in cols:
            return cols[c]
    return None


def split_of(table: Path, archive: str) -> str:
    n = table.stem.lower()
    if "test" in n or archive.lower().startswith("test"):
        return "test"
    if any(k in n for k in ("dev", "valid", "val")):
        return "dev"
    if "train" in n:
        return "train"
    return "unknown"


def read_table(path: Path) -> tuple[list[dict[str, str]], dict[str, str | None]]:
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    delim = "\t" if path.suffix.lower() == ".tsv" or text.split("\n", 1)[0].count("\t") > text.split("\n", 1)[0].count(",") else ","
    rows = list(csv.DictReader(text.splitlines(), delimiter=delim))
    if not rows:
        return [], {}
    cols = {k.strip().lower(): k for k in rows[0].keys() if k}
    mapping = {"id": pick(cols, ID_COLS), "wav": pick(cols, WAV_COLS), "text": pick(cols, TEXT_COLS), "spk": pick(cols, SPK_COLS)}
    return rows, mapping


def build_wav_index(root: Path) -> dict[str, list[Path]]:
    idx: dict[str, list[Path]] = {}
    for p in root.rglob("*.wav"):
        idx.setdefault(p.name.lower(), []).append(p)
    return idx


def _same_content(paths: list[Path]) -> bool:
    sizes = {p.stat().st_size for p in paths}
    if len(sizes) != 1:
        return False
    return len({hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}) == 1


def resolve_wav(raw: str, index: dict[str, list[Path]]) -> Path | None:
    """Les chemins des tables SpeechBrain sont « à adapter » : on retrouve le fichier par son nom.
    - « : » n'est pas autorisé dans les noms de fichiers : TunSwitchTO écrit « 11_15:19_g6j.wav » pour le fichier « 11_15_19_g6j.wav ».
    - Un même fichier peut figurer dans deux archives (test CS dans TunSwitchCS.zip et test_wavs.zip) : accepté s'il est identique."""
    raw = (raw or "").replace("\\", "/").strip()
    if not raw:
        return None
    name = PurePosixPath(raw).name.lower()
    if not name.endswith(".wav"):
        name += ".wav"
    hits = index.get(name) or index.get(name.replace(":", "_"), [])
    if len(hits) == 1:
        return hits[0]
    if len(hits) > 1:
        tail = "/".join(PurePosixPath(raw).parts[-2:]).lower()
        narrowed = [h for h in hits if h.as_posix().lower().endswith(tail)]
        if len(narrowed) == 1:
            return narrowed[0]
        if _same_content(hits):
            return sorted(hits)[0]
    return None


def import_tunswitch(zips_dir: Path, out_dir: Path, verify_md5: bool = True, archives: Iterable[str] | None = None) -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    raw_dir = out_dir / "raw"
    report: dict[str, Any] = {"dataset": DATASET, "license": LICENSE, "source_url": SOURCE_URL, "archives": {}, "splits": {},
                              "rejected": Counter(), "conversions": Counter(), "tables": []}

    wanted = list(archives) if archives else list(KNOWN_ARCHIVES)
    found = []
    for name in wanted:
        if name not in KNOWN_ARCHIVES:
            raise SystemExit(f"Archive inconnue : {name} (attendues : {', '.join(KNOWN_ARCHIVES)})")
        zp = zips_dir / name
        if not zp.exists():
            report["archives"][name] = {"status": "missing"}
            continue
        if verify_md5:
            got = md5sum(zp)
            if got != KNOWN_ARCHIVES[name]:
                raise SystemExit(f"MD5 invalide pour {name} : {got} (attendu {KNOWN_ARCHIVES[name]}). Archive corrompue ou modifiée.")
        report["archives"][name] = {"status": "ok", "md5_verified": verify_md5, **extract_archive(zp, raw_dir)}
        found.append(name)
    if not found:
        raise SystemExit(f"Aucune archive TunSwitch trouvée dans {zips_dir}. Télécharge-les depuis {SOURCE_URL}.")

    index = build_wav_index(raw_dir)
    rows_by_split: dict[str, list[dict[str, Any]]] = {"train": [], "dev": [], "test": []}
    seen_ids: set[str] = set()
    seen_hashes: set[str] = set()
    missing_speaker = 0

    for name in found:
        arch_root = raw_dir / Path(name).stem
        for table in sorted(list(arch_root.rglob("*.csv")) + list(arch_root.rglob("*.tsv"))):
            rows, m = read_table(table)
            split = split_of(table, name)
            report["tables"].append({"archive": name, "table": table.relative_to(raw_dir).as_posix(), "split": split,
                                     "rows": len(rows), "columns": m})
            if not rows or not m.get("wav") or not m.get("text"):
                report["rejected"]["table_without_wav_or_text_column"] += len(rows)
                continue
            if split == "unknown":
                report["rejected"]["table_split_unknown"] += len(rows)
                continue
            subset = "TO" if "TO" in name else ("CS" if "CS" in name else "test")
            for r in rows:
                text = (r.get(m["text"]) or "").strip()
                wav = resolve_wav(r.get(m["wav"]) or "", index)
                base_id = (r.get(m["id"]) if m.get("id") else None) or PurePosixPath((r.get(m["wav"]) or "").replace("\\", "/")).stem
                base_id = re.sub(r"\.wav$", "", base_id.strip(), flags=re.I).replace(":", "_")
                rec_id = f"{DATASET}:{subset}:{base_id}"
                if not text:
                    report["rejected"]["empty_transcript"] += 1
                    continue
                if wav is None:
                    report["rejected"]["wav_not_found_or_ambiguous"] += 1
                    continue
                if rec_id in seen_ids:
                    report["rejected"]["duplicate_id"] += 1
                    continue
                wav, bad, conv = normalize_audio_file(wav, out_dir / "converted")
                if bad:
                    report["rejected"][f"audio_{bad}"] += 1
                    continue
                if conv:
                    report["conversions"][conv] += 1
                try:
                    meta = inspect_wav(wav)
                except (ValueError, wave.Error, EOFError) as e:
                    reason = str(e).split("(")[0].split(":")[0].strip().lower().replace(" ", "_")
                    report["rejected"][f"audio_{reason}"] += 1
                    continue
                if meta["audio_sha256"] in seen_hashes:
                    report["rejected"]["duplicate_audio"] += 1
                    continue
                norm = normalize_transcript(text)
                if not norm:
                    report["rejected"]["empty_after_normalization"] += 1
                    continue
                spk = (r.get(m["spk"]) or "").strip() if m.get("spk") else ""
                if not spk:
                    missing_speaker += 1
                    spk = f"unknown:{rec_id}"
                seen_ids.add(rec_id)
                seen_hashes.add(meta["audio_sha256"])
                rows_by_split[split].append({
                    "recording_id": rec_id,
                    "speaker_id": f"{DATASET}:{spk}",
                    "wav_path": str(wav.resolve()),
                    "transcript": text,
                    "transcript_raw": text,
                    "transcript_norm": norm,
                    "source": "external",
                    "dataset": DATASET,
                    "subset": subset,
                    "license": LICENSE,
                    "split_origin": split,
                    "condition": "inconnu",
                    "region": "inconnu",
                    "gender": "inconnu",
                    **meta,
                })

    # Une phrase identique à une phrase du dev/test officiel est retirée du train (le banc d'essai reste propre).
    held_out = {r["transcript_norm"] for r in rows_by_split["dev"] + rows_by_split["test"]}
    kept = [r for r in rows_by_split["train"] if r["transcript_norm"] not in held_out]
    if len(kept) != len(rows_by_split["train"]):
        report["rejected"]["train_text_identical_to_dev_or_test"] += len(rows_by_split["train"]) - len(kept)
        rows_by_split["train"] = kept

    # Train -> manifeste pour prepare_data.py (source "external" : entraînement uniquement)
    manifest = out_dir / "manifest_train.csv"
    fields = ["recording_id", "speaker_id", "wav_path", "transcript", "source", "dataset", "subset", "license", "split_origin"]
    with open(manifest, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows_by_split["train"])
    # Même train au format JSONL de prepare_data.py : permet un pré-entraînement TunSwitch seul
    # (train officiel + dev officiel pour l'early stopping) avant que la collecte CreDo n'existe.
    with open(out_dir / "train.jsonl", "w", encoding="utf-8") as f:
        for item in rows_by_split["train"]:
            f.write(json.dumps(item, ensure_ascii=False) + "\n")
    # Dev / test officiels -> bancs d'essai externes (jamais d'entraînement)
    for split in ("dev", "test"):
        with open(out_dir / f"benchmark_{split}.jsonl", "w", encoding="utf-8") as f:
            for item in rows_by_split[split]:
                f.write(json.dumps(item, ensure_ascii=False) + "\n")

    # Garde-fou : aucun audio ni aucune phrase du test officiel dans le train importé.
    train_hashes = {r["audio_sha256"] for r in rows_by_split["train"]}
    train_texts = {r["transcript_norm"] for r in rows_by_split["train"]}
    leaks = {
        "audio_test_in_train": sum(1 for r in rows_by_split["test"] if r["audio_sha256"] in train_hashes),
        "text_test_in_train": sum(1 for r in rows_by_split["test"] if r["transcript_norm"] in train_texts),
    }

    for split, rows in rows_by_split.items():
        report["splits"][split] = {
            "count": len(rows),
            "hours": round(sum(r["duration_sec"] for r in rows) / 3600.0, 3),
            "speakers": len({r["speaker_id"] for r in rows}),
            "by_subset": dict(Counter(r["subset"] for r in rows)),
        }
    report["rows_without_speaker_id"] = missing_speaker
    report["test_overlap_with_train"] = leaks
    report["rejected"] = dict(report["rejected"])
    report["conversions"] = dict(report["conversions"])
    (out_dir / "import_report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    (out_dir / "ATTRIBUTION.md").write_text(ATTRIBUTION, encoding="utf-8")
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description="Importe TunSwitch (CC-BY-4.0) depuis des ZIP déjà téléchargés.")
    ap.add_argument("--zips-dir", type=Path, required=True, help="Dossier contenant TunSwitchCS.zip, TunSwitchTO.zip, test_wavs.zip")
    ap.add_argument("--out-dir", type=Path, default=Path("ml/data/external/tunswitch"))
    ap.add_argument("--archives", nargs="*", default=None, help="Sous-ensemble d'archives à importer")
    ap.add_argument("--skip-md5", action="store_true", help="Ne pas vérifier les sommes MD5 (déconseillé)")
    args = ap.parse_args()
    rep = import_tunswitch(args.zips_dir, args.out_dir, verify_md5=not args.skip_md5, archives=args.archives)
    print(json.dumps({k: rep[k] for k in ("archives", "splits", "rejected", "rows_without_speaker_id", "test_overlap_with_train")},
                     indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
