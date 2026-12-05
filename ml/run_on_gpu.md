# Guide d'exécution GPU — Fine-tuning Whisper Derja (P1 / P2)

> **Rappel Règle R5** : Aucun entraînement ne doit être lancé sur CPU, ni avec moins de **10 heures** de derja réel transcrit et autorisé.

## 1. Prérequis matériels & coûts estimatifs
| Configuration GPU | Mode recommandé | VRAM requise | Durée estimée (pour ~20–40 h de train) | Coût indicatif (RunPod / Vast.ai, estimations) |
|---|---|---|---|---|
| **RTX 4090 / A10G (24 Go)** | LoRA (`whisper-large-v3` ou `large-v3-turbo`) | ~16–20 Go | ~2 à 5 h (selon taille augmentée) | ~0,35 – 0,60 $/h (**~1 à 3 $ / run**) |
| **A100 (40–80 Go)** | LoRA **et** comparaison fine-tuning complet (`--mode full`) | ~32–45 Go (full) | ~1,5 à 3 h | ~1,10 – 1,80 $/h (**~2 à 6 $ / run**) |
| **Google Colab Pro+ (A100 40 Go)** | LoRA (`whisper-large-v3-turbo`) | ~16–20 Go | ~2 à 4 h | Inclus abonnement Colab Pro+ |

*Note : Ces durées et coûts sont des ordres de grandeur indicatifs et dépendent du volume final après augmentation et du fournisseur cloud.*

## 2. Préparation sur la machine GPU
```bash
git clone <repo> credo-voice && cd credo-voice
pip install -r ml/requirements.txt

# 1) Préparer les splits 80/10/10 par locuteur + contrôle anti-fuite (R2)
python ml/prepare_data.py --manifest ml/data/raw_manifest.csv --out-dir ml/data/prepared

# 2) Augmenter UNIQUEMENT le train (jamais val ni test)
python ml/augment.py --train-jsonl ml/data/prepared/train.jsonl --out-dir ml/data/augmented --copies 3

# 3) Générer les stages du curriculum (P2)
python -c "from pathlib import Path; from ml.curriculum import build_curriculum_stages; print(build_curriculum_stages(Path('ml/data/augmented/train_augmented.jsonl'), Path('ml/data/curriculum')))"
```

## 3. Entraînement LoRA (large-v3 puis large-v3-turbo)
```bash
# Stage 1 : phrases courtes propres (montants + commandes)
python ml/finetune_whisper_lora.py \
  --train-jsonl ml/data/curriculum/train_stage1.jsonl \
  --val-jsonl ml/data/prepared/val.jsonl \
  --model openai/whisper-large-v3 \
  --mode lora \
  --output-dir ml/checkpoints/whisper-large-v3-stage1

# Stage 2 : jeu complet (parole libre + bruit + augmentations)
python ml/finetune_whisper_lora.py \
  --train-jsonl ml/data/curriculum/train_stage2.jsonl \
  --val-jsonl ml/data/prepared/val.jsonl \
  --model openai/whisper-large-v3 \
  --mode lora \
  --output-dir ml/checkpoints/whisper-large-v3-lora

# Comparaison avec large-v3-turbo (latence plus faible)
python ml/finetune_whisper_lora.py \
  --train-jsonl ml/data/curriculum/train_stage2.jsonl \
  --val-jsonl ml/data/prepared/val.jsonl \
  --model openai/whisper-large-v3-turbo \
  --mode lora \
  --output-dir ml/checkpoints/whisper-large-v3-turbo-lora
```

## 4. Hard-negative mining (cycle 2 sur validation/train, JAMAIS test)
```bash
# Évaluer sur validation pour repérer les 10 % pires exemples
python ml/evaluate.py --eval-jsonl ml/data/prepared/val.jsonl --pred-jsonl ml/data/val_preds.jsonl --out-details ml/data/val_details.jsonl
python -c "from pathlib import Path; from ml.curriculum import mine_hard_negatives; print(mine_hard_negatives(Path('ml/data/val_details.jsonl'), Path('ml/data/curriculum/train_stage2.jsonl'), Path('ml/data/curriculum/train_hn.jsonl')))"
```

## 5. Évaluation finale sur le jeu de test figé (une fois le meilleur modèle choisi sur validation)
```bash
python ml/evaluate.py \
  --eval-jsonl ml/data/prepared/test.jsonl \
  --base-preds ml/data/test_preds_base.jsonl \
  --finetuned-preds ml/data/test_preds_lora.jsonl \
  --out-report docs/eval-report.md
```

## 6. Export faster-whisper (CTranslate2)
```bash
python ml/export_faster_whisper.py \
  --model-dir ml/checkpoints/whisper-large-v3-turbo-lora/best_merged \
  --out-dir ml/checkpoints/ct2-whisper-derja \
  --quantization int8_float16
```
