# Intégrer l'IA vocale CreDo dans ton application

> **Dans l'application CreDo de ce dépôt, c'est déjà fait** (option A ci-dessous, « mode backend ») : `server/voice/bridge.py` fournit le jeton et la « porte interne », `api/src/domain/djangoRepo.ts` est le `Repo` qui lit le grand livre Django, et l'écran assistant de `apps/mobile` parle au service (`useVoiceService.ts`). L'IA prépare des *propositions* du backend ; la confirmation passe par `POST /assistant/actions/:id/confirm` (appui, montant retapé si dicté, signature de l'appareil), jamais par ce service. Voir `docs/SETUP.md` §5 et `docs/API_SPEC.md` §12.

Ce guide explique comment brancher l'assistant vocal derja (dossier `api/` + serveur vocal `ml/stt_server.py`) dans une application qui existe déjà : site web, appli mobile ou backend.

> **En une phrase :** l'IA tourne comme un **service à part**. Ton application lui parle par un **WebSocket** (`/voice`) et deux appels HTTP. Ton backend garde la main sur l'argent : l'IA **prépare** les opérations, seul l'utilisateur les **confirme**.

---

## 1. Vue d'ensemble

```
 Ton appli (web / mobile)                    Service CreDo voice (api/, port 3000)
 ┌────────────────────────┐   WebSocket /voice  ┌───────────────────────────────┐
 │ micro -> PCM 16 kHz ───┼───────────────────▶ │ STT derja (ml/stt_server.py)  │
 │ texte tapé          ───┼───────────────────▶ │ LLM Gemini + outils           │
 │ ◀── texte arabizi      │ ◀───────────────────┤ voix (Gemini -> Azure ar-TN)  │
 │ ◀── audio / ui_action  │                     │ Repo (TA base de données)     │
 │ bouton Confirmer ──────┼── POST /operations/:id/confirm ──▶ exécution atomique
 └────────────────────────┘                     └───────────────────────────────┘
          ▲  jeton (HMAC)                                   ▲
          └──────── ton backend signe le jeton ─────────────┘
```

Tu n'as **pas de clé d'API à recevoir de moi** : c'est TON service, avec TES clés (Gemini, Azure…) dans `api/.env`, sur TON serveur.

Trois façons d'intégrer, de la plus simple à la plus profonde :

| Option | Pour qui | Effort |
|---|---|---|
| **A. Service séparé** (recommandé) | n'importe quelle stack (React, Flutter, Laravel, Django, Spring…) | faible |
| **B. Intégrer le code** dans ton backend Node/TypeScript | backend déjà en Node | moyen |
| **C. Widget web** tel quel (`web/`) dans une page de ton site | démo rapide | très faible |

---

## 2. Étape 1 — Déployer le service

1. Copier `api/.env.example` vers `api/.env` et le remplir **sur le serveur** (ne jamais committer `api/.env`, ne jamais coller une clé dans `.env.example`) :
   - `SESSION_SECRET` : 32 caractères minimum, **le même secret que ton backend utilisera pour signer les jetons** (étape 2).
   - `GEMINI_API_KEY` : LLM + voix.
   - `STT_PRIMARY_URL` : le serveur vocal derja, ex. `http://127.0.0.1:8000/v1`.
   - Optionnel : `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION` (voix tunisienne de relais).
2. Lancer le serveur vocal derja (GPU conseillé) :
   ```bash
   python ml/stt_server.py --model-dir ml/checkpoints/whisper-derja-turbo/best_merged
   ```
3. Lancer l'API :
   ```bash
   cd api && npm ci && npm start
   ```
4. Mettre un **reverse proxy HTTPS** devant (nginx, Caddy…). Le micro du navigateur n'est autorisé qu'en HTTPS, et le WebSocket doit passer en `wss://`. Exemple nginx :
   ```nginx
   location /voice { proxy_pass http://127.0.0.1:3000; proxy_http_version 1.1;
                     proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; }
   location /operations/ { proxy_pass http://127.0.0.1:3000; }
   ```
5. Vérifier : `GET /health` répond `{"ok":true}`.

---

## 3. Étape 2 — Authentifier tes utilisateurs (jeton)

Ton backend connaît déjà l'utilisateur connecté. Il lui fabrique un **jeton court** que l'appli envoie au service CreDo. Format (voir `api/src/auth/token.ts`) :

```
jeton = base64url(JSON {"sub": "<id utilisateur>", "exp": <unix secondes>}) + "." + base64url(HMAC-SHA256(SESSION_SECRET, partie1))
```

**Node.js**
```js
import { createHmac } from "node:crypto";
const b64 = (b) => Buffer.from(b).toString("base64url");
export function credoToken(userId, secret, ttlSec = 3600) {
  const payload = b64(JSON.stringify({ sub: userId, exp: Math.floor(Date.now() / 1000) + ttlSec }));
  return `${payload}.${b64(createHmac("sha256", secret).update(payload).digest())}`;
}
```

**Python (Django / FastAPI / Flask)**
```python
import base64, hashlib, hmac, json, time
def b64(b: bytes) -> str: return base64.urlsafe_b64encode(b).rstrip(b"=").decode()
def credo_token(user_id: str, secret: str, ttl: int = 3600) -> str:
    payload = b64(json.dumps({"sub": user_id, "exp": int(time.time()) + ttl}).encode())
    sig = hmac.new(secret.encode(), payload.encode(), hashlib.sha256).digest()
    return f"{payload}.{b64(sig)}"
```

**PHP (Laravel)** (non testé ici : vérifie avec un jeton accepté par `/operations/cancel`)
```php
function b64($s) { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }
function credo_token($userId, $secret, $ttl = 3600) {
  $payload = b64(json_encode(['sub' => $userId, 'exp' => time() + $ttl]));
  return $payload . '.' . b64(hash_hmac('sha256', $payload, $secret, true));
}
```

Expose une route de ton backend, par ex. `GET /api/credo-token`, réservée aux utilisateurs connectés, qui renvoie `{ token }`.

> ⚠️ `POST /dev/login` n'existe qu'en développement (refusé si `NODE_ENV=production`). Ne l'utilise pas en vrai.

---

## 4. Étape 3 — Brancher TES données (Repo)

Aujourd'hui l'API utilise une base **en mémoire** avec un compte de démo (`MemoryRepo`, effacée à chaque redémarrage). Pour tes vrais utilisateurs, écris une classe qui respecte l'interface `Repo` de `api/src/domain/repo.ts` et lit TA base :

| Méthode | Rôle |
|---|---|
| `getBalance`, `listTransactions`, `spendingSince` | lecture du solde, historique, dépenses |
| `findContacts`, `hasPaidBefore`, `listContactNames` | destinataires (et vocabulaire pour mieux reconnaître les prénoms) |
| `createPending`, `getPending`, `cancelPending` | opérations **préparées** par l'IA (jamais exécutées) |
| `confirmPending` | **seul point d'exécution** : atomique, revérifie le solde, idempotent par clé |
| `getOpEpoch` | compteur qui change à chaque opération (évite que l'IA répète un vieux solde) |
| optionnel : `listBills`, `createPaymentRequest`, `getPaymentRequest`, `listChildren`, `getAccountKind` | factures, QR, famille, comptes enfants |

- Montants **toujours en millimes** (entiers) : 1 DT = 1000.
- `api/schema.sql` donne un schéma PostgreSQL de référence (grand livre en partie double).
- Si ton backend a déjà une API (REST), ta classe `Repo` peut simplement l'appeler en HTTP au lieu de lire la base directement.
- Puis remplace `new MemoryRepo()` dans `api/src/index.ts` par ta classe, et supprime les lignes `repo.dev…` (données de démo).

---

## 5. Étape 4 — Le protocole WebSocket `/voice` (côté appli)

Connexion : `wss://ton-domaine/voice`. **Premier message obligatoire** : l'authentification.

### Messages envoyés par l'appli

| Message | Quand |
|---|---|
| `{"type":"auth","token":"…"}` | tout de suite à l'ouverture |
| **binaire** : audio PCM 16 bits, mono, **16 kHz**, little-endian | une phrase parlée complète (après détection de fin de parole) |
| `{"type":"text","text":"9adeh 3andi?"}` | demande tapée (≤ 300 caractères) |
| `{"type":"interrupt","turn":N}` | l'utilisateur coupe la parole à CreDo |
| `{"type":"announce_confirmed","id":"<opId>"}` | après une confirmation réussie : CreDo annonce le nouveau solde |
| `{"type":"partial_audio","seq":N,"pcm":"<base64>"}` | optionnel : sous-titres en direct, si `ready.partials` |

### Messages reçus

| Message | Que faire |
|---|---|
| `ready` `{serverTts?, partials?}` | connecté ; `serverTts: true` = le serveur enverra l'audio |
| `state` `{state: "PROCESSING" \| "IDLE"}` | animer l'interface |
| `transcript` `{turn, text, confidence}` | afficher ce que l'utilisateur a dit |
| `assistant_text` `{turn, text, spoken}` | **afficher `text`** (arabizi) ; `spoken` = version en lettres arabes, pour une voix locale |
| `audio` `{turn, mime, data}` | jouer `data` (base64) à la suite, dans l'ordre |
| `tts_failed` `{turn}` | voix serveur indisponible (quota) : lire `spoken` avec une voix tunisienne de l'appareil (ar-TN) si possible, sinon texte seul |
| `ui_action` `{action}` | voir ci-dessous |
| `interrupted`, `timing`, `error` `{code}` | info / erreurs (`rate_limited`, `busy`, `audio_too_long`…) |

### Les `ui_action` à gérer dans tes écrans

| action.type | Ton appli doit… |
|---|---|
| `navigate` `{screen}` | ouvrir l'écran : `wallet`, `history`, `bills`, `family`, `goals`, `stats`, `qr` |
| `confirmation` `{operation}` | afficher une **carte de confirmation** : destinataire, montant, frais, expiration, avec un bouton « Confirmer » (+ authentification forte) |
| `qr` `{request}` | afficher un QR avec `request.payload` |
| `cancelled` | retirer la carte de confirmation |

### Exemple minimal (JavaScript, web ou React Native)

```js
const { token } = await (await fetch("/api/credo-token")).json();   // ton backend
const ws = new WebSocket("wss://credo.ton-domaine.tn/voice");
ws.onopen = () => ws.send(JSON.stringify({ type: "auth", token }));
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.type === "assistant_text") showBubble(m.text);
  if (m.type === "audio") playQueued(`data:${m.mime};base64,${m.data}`);
  if (m.type === "ui_action" && m.action.type === "confirmation") showConfirmCard(m.action.operation);
  if (m.type === "ui_action" && m.action.type === "navigate") router.push(m.action.screen);
};
// texte :
ws.send(JSON.stringify({ type: "text", text: "9adeh 3andi fi compte?" }));
// voix : Int16Array à 16 kHz d'une phrase complète
ws.send(pcm16.buffer);
```

Pour le micro, `web/app.js` montre une version complète : détection de parole (VAD, `@ricky0123/vad-web`), conversion en PCM 16 kHz, file audio, coupure de parole. **Flutter / natif** : enregistre en PCM 16 kHz mono (ex. paquet `record` avec `AudioEncoder.pcm16bits`, `sampleRate: 16000`) et envoie chaque phrase en binaire sur le même WebSocket.

---

## 6. Étape 5 — Confirmer une opération (le seul moment où l'argent bouge)

L'IA ne peut **jamais** exécuter un paiement. Quand l'utilisateur appuie sur « Confirmer » :

```http
POST /operations/<operation.id>/confirm
Authorization: Bearer <jeton>
Idempotency-Key: <uuid unique par clic, 8 à 100 caractères>
```

Réponses : `200 {status:"executed", txId, newBalanceMillimes}` · `403 device_auth_failed` · `409 insufficient_funds | expired | …` · `404`.
Après un `200`, envoie `{"type":"announce_confirmed","id":"<operation.id>"}` sur le WebSocket : CreDo annonce le nouveau solde exact.

Annuler : `POST /operations/cancel` avec le même `Authorization`.

**Production : remplacer le PIN de démo.** `DevPinDeviceAuth` (en-tête `x-dev-pin`) refuse de démarrer en production. Implémente l'interface `DeviceAuth` (`api/src/auth/token.ts`) avec **WebAuthn / passkeys** (ex. `@simplewebauthn/server`), ou en appelant la vérification d'authentification forte que ton appli utilise déjà (OTP, biométrie).

---

## 7. Option B — Intégrer le code dans ton backend Node

Si ton backend est déjà en Node/TypeScript, tu peux monter CreDo dans la même application :

- copier `api/src/` (ou en faire un paquet interne) ;
- appeler `buildApp({ repo, sessionSecret, deviceAuth, voice })` de `api/src/server.ts` et monter ses routes, ou réutiliser directement `Orchestrator` (`api/src/ai/orchestrator.ts`) et `attachVoiceSession` (`api/src/voice/session.ts`) dans ton serveur ;
- garder **un seul** endroit qui exécute l'argent : ton `confirmPending`.

Pour toute autre stack (PHP, Python, Java…), reste sur l'option A : le service séparé est plus simple et plus sûr.

---

## 8. Liste de contrôle avant la production

> **Volontairement bloqué :** `api/src/index.ts` refuse de démarrer avec `NODE_ENV=production` tant que la base de démo (`MemoryRepo`) et le PIN de démo sont en place. Quand ton `Repo` et ton `DeviceAuth` sont branchés (étapes 3 et 5), retire ce garde-fou dans `index.ts`. Voir aussi « À faire avant toute production » dans le README.

- [ ] HTTPS / `wss://` partout ; `NODE_ENV=production`.
- [ ] `SESSION_SECRET` long, aléatoire, partagé seulement entre ton backend et le service.
- [ ] Ton `Repo` branché sur la vraie base ; données de démo supprimées.
- [ ] `DeviceAuth` réel (passkeys / OTP), plus de PIN de démo.
- [ ] Clés payantes ou quota suffisant : Gemini (LLM + voix), Azure Speech (voix tunisienne de relais).
- [ ] La voix locale Meta (`facebook/mms-tts-ara`) est **non commerciale** : ne pas l'utiliser en production.
- [ ] Plafond vocal `MAX_VOICE_TRANSFER_MILLIMES` adapté à ta politique de risque.
- [ ] Journal de feedback (`/voice/feedback`) seulement avec le consentement explicite de l'utilisateur.
- [ ] Conformité : données personnelles (INPDP en Tunisie), exigences BCT pour un service de paiement.
- [ ] Tests : `cd api && npm test` passe ; essai réel au micro sur téléphone.
