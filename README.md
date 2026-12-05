# CreDo Voice : assistant vocal mains libres

Pipeline : **micro → VAD (Silero, navigateur) → WebSocket → STT (+consensus) → Claude + outils → backend → TTS**.
L'IA ne peut jamais exécuter un paiement : elle *prépare* une opération `pending` ; seule la route
`POST /operations/:id/confirm` (jeton de session + authentification d'appareil + clé d'idempotence) écrit dans le ledger.

## Lancer en local (développement)
```bash
cd api && npm install
cp .env.example .env      # puis renseigner ANTHROPIC_API_KEY, STT_PRIMARY_*, SESSION_SECRET
set -a && . ./.env && set +a
npm test
npm run dev               # http://127.0.0.1:3000  (HTTPS requis hors localhost pour le micro)
```
Ouvre la page, touche « Activer CreDo », puis parle. Compte de démo : `u_demo` (données DEV en mémoire).
Essaie : « Combien il me reste ? », « Envoie 20 dinars à Sarra », « Envoie 20 dinars à Ahmed » (ambigu : 2 Ahmed).
Le champ texte permet de tester sans micro. PIN de confirmation de dev : `1234`.

## Latence et interruption (étape 1)
- **Barge-in** : si tu parles pendant que CreDo répond, le navigateur coupe le son et envoie `{type:"interrupt", turn}` ;
  le serveur annule l'appel Claude et la synthèse vocale de ce tour. Aucun outil demandé après l'interruption n'est exécuté.
  Une transcription en cours n'est jamais interrompue (ta phrase n'est pas perdue).
- **TTS en parallèle** : chaque phrase est synthétisée dès qu'elle est écrite par Claude ; l'envoi reste dans l'ordre.
  Le navigateur joue les phrases à la suite dans une file (elles ne se coupent plus entre elles). `ELEVENLABS_MODEL=eleven_flash_v2_5` pour la latence minimale.
- **Cache de prompt** sur le prompt système et les outils. Vérifie avec `LLM_LOG_USAGE=1` que `cache_read` > 0 à partir du 2e tour.
- **Transcription en direct** (optionnelle, `STT_PARTIAL_*`) : affichée pendant que tu parles, jamais utilisée pour décider.
- **Mesures** : un message `timing` par tour (`sttMs`, `firstSentenceMs`, `firstAudioMs`, `totalMs`), lisible dans `window.__timings`.
  Objectif : `firstAudioMs` P95 < 1 500 ms.

## Ce qui est fait et testé (automatiquement)
- `normalizeAmounts` (`domain/amounts.ts`) : chiffres (latins et arabo-indiens), français en lettres, derja romanisé et arabe (alphabet arabe) ; ambigu => redemande. Les phrases sans montant ou ambiguës déclenchent une clarification (`needs_clarification`). 180+ tests.
- Garde-fous de l'orchestrateur : outil inexistant, `userId` injecté, montant LLM ≠ montant entendu, « mille dinars », deux « Ahmed »,
  plafond vocal, solde insuffisant, écran hors liste blanche. Aucune écriture au ledger sans `/confirm`.
- Ledger en partie double, idempotence, expiration, confirmations concurrentes, isolation entre utilisateurs, jetons HMAC.
- Démarrage réel du serveur : auth WebSocket (mauvais jeton refusé), 401/403 sur `/confirm`.

## NON testé ici (à valider chez toi)
- Micro, VAD et rendu dans un vrai navigateur ; vrais appels STT / Claude / ElevenLabs (clés requises).
- Précision réelle en derja : à mesurer avec tes enregistrements (voir `ml/README.md`).

## À faire avant toute production (volontairement bloqué : `index.ts` refuse `NODE_ENV=production`)
1. **PgRepo** : implémenter `Repo` (`api/src/domain/repo.ts`) sur PostgreSQL, selon `api/schema.sql` (verrous de lignes).
2. **DeviceAuth WebAuthn/passkeys** à la place du PIN de dev (`api/src/auth/token.ts`), et vraie authentification utilisateur (remplace `/dev/login`).
3. Héberger soi-même les assets VAD/ONNX et ajouter une CSP ; HTTPS ; secrets via gestionnaire de secrets.
4. Moteur de fraude réel, journal d'audit, KYC/AML, validation BCT/INPDP, tests d'intrusion.
5. Fonctions non incluses : QR, factures (STEG/SONEDE), Family, biométrie vocale (prévues après, comme signal de risque jamais seul).

## Structure
```
api/src/ai/        orchestrateur Claude, outils (liste fermée), prompt système
api/src/domain/    montants, risque, Repo (interface) + MemoryRepo (dev/tests)
api/src/stt|tts/   fournisseurs interchangeables, consensus multi-STT
api/src/voice/     session WebSocket (auth, limite de débit, file d'attente)
api/test/          tests unitaires, sécurité, HTTP
web/               interface : orbe animé, transcription, carte de confirmation
```
