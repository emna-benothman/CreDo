# CreDo — Setup and running

Tested on one Windows 11 computer with Python 3.12, Node 24 and npm 11.

## 1. Requirements

| Tool | Note |
|---|---|
| Python **3.12** | `py -3.12 --version` |
| Node.js 22.6 or later | The key tests use Node's TypeScript stripping; tested with 24 |
| Expo Go on each iPhone | App Store version supporting SDK 58, signed in to the same free Expo account as the computer (`npx expo login`) |
| About 10 GB free disk | speech models need about 4 GB of downloads and keep about 2.2 GB |
| 8 GB of free-able memory is comfortable | one speech model uses about 2 GB while loaded |

No Docker, no administrator rights, no PostgreSQL installation: the setup script downloads portable PostgreSQL 17.12.

> **OneDrive.** This repository sits in a OneDrive folder. `apps/mobile/node_modules` (about 500 MB, many small files) will be synchronised and can slow or lock builds. Moving the repository outside OneDrive is recommended. The database and Python environment are already kept in `%LOCALAPPDATA%\CreDo`.

## 2. First time

```powershell
py -3.12 scripts/setup.py
```

It creates `server/.env` with random secrets, starts PostgreSQL on `127.0.0.1:54329`, installs packages, migrates, downloads and checksum-verifies the face models, prepares the avatar files (including the lip-sync model), creates the demo family, downloads the speech models and voices and installs the app packages. `--no-voice` skips speech; `--llm` also fetches the optional local language model.

Upgrading from Stage 2: run `setup.py` again (it adds the new packages, tables and models), then **restart the backend and Expo**. The demo parent's password is **printed once**. To choose it:

```powershell
$env:SEED_PASSWORD = "your-demo-password"; & "$env:LOCALAPPDATA\CreDo\venv\Scripts\python.exe" -X utf8 server/manage.py seed_demo --reset
```

## 3. Every day

```powershell
py -3.12 scripts/serve.py              # backend and scheduler (add --llm for the local model)
cd apps/mobile; npx expo start         # app
py -3.12 scripts/db.py stop            # when finished
```

Windows will ask to let Python and Node through the firewall: allow **private networks**.

The app guesses the backend address from the Expo server (same computer, port 8000). If the phone cannot reach it, open **Adresse du serveur** on the welcome screen and enter the address `serve.py` prints.

### Over a tunnel (phones on another network)

```powershell
py -3.12 scripts/serve.py --local
cloudflared tunnel --url http://127.0.0.1:8000     # install cloudflared separately
npx expo start --tunnel                            # in apps/mobile
```

Enter the `https://…trycloudflare.com` URL in the app. Only fictional data; stop the tunnel afterwards. *This path has not been tested.*

## 4. Demo

| What | How |
|---|---|
| Parent | `20 000 001` and the printed password. The first phone that signs in becomes trusted; later phones are quarantined |
| Teen | Parent: Famille → Adam → Associer son téléphone. Teen phone: « Je suis ado » |
| Shop till | Open `http://localhost:8000/demo/till` on the computer, choose a shop, type the bill (e.g. 4,500) and scan the code from the app: the price is inside the code, and each code works once. After updating, run `py -3.12 scripts/setup.py` (new migrations) and restart the backend |
| A bill that fails and is refunded | Use a reference ending in `0000` |
| Reset everything | `seed_demo --reset`, then **sign in again on each phone** |

A database reset forgets trusted devices.

## 5. Assistant and voice

### Voice assistant (the `api/` service)

Speech and typed messages are understood by the voice service in `api/` (Node.js 20+): speech recognition by this computer's Whisper, an online language model (Gemini) that only *chooses tools*, replies in Tunisian Derja, and a voice (Gemini, then Azure, then Piper on this computer). It reads and prepares through the backend; the user confirms in the app with the usual signature.

1. `py -3.12 scripts/setup.py` installs it (`npm ci` in `api/`) and `serve.py` generates `VOICE_SERVICE_SECRET` in `server/.env`.
2. Copy `api/.env.example` to `api/.env` and set `GEMINI_API_KEY` (free key at aistudio.google.com/apikey). Optional: `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION` for a Tunisian voice when Gemini's free quota is used up.
3. `py -3.12 scripts/serve.py` starts the backend **and** the voice service (port 3000). Allow it through the firewall on private networks: the phone connects to it directly.
4. In the app, the first message asks the user to accept « l'assistant en ligne » (the model receives their words, never their balances).

**Wake word.** A spoken command must start with **« Credo »** (« Credo, 9addech 3andi flous ? », « كريدو، قداش عندي فلوس »). Without it nothing is done and the app says so; typed messages need no wake word, and an answer to a question CreDo just asked (« quel Ahmed ? ») does not either. It is not a security measure: money is still protected by the signed confirmation. `WAKE_WORD=off` in `api/.env` disables it.

**Voice quota.** Gemini's free tier allows only about ten voice requests a day per model. CreDo makes one request per answer and tries the three voice models in turn; when all are used up the answer is read by Piper on this computer (Standard Arabic) or the phone's own voice. For a Tunisian accent that never runs out, give `api/.env` an Azure Speech key (free tier: 500 000 characters a month): it is then tried first.

Without a key the service is not started: the assistant screen says so and typed messages use the simplified rules below.

Everything below configures that **simplified mode** and the backend's own speech engines.

| Need | Setting in `server/.env` |
|---|---|
| Nothing (default) | Fixed rules understand typed commands; speech recognition and the fallback voice run on this computer |
| A language model online | `GROQ_API_KEY=…`; each user must also accept « Assistant en ligne » in Consentements |
| A language model on this computer | `py -3.12 scripts/fetch_models.py llm`, then `serve.py --llm`. **On the development PC Windows refused to run this executable**; any other OpenAI-compatible server works through `ASSISTANT_LLM_URL` |
| Tunisian voices (instead of a Standard Arabic one) | `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` (adapter never exercised) |

After configuring a model, measure it before showing it:

```powershell
& $py manage.py eval_assistant --engine llm --show-errors
```

### Showing the assistant

| Say or type | Expected |
|---|---|
| « Combien Adam a dépensé ce mois ? » | amount, category, receipts |
| « Envoie 5 dinars à Adam » | a card; nothing moves until confirmed |
| « Envoie 5000 à Adam » | asks: dinars or millimes |
| « Paie la facture STEG » | card for the seeded bill |
| « قداش عندي؟ » (language « Derja ») | balance in Derja |
| As the teen: « Quel est le solde de Leïla ? » | refused |

### The stolen-password demonstration

```powershell
$py = "$env:LOCALAPPDATA\CreDo\venv\Scripts\python.exe"
& $py scripts/demo_takeover.py http://127.0.0.1:8000     # two simulated phones, a new fictional account
```

With real phones: sign in with the demo parent on a third phone, then follow the alert on the first.

## 6. Tests

```powershell
$py = "$env:LOCALAPPDATA\CreDo\venv\Scripts\python.exe"
cd server;       & $py -m pytest -q;  & $py manage.py check_ledger
cd ../apps/mobile; npm run typecheck;  npm test
npx expo-doctor
```

Measurements (results are written to `server/evaluation/results/`):

```powershell
cd server
& $py manage.py eval_assistant --show-errors      # typed commands
& $py manage.py eval_voice real --clips 25        # public recordings, downloads them once
& $py manage.py eval_voice commands               # spoken commands with synthetic voices
& $py manage.py eval_lipsync                      # mouth shapes against phoneme timings
& $py manage.py eval_voice recordings <folder>    # your own consented recordings
```

Browser journeys: `scripts/e2e/README.md`.

PostgreSQL must be running (`py -3.12 scripts/db.py start`). Face smoke tests are skipped without the models and sample photos that `setup.py` downloads.

## 7. Configuration

All settings are in `server/.env` (see `server/.env.example`). **Never commit it.** Losing `FACE_TEMPLATE_KEY` makes enrolled faces unreadable.

## 8. Troubleshooting

| Symptom | Check |
|---|---|
| « Serveur injoignable » | Backend running? Same Wi-Fi? Firewall? Address in the app |
| Avatar shows an error or stays loading | Open the assistant once on the phone, then read the end of `%LOCALAPPDATA%\CreDo\avatar-diagnostics.log`: it records what the 3D view did. `manage.py fetch_avatar_assets` rebuilds the files |
| Everything is slow or times out | Check free memory: speech uses 1 to 3 GB. Restart `serve.py`; close other programs |
| « Modèles absents » | `manage.py fetch_face_models` |
| First face photo takes several seconds | Models load on first use |
| « Tournez la tête vers votre gauche » only accepts the other side | Set `FACE_YAW_LEFT_SIGN=-1` in `.env` and restart |
| PostgreSQL does not start | See `%LOCALAPPDATA%\CreDo\postgres.log` |
| « Le service vocal n’est pas joignable » | Is `GEMINI_API_KEY` in `api/.env`? Does `serve.py` print « Voice service on port 3000 »? Is the firewall allowing it (phone and computer on the same network)? |
| Voice answers are slow or silent | Gemini's free voice quota is small; add an Azure key or accept the Piper voice (Standard Arabic) |
| Error 4551 « stratégie de contrôle d'application » | Windows refused a downloaded program or library. Do not force it; use the fallbacks above |
| Avatar speaks with the phone's voice | The service had no voice left (quota) or the 3D view failed; the text is always shown |
| No sound on iPhone | Silent switch and volume; touch the avatar once |
| Port 8081 busy | That is Expo; the local model uses 8091 |
