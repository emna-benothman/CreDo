# Entraînement : améliorer la précision derja

Ce qui s'entraîne : **uniquement le STT** (Whisper large-v3 + LoRA). Le LLM (Gemini ou Claude), le VAD et le TTS ne s'entraînent pas.

1. **Collecte** : 20 h minimum (idéal 50-100 h), 50+ locuteurs de régions/âges variés, avec consentement écrit et anonymisation.
   Phrases : toutes les intentions CreDo, montants variés, noms tunisiens, mélange derja/français, bruit réel.
2. **Transcription normalisée** : une seule orthographe par mot, documentée (le même romanisé que `amounts.ts`).
3. **Séparation** 80/10/10 *par locuteur* ; le jeu de test n'est jamais utilisé pour entraîner.
4. **Fine-tuning** : `transformers` + `peft` (LoRA), GPU 24 Go, puis export `faster-whisper` servi derrière une API
   compatible OpenAI (`STT_PRIMARY_URL` pointe alors vers ton serveur).
5. **Métriques** : WER global ET taux d'erreur sur montants et noms. Étendre `test/amounts.test.ts` avec les formulations réelles collectées.
6. **Boucle** : mesurer => pires cas => données ciblées => ré-entraîner => re-mesurer.

Les scripts de fine-tuning ne sont pas inclus : ils dépendent de ton jeu de données réel. Je peux les générer ensuite.
