#!/usr/bin/env python3
"""
Évaluation honnête Whisper base vs fine-tuné sur le MÊME jeu de test figé.
Métriques :
- WER global + IC 95 % bootstrap (avec taille d'échantillon N)
- WER par région, genre, condition de bruit
- Taux d'erreur sur les MONTANTS (via parseAmount de api/src/domain/amounts.ts) + IC 95 %
- Taux d'erreur sur les NOMS de contacts
- Intention & taux de redemande (si présents)
- 20 pires erreurs
- Verdict honnête (bloque le déploiement si le taux d'erreur sur les montants augmente)
"""
from __future__ import annotations

import argparse
import json
import random
import shutil
import subprocess
from collections import defaultdict
from pathlib import Path
from typing import Any

from prepare_data import normalize_transcript

DEFAULT_CONTACTS = ["sarra", "ahmed", "ben salah", "trabelsi", "yasmine", "mehdi", "fatma", "ines", "nour", "karim", "sami", "youssef"]


def word_edit_distance(ref_words: list[str], hyp_words: list[str]) -> int:
    m, n = len(ref_words), len(hyp_words)
    dp = list(range(n + 1))
    for i in range(1, m + 1):
        prev = dp[0]
        dp[0] = i
        for j in range(1, n + 1):
            cur = dp[j]
            cost = 0 if ref_words[i - 1] == hyp_words[j - 1] else 1
            dp[j] = min(dp[j] + 1, dp[j - 1] + 1, prev + cost)
            prev = cur
    return dp[n]


def batch_parse_amounts(texts: list[str], api_dir: Path | None) -> list[dict[str, Any]]:
    npx_bin = shutil.which("npx")
    if api_dir and npx_bin and (api_dir / "src/domain/amounts.ts").exists() and texts:
        script = (
            "import { parseAmount } from './src/domain/amounts.ts';"
            "const xs = JSON.parse(process.argv[1]);"
            "console.log(JSON.stringify(xs.map(t => parseAmount(t))));"
        )
        proc = subprocess.run(
            [npx_bin, "tsx", "-e", script, json.dumps(texts)],
            cwd=str(api_dir), capture_output=True, text=True, check=False,
        )
        if proc.returncode == 0:
            return json.loads(proc.stdout)
    return [{"status": "unavailable"} for _ in texts]


def bootstrap_ci(values: list[tuple[float, float]], iters: int = 1000, seed: int = 42) -> tuple[float, float]:
    """values = liste de (numérateur, dénominateur) par exemple ; retourne IC 95 % du ratio."""
    if not values:
        return (0.0, 0.0)
    rng = random.Random(seed)
    n = len(values)
    stats: list[float] = []
    for _ in range(iters):
        num = 0.0
        den = 0.0
        for _ in range(n):
            a, b = values[rng.randrange(n)]
            num += a
            den += b
        stats.append(num / den if den > 0 else 0.0)
    stats.sort()
    return (round(stats[int(0.025 * iters)], 4), round(stats[min(iters - 1, int(0.975 * iters))], 4))


def compute_metrics(
    refs: list[dict[str, Any]],
    preds: list[dict[str, Any]],
    api_dir: Path | None = None,
    contacts: list[str] = DEFAULT_CONTACTS,
    bootstrap_iters: int = 1000,
    seed: int = 42,
) -> dict[str, Any]:
    pred_map = {p["recording_id"]: p for p in preds}
    paired = [(r, pred_map.get(r["recording_id"], {"recording_id": r["recording_id"], "text": ""})) for r in refs]

    ref_texts = [normalize_transcript(r.get("transcript_raw") or r.get("transcript_norm") or r.get("transcript", "")) for r, _ in paired]
    hyp_texts = [normalize_transcript(p.get("text", "")) for _, p in paired]

    all_parsed = batch_parse_amounts(ref_texts + hyp_texts, api_dir)
    ref_amounts = all_parsed[: len(paired)]
    hyp_amounts = all_parsed[len(paired) :]

    wer_pairs: list[tuple[float, float]] = []
    amt_pairs: list[tuple[float, float]] = []
    name_pairs: list[tuple[float, float]] = []
    by_region: dict[str, list[tuple[float, float]]] = defaultdict(list)
    by_gender: dict[str, list[tuple[float, float]]] = defaultdict(list)
    by_cond: dict[str, list[tuple[float, float]]] = defaultdict(list)

    intent_total = 0
    intent_ok = 0
    redemande_count = 0
    details: list[dict[str, Any]] = []

    for idx, (r, p) in enumerate(paired):
        rt = ref_texts[idx]
        ht = hyp_texts[idx]
        rw = rt.split()
        hw = ht.split()
        edits = word_edit_distance(rw, hw)
        w_den = max(1, len(rw))
        wer_i = edits / float(w_den)
        wer_pairs.append((float(edits), float(w_den)))

        by_region[r.get("region", "inconnu")].append((float(edits), float(w_den)))
        by_gender[r.get("gender", "inconnu")].append((float(edits), float(w_den)))
        by_cond[r.get("condition", "inconnu")].append((float(edits), float(w_den)))

        ra = ref_amounts[idx]
        ha = hyp_amounts[idx]
        has_ref_amt = ra.get("status") in ("ok", "ambiguous")
        amt_err = False
        if has_ref_amt:
            amt_err = ra != ha
            amt_pairs.append((1.0 if amt_err else 0.0, 1.0))

        # Contact/nom error
        present_names = [c for c in contacts if c in rt]
        if present_names:
            name_err = any(c not in ht for c in present_names)
            name_pairs.append((1.0 if name_err else 0.0, 1.0))

        # Taux de redemande simulé (confiance faible ou montant ambigu)
        conf = p.get("confidence")
        if (conf is not None and float(conf) < 0.55) or ha.get("status") == "ambiguous":
            redemande_count += 1

        if r.get("intention") and p.get("intent"):
            intent_total += 1
            if r["intention"] == p["intent"]:
                intent_ok += 1

        details.append({
            "recording_id": r["recording_id"],
            "ref": rt,
            "hyp": ht,
            "wer": round(wer_i, 4),
            "ref_amount": ra,
            "hyp_amount": ha,
            "amount_error": amt_err,
            "region": r.get("region", "inconnu"),
            "gender": r.get("gender", "inconnu"),
            "condition": r.get("condition", "inconnu"),
        })

    def rate(pairs: list[tuple[float, float]]) -> float:
        den = sum(b for _, b in pairs)
        return round(sum(a for a, _ in pairs) / den, 4) if den > 0 else 0.0

    def group_table(g: dict[str, list[tuple[float, float]]]) -> dict[str, Any]:
        return {k: {"n": len(v), "wer": rate(v)} for k, v in sorted(g.items())}

    worst20 = sorted(details, key=lambda d: (1 if d["amount_error"] else 0, d["wer"]), reverse=True)[:20]

    return {
        "n": len(paired),
        "wer": rate(wer_pairs),
        "wer_ci95": list(bootstrap_ci(wer_pairs, bootstrap_iters, seed)),
        "amount_n": len(amt_pairs),
        "amount_error_rate": rate(amt_pairs),
        "amount_error_ci95": list(bootstrap_ci(amt_pairs, bootstrap_iters, seed)),
        "name_n": len(name_pairs),
        "name_error_rate": rate(name_pairs),
        "redemande_rate": round(redemande_count / len(paired), 4) if paired else 0.0,
        "intent_n": intent_total,
        "intent_accuracy": round(intent_ok / intent_total, 4) if intent_total else None,
        "by_region": group_table(by_region),
        "by_gender": group_table(by_gender),
        "by_condition": group_table(by_cond),
        "worst_20": worst20,
        "details": details,
    }


def verdict_comparison(base: dict[str, Any], ft: dict[str, Any]) -> str:
    if ft["amount_error_rate"] > base["amount_error_rate"]:
        return "REJETÉ : le fine-tuné dégrade le taux d'erreur sur les montants (ne pas déployer)."
    if ft["amount_error_rate"] < base["amount_error_rate"] and ft["wer"] <= base["wer"]:
        return "MEILLEUR : baisse de l'erreur sur les montants et du WER global."
    if ft["wer_ci95"][1] < base["wer_ci95"][0]:
        return "MEILLEUR SUR WER : amélioration significative (IC 95 % disjoints), erreur montants maintenue."
    return "PAS DE GAIN SIGNIFICATIF : rester prudent et analyser les pires erreurs."


def render_markdown(base: dict[str, Any], ft: dict[str, Any] | None, label: str) -> str:
    lines = [
        f"# Rapport d'évaluation STT — {label}",
        "",
        f"- **Échantillon (`N`)** : `{base['n']}` segments (dont `{base['amount_n']}` avec montant, `{base['name_n']}` avec nom)",
        "",
        "## Comparaison globale",
        "| Modèle | N | WER global (IC 95 %) | Erreur montants (IC 95 %) | Erreur noms | Taux redemande |",
        "|---|---|---|---|---|---|",
        f"| Base | {base['n']} | {base['wer']:.4f} {base['wer_ci95']} | {base['amount_error_rate']:.4f} {base['amount_error_ci95']} | {base['name_error_rate']:.4f} | {base['redemande_rate']:.4f} |",
    ]
    if ft is not None:
        lines.append(
            f"| Fine-tuné | {ft['n']} | {ft['wer']:.4f} {ft['wer_ci95']} | {ft['amount_error_rate']:.4f} {ft['amount_error_ci95']} | {ft['name_error_rate']:.4f} | {ft['redemande_rate']:.4f} |"
        )
        lines.extend(["", f"**Verdict** : {verdict_comparison(base, ft)}"])
    target = ft or base
    lines.extend(["", "## Détail par condition acoustique", "| Condition | N | WER |", "|---|---|---|"])
    for k, v in target["by_condition"].items():
        lines.append(f"| {k} | {v['n']} | {v['wer']:.4f} |")
    lines.extend(["", "## Détail par région", "| Région | N | WER |", "|---|---|---|"])
    for k, v in target["by_region"].items():
        lines.append(f"| {k} | {v['n']} | {v['wer']:.4f} |")
    lines.extend(["", "## 20 pires erreurs", "| ID | Référence | Hypothèse | WER | Erreur montant |", "|---|---|---|---|---|"])
    for e in target["worst_20"]:
        lines.append(f"| {e['recording_id']} | `{e['ref']}` | `{e['hyp']}` | {e['wer']:.4f} | {e['amount_error']} |")
    return "\n".join(lines) + "\n"


def main() -> None:
    ap = argparse.ArgumentParser(description="Évaluation comparative Whisper base vs fine-tuné.")
    ap.add_argument("--eval-jsonl", type=Path, required=True)
    ap.add_argument("--base-preds", type=Path, required=True)
    ap.add_argument("--finetuned-preds", type=Path, default=None)
    ap.add_argument("--api-dir", type=Path, default=Path(__file__).resolve().parent.parent / "api")
    ap.add_argument("--out-report", type=Path, default=None)
    ap.add_argument("--out-details", type=Path, default=None)
    ap.add_argument("--label", type=str, default="Jeu de test figé")
    ap.add_argument("--bootstrap-iters", type=int, default=1000)
    args = ap.parse_args()

    refs = [json.loads(l) for l in args.eval_jsonl.read_text(encoding="utf-8").splitlines() if l.strip()]
    base_preds = [json.loads(l) for l in args.base_preds.read_text(encoding="utf-8").splitlines() if l.strip()]
    base_m = compute_metrics(refs, base_preds, api_dir=args.api_dir, bootstrap_iters=args.bootstrap_iters)

    ft_m = None
    if args.finetuned_preds:
        ft_preds = [json.loads(l) for l in args.finetuned_preds.read_text(encoding="utf-8").splitlines() if l.strip()]
        ft_m = compute_metrics(refs, ft_preds, api_dir=args.api_dir, bootstrap_iters=args.bootstrap_iters)

    if args.out_details:
        target = ft_m or base_m
        args.out_details.write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in target["details"]) + "\n", encoding="utf-8")

    md = render_markdown(base_m, ft_m, args.label)
    if args.out_report:
        args.out_report.write_text(md, encoding="utf-8")
    summary = {"base": {k: v for k, v in base_m.items() if k != "details"}}
    if ft_m:
        summary["finetuned"] = {k: v for k, v in ft_m.items() if k != "details"}
        summary["verdict"] = verdict_comparison(base_m, ft_m)
    print(json.dumps(summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
