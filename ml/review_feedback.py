#!/usr/bin/env python3
"""
Script de revue et d'export des retours actifs (P7).
Lit un fichier feedback.jsonl (issu de POST /voice/feedback), applique la normalisation,
rejette tout contenu contenant un numéro de téléphone (8+ chiffres), et exporte un CSV prêt pour B4.
"""
from __future__ import annotations

import argparse
import csv
import json
import re
from pathlib import Path

from prepare_data import normalize_transcript

PHONE_RE = re.compile(r"\b\d{8,}\b")


def review_feedback(in_jsonl: Path, out_csv: Path) -> dict[str, int]:
    rows = [json.loads(l) for l in in_jsonl.read_text(encoding="utf-8").splitlines() if l.strip()]
    kept = []
    dropped_pii = 0
    for idx, r in enumerate(rows):
        text = r.get("correctedTranscript") or r.get("transcript") or ""
        if PHONE_RE.search(text):
            dropped_pii += 1
            continue
        norm = normalize_transcript(text)
        if not norm:
            continue
        kept.append({
            "recording_id": f"fb_{idx+1:05d}",
            "speaker_id": r["speakerAnon"],
            "transcript": norm,
            "reason": r.get("reason", ""),
            "confidence": r.get("confidence", ""),
            "at": r.get("at", ""),
        })
    out_csv.parent.mkdir(parents=True, exist_ok=True)
    with open(out_csv, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["recording_id", "speaker_id", "transcript", "reason", "confidence", "at"])
        w.writeheader()
        w.writerows(kept)
    return {"total": len(rows), "kept": len(kept), "dropped_pii": dropped_pii}


def main() -> None:
    ap = argparse.ArgumentParser(description="Exporte et filtre les retours /voice/feedback.")
    ap.add_argument("--in-jsonl", type=Path, required=True)
    ap.add_argument("--out-csv", type=Path, required=True)
    args = ap.parse_args()
    print(json.dumps(review_feedback(args.in_jsonl, args.out_csv), indent=2))


if __name__ == "__main__":
    main()
