#!/usr/bin/env python3
"""
Curriculum learning & Hard-negative mining (P2) pour CreDo STT.
- Stage 1 : phrases courtes, calmes, contenant montants/commandes.
- Stage 2 : tout le jeu d'entraînement (parole libre, bruitée, augmentée).
- Hard-negative mining : après évaluation sur validation/train (JAMAIS sur test),
  sur-échantillonne les 10 % d'exemples les plus mal transcrits au cycle suivant.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any


def build_curriculum_stages(train_jsonl: Path, out_dir: Path, stage1_max_dur: float = 6.0) -> dict[str, Any]:
    rows = [json.loads(l) for l in train_jsonl.read_text(encoding="utf-8").splitlines() if l.strip()]
    stage1 = [
        r for r in rows
        if float(r.get("duration_sec", 0.0)) <= stage1_max_dur
        and r.get("condition", "calme") == "calme"
        and r.get("mode", "read") != "free"
    ]
    if not stage1:
        # Fallback si aucune métadonnée condition/mode : phrases courtes non-augmentées d'abord
        stage1 = [r for r in rows if float(r.get("duration_sec", 0.0)) <= stage1_max_dur and r.get("source") == "real"]
    stage2 = rows

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "train_stage1.jsonl").write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in stage1) + ("\n" if stage1 else ""), encoding="utf-8")
    (out_dir / "train_stage2.jsonl").write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in stage2) + ("\n" if stage2 else ""), encoding="utf-8")
    return {"stage1_count": len(stage1), "stage2_count": len(stage2)}


def mine_hard_negatives(
    eval_details_jsonl: Path,
    train_jsonl: Path,
    out_jsonl: Path,
    top_pct: float = 0.10,
    oversample_factor: int = 3,
) -> dict[str, Any]:
    """
    Sélectionne les `top_pct` (10 %) pires exemples (erreur montant prioritaire, puis WER)
    et les duplique `oversample_factor` fois dans `out_jsonl`.
    Refuse toute utilisation du jeu de test (R1).
    """
    if "test" in eval_details_jsonl.name.lower():
        raise ValueError("INTERDIT (R1) : le hard-negative mining ne doit JAMAIS lire le jeu de test.")

    details = [json.loads(l) for l in eval_details_jsonl.read_text(encoding="utf-8").splitlines() if l.strip()]
    scored = sorted(
        details,
        key=lambda d: (1 if d.get("amount_error") else 0, float(d.get("wer", 0.0))),
        reverse=True,
    )
    k = max(1, math.ceil(len(scored) * top_pct)) if scored else 0
    hard_ids = {d["recording_id"] for d in scored[:k] if float(d.get("wer", 0.0)) > 0 or d.get("amount_error")}

    train_rows = [json.loads(l) for l in train_jsonl.read_text(encoding="utf-8").splitlines() if l.strip()]
    out_rows = list(train_rows)
    added = 0
    for r in train_rows:
        if r["recording_id"] in hard_ids:
            for c in range(oversample_factor - 1):
                out_rows.append({**r, "recording_id": f"{r['recording_id']}_hn{c+1}", "hard_negative": True})
                added += 1

    out_jsonl.parent.mkdir(parents=True, exist_ok=True)
    out_jsonl.write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in out_rows) + "\n", encoding="utf-8")
    return {"hard_ids_count": len(hard_ids), "oversampled_added": added, "total_out": len(out_rows)}
