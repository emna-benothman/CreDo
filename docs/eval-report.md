# Rapport d'évaluation STT (`docs/eval-report.md`)

> **Statut : EN ATTENTE DE DONNÉES RÉELLES ET D'ENTRAÎNEMENT GPU (Règle R5)**
> Aucun modèle Whisper n'a été entraîné ici et **aucune métrique WER ou erreur sur les montants réelle n'a encore été mesurée** (0 h d'enregistrements B2 collectés ; GPU locale 8 Go VRAM sans paquets PyTorch/Transformers installés, et Règle R5 interdisant tout entraînement < 10 h ou sur CPU).

## 1. Validation du code d'évaluation (`ml/evaluate.py`)
Le script [evaluate.py](file:///D:/credo-voice/ml/evaluate.py) a été validé sur un mini jeu **SYNTHÉTIQUE** (`test_evaluate_pipeline_only_synthetic` dans [test_pipeline.py](file:///D:/credo-voice/ml/test_pipeline.py)) **uniquement pour tester le code** :
- Extraction et comparaison des montants via `parseAmount` ([amounts.ts](file:///D:/credo-voice/api/src/domain/amounts.ts)) ;
- Calcul WER global, WER par région/genre/condition, erreur sur noms, taux de redemande et intervalles de confiance bootstrap à 95 % ;
- Porte de décision (`verdict_comparison`) : vérifie que le verdict rejette automatiquement un modèle qui dégrade le taux d'erreur sur les montants même si son WER global s'améliore.

Résultat de validation du pipeline Python (`python D:\credo-voice\ml\test_pipeline.py`) :
- `Ran 8 tests in 6.381s — OK` (aucun échec).

## 2. Commande à exécuter après entraînement réel (GPU >= 24 Go, >= 10 h réelles)
Une fois les données B2 collectées, préparées par [prepare_data.py](file:///D:/credo-voice/ml/prepare_data.py) et le modèle fine-tuné via [finetune_whisper_lora.py](file:///D:/credo-voice/ml/finetune_whisper_lora.py) :

```bash
python ml/evaluate.py \
  --eval-jsonl ml/data/prepared/test.jsonl \
  --base-preds ml/data/test_preds_base.jsonl \
  --finetuned-preds ml/data/test_preds_lora.jsonl \
  --out-report docs/eval-report.md \
  --bootstrap-iters 1000
```

Ce rapport sera alors automatiquement remplacé par les mesures réelles (Whisper de base vs fine-tuné sur le même `test.jsonl` figé, avec IC 95 %, détail par région/genre/bruit, taux d'erreur sur les montants et les 20 pires erreurs).
