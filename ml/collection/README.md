# Collecte audio CreDo STT (`ml/collection/`)

Outil de collecte statique (mobile-first, sans compte) pour constituer le jeu de données derja tunisien / français / arabe du domaine wallet.

## Contenu
- `prompts.csv` : **300 phrases / scénarios** (`P001` à `P300`) couvrant solde, transactions, dépenses, transferts (1 à 999 DT, millimes, décimales, `w`, auto-corrections, hésitations, noms tunisiens), factures STEG/SONEDE, annulation, navigation, QR, famille, et 30 scénarios de **parole libre** (`mode=free`).
- `index.html`, `style.css`, `app.js` : application web statique exportant un `.zip` contenant :
  - `metadata.csv` (avec `speaker_id` aléatoire, région, tranche d'âge, genre, condition acoustique calme/bruit, horodatage de consentement) ;
  - `audio/*.wav` rééchantillonnés côté navigateur en **WAV 16 kHz mono PCM 16-bit**.

## Règles de confidentialité et d'anonymisation
- Consentement explicite obligatoire avant d'activer le micro.
- Aucun nom réel ni numéro de téléphone ne doit être saisi ou enregistré.
- Bouton « Supprimer toutes mes données » purge immédiatement `IndexedDB` et régénère un identifiant aléatoire.
- **HTTPS obligatoire** sur mobile hors `localhost` pour que `navigator.mediaDevices.getUserMedia` fonctionne.

## Lancement local
```bash
python -m http.server 8080 --directory ml/collection
# Ouvrir http://127.0.0.1:8080 (ou via tunnel HTTPS pour smartphone)
```
