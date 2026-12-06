#!/usr/bin/env python3
"""
Fine-tuning Whisper large-v3 / large-v3-turbo avec LoRA (ou complet) pour le derja tunisien (P1 + P2).
Règles de sécurité (R5) :
- Refuse l'entraînement sur CPU (sauf --dry-run-check pour valider la configuration).
- Refuse l'entraînement si < 10 h d'audio réel derja autorisé dans le jeu d'entraînement.
- Ne touche JAMAIS au jeu de test pendant l'entraînement ou l'early stopping.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from typing import Any

# Pas de noyaux téléchargés depuis le Hub (code distant non audité ; et sur Windows chaque appel GELU
# déclenchait une vérification réseau qui divisait la vitesse d'entraînement par ~7).
os.environ.setdefault("USE_HUB_KERNELS", "NO")


def count_real_hours(jsonl_path: Path) -> float:
    total_sec = 0.0
    for line in jsonl_path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        # Parole humaine réelle et transcrite par des humains, dont la licence autorise l'usage :
        # collecte CreDo ("real") et corpus externes sous licence vérifiée ("external", ex. TunSwitch CC-BY-4.0).
        # Jamais : synthetic, pseudo, augmented.
        if row.get("source", "real") in ("real", "external"):
            total_sec += float(row.get("duration_sec", 0.0))
    return total_sec / 3600.0


def validate_preconditions(train_jsonl: Path, val_jsonl: Path, cfg: dict[str, Any], allow_dry_run: bool = False) -> None:
    if not train_jsonl.exists() or not val_jsonl.exists():
        raise SystemExit(f"Fichiers manquants : {train_jsonl} / {val_jsonl}")
    if "test" in val_jsonl.name.lower():
        raise SystemExit("INTERDIT (R1) : le fichier de validation ne peut jamais être le jeu de test.")
    real_h = count_real_hours(train_jsonl)
    min_h = float(cfg.get("min_real_hours", 10.0))
    if real_h < min_h:
        raise SystemExit(
            f"REFUSÉ (R5) : seulement {real_h:.2f} h de derja réel dans {train_jsonl} (< {min_h:.1f} h requis). "
            "Un entraînement avec trop peu de données dégrade Whisper."
        )
    if not allow_dry_run:
        try:
            import torch
        except ImportError as exc:
            raise SystemExit("torch manquant. Installez ml/requirements.txt sur machine GPU.") from exc
        if not torch.cuda.is_available():
            raise SystemExit("REFUSÉ (R5) : aucun GPU CUDA disponible. Aucun entraînement CPU autorisé.")


def run_training(
    train_jsonl: Path,
    val_jsonl: Path,
    cfg: dict[str, Any],
    output_dir: Path,
    model_override: str | None = None,
    mode_override: str | None = None,
    resume_from: str | None = None,
) -> None:
    validate_preconditions(train_jsonl, val_jsonl, cfg, allow_dry_run=False)

    import jiwer  # pas `evaluate` : ml/evaluate.py (script CreDo) masquerait le paquet HF
    import soundfile as sf
    import torch
    from datasets import Dataset
    from peft import LoraConfig, get_peft_model
    from transformers import (
        EarlyStoppingCallback,
        Seq2SeqTrainer,
        Seq2SeqTrainingArguments,
        WhisperForConditionalGeneration,
        WhisperProcessor,
        set_seed,
    )

    seed = int(cfg.get("seed", 42))
    set_seed(seed)
    model_id = model_override or cfg["model_name_or_path"]
    mode = mode_override or cfg.get("training_mode", "lora")

    processor = WhisperProcessor.from_pretrained(model_id, language=cfg.get("language", "ar"), task=cfg.get("task", "transcribe"))

    def load_records(p: Path) -> Dataset:
        items = [json.loads(l) for l in p.read_text(encoding="utf-8").splitlines() if l.strip()]
        return Dataset.from_list(items)

    # Caractéristiques mel calculées à la volée dans le collator : pas de cache disque de plusieurs Go
    # (128 x 3000 float32 par clip pour large-v3/turbo).
    keep = ["wav_path", "transcript_norm"]
    train_ds = load_records(train_jsonl).select_columns(keep)
    val_ds = load_records(val_jsonl).select_columns(keep)
    max_label_len = int(cfg["training"].get("max_label_tokens", 448))

    # LoRA : le modèle de base reste figé en demi-précision (poids) ; seuls les adaptateurs sont en fp32.
    # Mode complet : poids fp32 (l'AMP gère la demi-précision).
    half = torch.float16 if cfg["training"].get("fp16", True) else torch.bfloat16
    model = WhisperForConditionalGeneration.from_pretrained(
        model_id,
        dtype=half if mode == "lora" else torch.float32,
    )
    model.generation_config.language = cfg.get("language", "ar")
    model.generation_config.task = cfg.get("task", "transcribe")
    model.generation_config.forced_decoder_ids = None
    spec = cfg.get("specaugment", {})
    model.config.apply_spec_augment = bool(spec.get("apply_spec_augment", True))
    model.config.mask_time_prob = float(spec.get("mask_time_prob", 0.05))
    model.config.mask_feature_prob = float(spec.get("mask_feature_prob", 0.04))

    if mode == "lora":
        lc = cfg["lora"]
        lora_cfg = LoraConfig(
            r=int(lc["r"]),
            lora_alpha=int(lc["lora_alpha"]),
            lora_dropout=float(lc["lora_dropout"]),
            target_modules=list(lc["target_modules"]),
            bias="none",
        )
        model = get_peft_model(model, lora_cfg)
        model.print_trainable_parameters()
        lr = float(cfg["training"]["learning_rate_lora"])
    elif mode == "full":
        lr = float(cfg["training"]["learning_rate_full"])
    else:
        raise SystemExit(f"Mode inconnu: {mode} (attendu: lora | full)")


    def compute_metrics(pred: Any) -> dict[str, float]:
        pred_ids = pred.predictions
        label_ids = pred.label_ids
        label_ids[label_ids == -100] = processor.tokenizer.pad_token_id
        pred_str = processor.tokenizer.batch_decode(pred_ids, skip_special_tokens=True)
        label_str = processor.tokenizer.batch_decode(label_ids, skip_special_tokens=True)
        pairs = [(r, h) for r, h in zip(label_str, pred_str) if r.strip()]
        refs, hyps = [r for r, _ in pairs], [h for _, h in pairs]
        return {"wer": float(jiwer.wer(refs, hyps)), "cer": float(jiwer.cer(refs, hyps))}

    def data_collator(features: list[dict[str, Any]]) -> dict[str, torch.Tensor]:
        audios = []
        for f in features:
            audio, sr = sf.read(f["wav_path"], dtype="float32")
            if sr != 16000:
                raise ValueError(f"{f['wav_path']} : {sr} Hz (16 kHz attendu, voir prepare_data/import)")
            audios.append(audio)
        batch = processor.feature_extractor(audios, sampling_rate=16000, return_tensors="pt")
        batch["input_features"] = batch["input_features"].to(half if mode == "lora" else torch.float32)
        label_feats = [{"input_ids": processor.tokenizer(f["transcript_norm"]).input_ids[:max_label_len]} for f in features]
        labels_batch = processor.tokenizer.pad(label_feats, return_tensors="pt")
        labels = labels_batch["input_ids"].masked_fill(labels_batch.attention_mask.ne(1), -100)
        if (labels[:, 0] == processor.tokenizer.bos_token_id).all().cpu().item():
            labels = labels[:, 1:]
        batch["labels"] = labels
        return batch

    tr = cfg["training"]
    args = Seq2SeqTrainingArguments(
        output_dir=str(output_dir),
        seed=seed,
        per_device_train_batch_size=int(tr["per_device_train_batch_size"]),
        per_device_eval_batch_size=int(tr["per_device_eval_batch_size"]),
        gradient_accumulation_steps=int(tr["gradient_accumulation_steps"]),
        learning_rate=lr,
        warmup_steps=int(tr["warmup_steps"]),
        max_steps=int(tr["max_steps"]),
        eval_strategy="steps",
        eval_steps=int(tr["eval_steps"]),
        save_strategy="steps",
        save_steps=int(tr["save_steps"]),
        save_total_limit=3,
        load_best_model_at_end=True,
        metric_for_best_model="wer",
        greater_is_better=False,
        predict_with_generate=True,
        generation_max_length=225,
        fp16=bool(tr.get("fp16", True)),
        bf16=bool(tr.get("bf16", False)),
        gradient_checkpointing=bool(tr.get("gradient_checkpointing", True)),
        # Non réentrant : les gradients atteignent les adaptateurs LoRA de l'encodeur malgré la base figée.
        gradient_checkpointing_kwargs={"use_reentrant": False},
        logging_steps=int(tr.get("logging_steps", 25)),
        dataloader_num_workers=int(tr.get("dataloader_num_workers", 0)),
        report_to=["tensorboard"],
        remove_unused_columns=False,
    )

    trainer = Seq2SeqTrainer(
        args=args,
        model=model,
        train_dataset=train_ds,
        eval_dataset=val_ds,
        data_collator=data_collator,
        compute_metrics=compute_metrics,
        processing_class=processor.feature_extractor,
        callbacks=[EarlyStoppingCallback(early_stopping_patience=int(tr["early_stopping_patience"]))],
    )
    # Reprise : état complet (adaptateurs, optimiseur, planificateur, position dans les données).
    trainer.train(resume_from_checkpoint=resume_from)
    if torch.cuda.is_available():
        print(f"Pic mémoire GPU : {torch.cuda.max_memory_allocated() / 2**30:.2f} Go")

    final_dir = output_dir / "best_merged"
    if mode == "lora":
        merged = model.merge_and_unload()
        merged.save_pretrained(str(final_dir))
    else:
        trainer.save_model(str(final_dir))
    processor.save_pretrained(str(final_dir))
    print(f"Modèle sauvegardé dans {final_dir}")


def main() -> None:
    ap = argparse.ArgumentParser(description="Fine-tuning Whisper large-v3 / turbo + LoRA (CreDo).")
    ap.add_argument("--train-jsonl", type=Path, required=True)
    ap.add_argument("--val-jsonl", type=Path, required=True)
    ap.add_argument("--config", type=Path, default=Path(__file__).resolve().parent / "config/whisper_lora.json")
    ap.add_argument("--output-dir", type=Path, default=Path("ml/checkpoints/whisper-derja-lora"))
    ap.add_argument("--model", type=str, default=None, help="Ex: openai/whisper-large-v3 ou openai/whisper-large-v3-turbo")
    ap.add_argument("--mode", choices=["lora", "full"], default=None)
    ap.add_argument("--resume-from-checkpoint", type=str, default=None,
                    help="Dossier checkpoint-N à reprendre, ou « last » pour le plus récent de --output-dir.")
    ap.add_argument("--dry-run-check", action="store_true", help="Vérifie uniquement le seuil >= 10h et la config sans GPU.")
    args = ap.parse_args()

    cfg = json.loads(args.config.read_text(encoding="utf-8"))
    if args.dry_run_check:
        validate_preconditions(args.train_jsonl, args.val_jsonl, cfg, allow_dry_run=True)
        print("Dry-run OK : conditions préalables remplies.")
        return
    resume = args.resume_from_checkpoint
    if resume == "last":
        ckpts = sorted(args.output_dir.glob("checkpoint-*"), key=lambda d: int(d.name.split("-")[-1]))
        if not ckpts:
            raise SystemExit(f"Aucun checkpoint dans {args.output_dir}")
        resume = str(ckpts[-1])
        print(f"Reprise depuis {resume}")
    run_training(args.train_jsonl, args.val_jsonl, cfg, args.output_dir, args.model, args.mode, resume)


if __name__ == "__main__":
    main()
