#!/usr/bin/env python3
"""
Étude d'ablation (P3 / P4) : mesure le gain séparé de chaque technique
(modèle seul, + biais de vocabulaire, + correction contextuelle contacts, + consensus multi-STT)
à partir de fichiers de prédictions JSONL sur le jeu de validation ou de test figé.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from evaluate import compute_metrics


def main() -> None:
    ap = argparse.ArgumentParser(description="Ablation P3/P4 sur prédictions JSONL.")
    ap.add_argument("--ref-jsonl", type=Path, required=True)
    ap.add_argument("--variant", action="append", nargs=2, metavar=("NAME", "PREDS_JSONL"), required=True,
                    help="Ex: --variant base preds_base.jsonl --variant vocab preds_vocab.jsonl")
    ap.add_argument("--api-dir", type=Path, default=Path(__file__).resolve().parent.parent / "api")
    args = ap.parse_args()

    refs = [json.loads(l) for l in args.ref_jsonl.read_text(encoding="utf-8").splitlines() if l.strip()]
    results: dict[str, Any] = {}
    for name, pred_path in args.variant:
        preds = [json.loads(l) for l in Path(pred_path).read_text(encoding="utf-8").splitlines() if l.strip()]
        results[name] = compute_metrics(refs, preds, api_dir=args.api_dir)
    print(json.dumps(results, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
