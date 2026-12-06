# CreDo

A family wallet prototype for Tunisia (see [docs/JURY_BRIEF.md](docs/JURY_BRIEF.md) for the answers to the jury's remarks): pocket money, QR payments, parent approvals, savings, a talking 3D avatar assistant (text and voice) and experimental face verification.

**Demonstration only. No real money, no bank, no real customer data.**

| Folder | Content |
|---|---|
| `apps/mobile/` | Expo SDK 58 app (TypeScript), runs in Expo Go |
| `server/` | Django 5.2 backend: PostgreSQL ledger, family, assistant, avatar, face analysis, and the door the voice service uses |
| `api/` | Voice AI service (Node/TypeScript): speech in, language model and tools, derja replies, voice out. Reads and prepares through `server/`, never moves money |
| `ml/`, `eval/`, `web/` | Derja speech-recognition training and evaluation, and the standalone demo page of the voice service |
| `scripts/` | Setup, local PostgreSQL, model download, run, demo, browser checks |
| `docs/` | Product, architecture, API, security, AI and voice results, status |
| `kashy/` | The team's original HTML mockup (design reference) |

## Quick start (Windows)

```powershell
py -3.12 scripts/setup.py          # once: database, packages, models, avatar, demo data
py -3.12 scripts/serve.py          # terminal 1: backend on port 8000, and the scheduler
cd apps/mobile; npx expo start     # terminal 2: scan the QR with Expo Go
```

Setup downloads about 4 GB of speech models; `--no-voice` skips them and the assistant stays usable by text.

- Instructions, demo accounts, iPhone notes: [docs/SETUP.md](docs/SETUP.md)
- What works, what does not, what needs a phone: [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md)
- How reliable the assistant and voice are, with measurements: [docs/AI_AND_VOICE_RELIABILITY.md](docs/AI_AND_VOICE_RELIABILITY.md)
- Libraries, models and licences: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

## Voice assistant

The assistant screen talks to the voice service in `api/` over a WebSocket: press the microphone or type; CreDo answers in Tunisian Derja (arabizi on screen, voice out) and the 3D avatar speaks it. The service **prepares** transfers, bills, QR requests and family actions as proposals from the backend; nothing moves until the user taps, retypes a dictated amount and signs with the device. Setup: [docs/SETUP.md](docs/SETUP.md) §5. Protocol and integration notes: [docs/INTEGRATION.md](docs/INTEGRATION.md).

```bash
cd api && npm ci && npm test        # 292 tests; the model is scripted, no key needed
```

`api/` can still run on its own with demo data (`api/.env` without `CREDO_BACKEND_URL`): see [api/.env.example](api/.env.example) and the original notes in `docs/`.
