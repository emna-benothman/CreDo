# Déploiement STT local & consensus multi-modèles (B6 / P4 / P8)

## 1. Serveur principal (`faster-whisper` compatible OpenAI)
1. Exporter le modèle fusionné vers CTranslate2 :
   ```bash
   python ml/export_faster_whisper.py --model-dir ml/checkpoints/whisper-large-v3-turbo-lora/best_merged --out-dir ml/checkpoints/ct2-whisper-derja --quantization int8_float16
   ```
2. Démarrer le serveur compatible `/v1/audio/transcriptions` :
   ```bash
   docker compose -f ml/docker-compose.stt.yml up -d stt-primary
   ```
3. Configurer `api/.env` sans changer une ligne de code serveur :
   ```env
   STT_PRIMARY_URL=http://127.0.0.1:8000/v1
   STT_PRIMARY_MODEL=/models/whisper-derja-ct2
   ```

## 2. Consensus multi-STT sur les montants (P4)
Pour activer un second (et optionnellement un troisième) modèle STT indépendant :
```bash
docker compose -f ml/docker-compose.stt.yml --profile consensus up -d
```
Dans `api/.env` :
```env
STT_SECONDARY_URL=http://127.0.0.1:8001/v1
STT_SECONDARY_MODEL=Systran/faster-whisper-large-v3-turbo
# Optionnel : 3e modèle (ex. OpenAI Whisper / autre instance locale)
STT_TERTIARY_URL=
STT_TERTIARY_MODEL=
```

### Règle de décision dans `api/src/stt/provider.ts`
- Tous les fournisseurs configurés sont appelés en parallèle (`Promise.allSettled`).
- Si >= 2 modèles répondent :
  - On extrait la signature `parseAmount(text)` de chaque transcription.
  - S'il y a désaccord entre les montants entendus (`sig` différents dont au moins un `ok:...`), `amountDisagreement = true` → l'assistant **ne prépare aucun transfert** et redemande le montant.
  - Avec 3 modèles, le vote majoritaire sur `parseAmount` peut trancher uniquement si une majorité stricte (2/3 ou 3/3) s'accorde sur le même montant ET qu'aucun modèle n'a entendu un autre montant numérique contradictoire (sinon redemande par sécurité).
