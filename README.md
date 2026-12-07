<div align="center">

<img src="assets/credo-icon.svg" alt="CreDo app icon" width="120" />

# CreDo كريدو

**A family wallet that speaks Derja. Teens learn to pay, parents stay in control, and the AI never touches the money.**

A 25-hour hackathon project for families in Tunisia.

[Quick start](#quick-start) · [How it works](#how-it-works) · [Security](#security-and-privacy) · [Documentation](#documentation)

</div>

---

> [!NOTE]
> CreDo is a hackathon prototype. **No real money, no bank, no real customer data.** Shops, bills and balances are fictional. Face and voice checks are experimental and can be fooled; they are an extra condition on top of the device signature, never a replacement for it. Most testing was automated or in a desktop browser, with very little on a real phone.

## The problem

A Tunisian teenager has no simple way to pay for things or to learn how to manage money. Parents have no safe way to give them that freedom short of handing over cash or their own card. Few financial products speak the language families actually use at home: Derja, mixed with French.

## The solution

CreDo is one wallet for the whole family:

- **Parents set the frame.** They pair each child's phone, schedule pocket money, set limits and blocked categories, and can freeze a wallet at any time.
- **Teens pay by QR.** The shop's code carries the price and works once. Anything over the limit waits for a parent's signed approval.
- **A 3D avatar answers.** Ask by text or voice in French, Derja or English. It reads the real ledger and *prepares* actions.
- **The AI explains, the code calculates.** Every figure comes from the ledger. Nothing moves until the user confirms, and sensitive actions are signed by the phone.

## Features

| Role | What they get |
|---|---|
| **Parent** | Balance and transfers, pocket money (one-off, daily, weekly or monthly), per-payment and daily limits, blocked categories, approvals, freeze, bills with reminders, budgets, spending insights, device and session control, security alerts. |
| **Teen** | Their own wallet and PIN, QR payments, money requests, savings goals, allowance history and a plain explanation of the rules that apply to them. |
| **Shop** (demo) | A till page that turns a price into a single-use QR code and follows it live: waiting, scanned, paid or expired. |

Highlights:

- **Voice assistant.** Say « Credo » followed by a request. It answers in Tunisian Derja, with arabizi on screen and a spoken reply that moves the avatar's lips.
- **Voice ID.** Spoken requests are checked against the owner's enrolled voice *before* any transcription or language model. A different voice is refused. See [docs/VOICE_ID.md](docs/VOICE_ID.md).
- **Talking 3D avatar.** Built by hand or suggested from a selfie, then fully editable. The photo is not stored.
- **Face check.** Adults can register their face. It is then required for sensitive actions, and always from 200 DT.
- **Stolen-password protection.** A new device is quarantined and sees nothing until a trusted device approves it.
- **Login greeting.** Parents get a playful Derja reminder about a STEG or SONEDE bill, labelled as a demo.
- **Guided tour** of the whole app in French, including a three-minute jury version.

## How it works

```
 Phone (Expo)                        Voice service (Node, api/)          Language and speech providers
┌───────────────────────────┐  WS   ┌──────────────────────────────┐    ┌─────────────────────────────┐
│ wallet · family · pay     │◄─────►│ voice check → speech to text │───►│ Gemini (or Claude for text) │
│ assistant + 3D avatar     │       │ → model picks a tool         │    │ Azure Speech (optional)     │
│ device key, passcode      │       │ → Derja reply → voice        │    └─────────────────────────────┘
└─────────────┬─────────────┘       └───────────────┬──────────────┘
              │ HTTPS/HTTP JSON, signed actions     │ reads and prepares only (shared secret)
              ▼                                     ▼
┌──────────────────────────────────────────────────────────────────┐
│ Django backend (server/)                                         │
│ accounts · devices · family · payments · qr · planning · insights│
│ assistant · avatar · face · voice (Whisper, Piper) · voiceid     │
│                  ledger: double entry, append-only               │
└─────────────────────────────────┬────────────────────────────────┘
                                  │
                             PostgreSQL 17
```

### From a sentence to a payment

| Step | What happens | Who decides |
|---|---|---|
| 1. Speak | « Credo, ab3ath 20 dinar l Adam » | User |
| 2. Voice check | The recording is compared with the owner's voice. No match, no profile or an error: it stops here. | Backend |
| 3. Understand | Speech becomes text and the model picks **a tool**. It does no arithmetic. | Model |
| 4. Prepare | Code reads the amount from the user's own words, checks permissions and limits, and creates a proposal. | Code |
| 5. Confirm | A card shows the recipient and the amount. A dictated amount must be **typed again**. | User |
| 6. Execute | The phone signs that exact content, and the ledger posts it once. | Backend |

**Why so strict?** Speech recognition is wrong on about 1 word in 8 in French and 1 in 4 in Derja on public recordings. CreDo is built so that a voice mistake cannot move money. The measurements are in [docs/AI_AND_VOICE_RELIABILITY.md](docs/AI_AND_VOICE_RELIABILITY.md).

### QR payments

- The shop types the bill and gets a code **for that price**. The customer cannot change it.
- The first person to scan owns the code and has 3 minutes to pay. After that the code is dead for good.
- A code nobody scans expires after 5 minutes.

### Security and privacy

- Money is stored as integer millimes in a double-entry ledger whose postings always sum to zero. Idempotency keys stop a replay from paying twice.
- Sensitive actions are signed by the device key over their exact content. Changing the amount breaks the signature.
- Passwords use Argon2. Session tokens are stored hashed, and refresh tokens rotate with replay detection.
- Face and voice profiles are encrypted and can be erased at any time. Enrolment photos and recordings are not stored.
- With a Gemini key, accepted recordings and typed messages are sent to Google once the user has agreed to the online assistant. Set `STT_ENGINE=whisper` to keep speech recognition on your machine.
- There is **no liveness detection for voice**: a good recording or clone of the owner could pass.

The threat model and the known gaps are in [docs/SECURITY_AND_PRIVACY.md](docs/SECURITY_AND_PRIVACY.md).

## Quick start

### Prerequisites

| Tool | Version | Needed for |
|---|---|---|
| Windows | 10 or 11 | The setup scripts, which have only been tested there |
| Python | 3.12 | Backend and scripts |
| Node.js | 22.6+ | Mobile app and voice service |
| Expo Go | SDK 58 | Running the app on a phone |
| Free disk space | about 10 GB | Mostly speech models. `--no-voice` skips the largest ones |

PostgreSQL does not need to be installed. The setup script downloads a portable copy.

### Run the app

```powershell
# 1. Once: database, packages, models, avatar and demo family
py -3.12 scripts/setup.py

# 2. Terminal 1: backend on :8000, the scheduler, and the voice service on :3000 if a key is set
py -3.12 scripts/serve.py

# 3. Terminal 2: the app. Scan the QR code with Expo Go
cd apps/mobile
npx expo start
```

Sign in as the demo parent with `20 000 001` and the password that setup **prints once**. To pair the teen's phone, open Famille → Adam → Associer son téléphone. The shop till is at **http://localhost:8000/demo/till**.

### Turn on the voice assistant (optional)

```powershell
Copy-Item api/.env.example api/.env   # then set GEMINI_API_KEY in api/.env
```

Restart `serve.py` and look for "Voice service on port 3000". Without a key, typed messages still work through fixed rules.

### Configuration

Setup creates `server/.env` with random secrets. You create `api/.env` yourself. Both are git-ignored.

| Variable | File | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | `api/.env` | Language model, speech recognition and voice of the assistant |
| `ANTHROPIC_API_KEY` | `api/.env` | Claude as the language model instead of Gemini |
| `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` | `api/.env` | A Tunisian voice, tried before Gemini's |
| `WAKE_WORD` | `api/.env` | `off` removes the need to say « Credo » first |
| `DJANGO_SECRET_KEY`, `DB_PASSWORD` | `server/.env` | Generated by setup |
| `FACE_TEMPLATE_KEY` | `server/.env` | Encrypts face and voice profiles. Losing it makes them unreadable |
| `VOICE_SERVICE_SECRET` | `server/.env` | Shared by the backend and the voice service |
| `VOICEID_THRESHOLD` | `server/.env` | How close a voice must be to be accepted (default 0.55) |

Never commit real keys. The main options are explained in [server/.env.example](server/.env.example) and [api/.env.example](api/.env.example).

### Test

```powershell
# Backend (PostgreSQL must be running: py -3.12 scripts/db.py start)
cd server
& "$env:LOCALAPPDATA\CreDo\venv\Scripts\python.exe" -m pytest -q

# Voice service: the model is scripted, no key needed
cd ../api
npm run typecheck
npm test

# Mobile app
cd ../apps/mobile
npm run typecheck
npm test
```

Browser journeys against a real backend are described in [scripts/e2e/README.md](scripts/e2e/README.md).

## Tech stack

| Layer | Technology |
|---|---|
| Mobile | Expo SDK 58, React Native 0.88, React 19, TypeScript, Expo Router, TanStack Query |
| Backend | Python 3.12, Django 5.2, Django REST Framework, Waitress |
| Database | PostgreSQL 17 |
| Voice service | Node.js, TypeScript, Fastify, WebSocket, Zod |
| Language model | Gemini by default, Claude as an option, deterministic rules as the fallback |
| Speech | Gemini and Whisper (ONNX Runtime) for recognition; Gemini, Azure and Piper for voice |
| Identity checks | WeSpeaker for voice; YuNet, SFace and MediaPipe for face |
| Avatar | three.js and TalkingHead in a WebView, with audio-driven lip sync |
| Derja training | PyTorch, Transformers, Whisper LoRA |

## Project structure

```
CreDo/
├── apps/mobile/       Expo app: screens (app/), features, design system and tests
├── server/            Django backend, one folder per domain
│   ├── ledger/            Double-entry ledger, the only code that changes a balance
│   ├── accounts/ devices/ Sign-in, sessions, trusted devices, signed actions
│   ├── family/ payments/ qr/ planning/ insights/ notify/ audit/
│   ├── assistant/         Tools, amount parser, answer templates, proposals
│   ├── avatar/ face/      3D avatar stage, face check
│   └── voice/ voiceid/    Local speech engines, speaker verification
├── api/               Voice service: speech, language model, tools, Derja replies
├── web/               Standalone demo page of the voice service
├── ml/                Derja speech recognition: data, training, evaluation
├── eval/              1,000 test phrases and their runner
├── scripts/           Setup, database, model downloads, run, browser journeys (e2e/)
├── design/mockup/     The original HTML mockup
├── assets/            Branding
└── docs/              Product, architecture, security, measurements and screenshots
```

## Documentation

| Document | Contents |
|---|---|
| [docs/SETUP.md](docs/SETUP.md) | Full setup, phones, demo script and troubleshooting |
| [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md) | Who it is for, scope and rules |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, flows and design decisions |
| [docs/API_SPEC.md](docs/API_SPEC.md) · [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) | HTTP contracts and data model |
| [docs/SECURITY_AND_PRIVACY.md](docs/SECURITY_AND_PRIVACY.md) | Threat model, what is protected and what is not |
| [docs/VOICE_ID.md](docs/VOICE_ID.md) · [docs/FACIAL_AI.md](docs/FACIAL_AI.md) | Voice and face checks, with their limits |
| [docs/AVATAR_SPEC.md](docs/AVATAR_SPEC.md) | The talking avatar |
| [docs/AI_AND_VOICE_RELIABILITY.md](docs/AI_AND_VOICE_RELIABILITY.md) | Accuracy measurements |
| [docs/INTEGRATION.md](docs/INTEGRATION.md) | Using the voice service in another app (French) |
| [docs/JURY_BRIEF.md](docs/JURY_BRIEF.md) | Answers to the jury, point by point (French) |
| [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md) | What works, what does not, what still needs a phone |
| [ml/README.md](ml/README.md) · [eval/README.md](eval/README.md) | Training and evaluation (French) |

## Contributing

`main` is the integration branch. Work on a branch, run the tests of the part you changed, and open a pull request. Commit migrations with the model changes that generated them, and never edit a migration that has already been shared.

## Third-party software

Libraries, models, voices and their licences are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Piper, the local voice, is GPL-3.0, and several models were trained on research data. Read it before you redistribute anything.

## Branding

The CreDo mark is [assets/credo-icon.svg](assets/credo-icon.svg): a large arc sheltering a smaller one, for a family, with a saffron point.

---

<div align="center">

**CreDo**: *the AI explains, the code calculates, the family decides.*

</div>
