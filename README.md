# CreDo

A family wallet prototype for Tunisia: pocket money, QR payments, parent approvals, savings, a talking 3D avatar assistant (text and voice) and experimental face verification.

**Demonstration only. No real money, no bank, no real customer data.**

| Folder | Content |
|---|---|
| `apps/mobile/` | Expo SDK 58 app (TypeScript), runs in Expo Go |
| `server/` | Django 5.2 backend: PostgreSQL ledger, family, assistant, voice, avatar, face analysis |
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
