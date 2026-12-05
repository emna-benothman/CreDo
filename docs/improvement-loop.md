# Boucle d'amélioration continue STT (`docs/improvement-loop.md`)

## 1. Collecte des échecs réels (avec consentement explicite)
- L'endpoint authentifié `POST /voice/feedback` ([server.ts](file:///D:/credo-voice/api/src/server.ts)) exige `consent: true` et un jeton de session valide.
- L'identifiant utilisateur est haché (`spk_<sha256_12>`) et les caractères de contrôle sont supprimés avant écriture dans `FEEDBACK_LOG_PATH`.
- Sont ciblés : les tours à faible confiance (`confidence < STT_MIN_CONFIDENCE`), les désaccords multi-STT sur montants, et les corrections saisies par l'utilisateur.

## 2. Revue, anonymisation et annotation
1. Exécuter `python ml/review_feedback.py --in-jsonl feedback.jsonl --out-csv ml/data/feedback_review.csv` (supprime automatiquement tout enregistrement suspect contenant >= 8 chiffres consécutifs).
2. Faire relire et aligner l'audio/transcription selon [NORMALIZATION.md](file:///D:/credo-voice/ml/NORMALIZATION.md).
3. **Ne jamais injecter dans `test.jsonl`** : les nouveaux locuteurs ou nouveaux enregistrements vont dans `train` (ou alimentent un futur cycle après vérification anti-fuite par [prepare_data.py](file:///D:/credo-voice/ml/prepare_data.py)).

## 3. Ré-entraînement et porte de déploiement (Gate)
1. Relancer [augment.py](file:///D:/credo-voice/ml/augment.py) + [curriculum.py](file:///D:/credo-voice/ml/curriculum.py) (`mine_hard_negatives` sur validation/train) + [finetune_whisper_lora.py](file:///D:/credo-voice/ml/finetune_whisper_lora.py).
2. Évaluer le nouveau modèle sur le **même jeu de test figé** via [evaluate.py](file:///D:/credo-voice/ml/evaluate.py).
3. **RÈGLE BLOQUANTE DE DÉPLOIEMENT** :
   - **Ne jamais déployer un modèle qui dégrade le taux d'erreur sur les montants** (`amount_error_rate_finetuned > amount_error_rate_current`), même si le WER global s'améliore.
   - Vérifier que la latence P95 reste < **1,5 s** après export CTranslate2 (`int8_float16`).
