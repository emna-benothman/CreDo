# CreDo — Architecture

Design for a 25-hour build. One mobile app, one backend, one database. No microservices, queues or vector database.

> **Stage 3 status.** Built, including the assistant, voice and a talking avatar. §§1–10 are the Stage 1 design; **where they differ from §0, §0 describes the code.** The face pipeline is in `FACIAL_AI.md`.

## 0. As built in Stage 3

```mermaid
flowchart TB
  subgraph Phone[Phone — Expo Go]
    AS[Assistant screen<br/>text · microphone · confirm card]
    WV[WebView stage: user's avatar<br/>three.js + TalkingHead<br/>audio-to-viseme model]
    SEC[Device key + device passcode]
  end
  subgraph Server[Django on the demo computer]
    ASG[assistant<br/>guards → model or rules → tools → templates]
    VOI[voice<br/>Whisper on ONNX Runtime · Piper]
    PL[planning: allowances, savings, budgets, bills]
    INS[insights: deterministic analytics]
    CORE[accounts · devices · family · payments · ledger]
  end
  LLM[Optional language model<br/>Groq or a local OpenAI-compatible server]
  AS -- recording --> VOI
  AS -- text --> ASG
  ASG -. message only .-> LLM
  ASG --> CORE & PL & INS
  VOI -- audio of a server-written sentence --> AS --> WV
  AS -- signature --> SEC --> CORE
```

| Topic | Stage 1 design | Built | Why |
|---|---|---|---|
| Language model | Groq required | Optional (Groq or any OpenAI-compatible server) through Pydantic AI; deterministic rules by default | No key available; local runtime refused by Windows |
| Speech recognition | Azure, then Groq | Whisper on ONNX Runtime on the server; Derja fine-tune converted; Groq only as an option | No account; CTranslate2 refused by Windows; audio stays local |
| Speech synthesis | Azure with visemes | Piper on the server (no Tunisian voice); Azure adapter optional | No account |
| Speech processes | in the web server | two worker processes (`voice/worker.py`) with a time limit and restart | A synthesis call stalled and the web server stopped answering during testing |
| Lip sync | Azure viseme IDs | Audio-to-viseme model in the stage, from the actual audio | Works with any voice |
| Assistant tools | read and `prepare_*` only | also limits, freeze, bills; execution only through the confirmation endpoint | Stage 3 brief |
| Scheduling | — | no job server: requests and `run_scheduled --loop` | One process less |
| Notices | in-app inbox | inbox, plus local phone notifications while the app runs and scheduled bill reminders | No paid push |

Boundaries that hold in the code: only `ledger.post()` changes a balance; the model receives the user's message and role only; amounts are read by code from the user's words; nothing the assistant prepares runs without the confirmation endpoint, which uses the same services, rules and signatures as the buttons.

## 1. Recommendation in short

**An Expo SDK 58 app that runs in Expo Go, talking to a Django modular monolith with a PostgreSQL double-entry ledger. The language model only chooses which question or action the user means; the server computes and writes every answer. Speech goes through the server (Azure Speech, with fallbacks). The avatar is a three.js page (TalkingHead) in a WebView. Sensitive actions need a signature from an enrolled device.**

## 2. Components

```mermaid
flowchart TB
  subgraph Phone["Phone — Expo SDK 58, TypeScript"]
    UI[Screens<br/>wallet · family · pay · activity]
    AS[Assistant<br/>text + push-to-talk]
    SEC[Device key + local authentication]
    WV[WebView: avatar stage<br/>three.js + TalkingHead]
    CAM[Camera: QR]
  end
  subgraph Server["Backend — Django 5.2 LTS + DRF (demo laptop)"]
    ACC[accounts · devices · sessions]
    PAY[payments · approvals · qr]
    FAM[family · insights]
    LED[ledger]
    ASG[assistant: tools, parser, templates]
    VOI[voice: STT · TTS adapters]
    AVA[avatar: config, assets, stage page]
    AUD[notifications · audit]
  end
  DB[(PostgreSQL)]
  GQ[Groq: LLM, Whisper fallback]
  AZ[Azure Speech: STT, TTS, visemes]
  AVT[Avaturn embed — optional, adults]

  UI & AS -- HTTPS JSON --> Server
  SEC -- signatures --> ACC
  CAM --> UI
  CAM -- face photos, consented adults --> FACE[face: YuNet, SFace,<br/>MediaPipe, anti-spoof]
  FACE --> DB
  WV -- loads stage + model --> AVA
  AS <-->|postMessage| WV
  ACC & PAY & FAM & AUD --> DB
  PAY --> LED --> DB
  ASG --> FAM & LED & PAY
  ASG --> GQ
  VOI --> AZ
  VOI -.fallback.-> GQ
  WV -.selfie flow.-> AVT
```

### Boundaries that must not be crossed

1. Only `ledger.post()` changes a balance.
2. The language model has **no database access and no tool that writes money**. `prepare_*` tools create a proposal.
3. The phone never computes a balance, a limit check or a total that matters.
4. API keys (Groq, Azure) exist only on the server.
5. The WebView receives audio, visemes and appearance settings — never tokens, balances or names it does not need.

## 3. Mobile application

```
apps/mobile/
  app/                     expo-router routes
    (auth)/                login, register, pair, enrol-device
    (parent)/ (teen)/      tab layouts by role
  src/ui/                  design tokens and components      (M1)
  src/features/wallet/     balances, history, chart          (M1)
  src/features/family/     children, rules, approvals        (M4)
  src/features/assistant/  chat, recording, confirm cards    (M3)
  src/features/security/   device key, step-up, sessions     (M5)
  src/features/avatar/     WebView bridge, customiser        (M5)
  src/features/pay/        scanner, my QR                    (M5)
  src/api/                 generated types, client           (M2 schema, M1 client)
```

| Concern | Choice |
|---|---|
| Navigation | expo-router, separate tab sets for parent and teen |
| Server state | TanStack Query; poll approvals and notifications every 5 s while foregrounded |
| Tokens | `expo-secure-store`, this-device-only |
| Forms and parsing | zod; amounts typed as integer millimes immediately |
| Language | French first; all strings in one file per language |
| Offline | Read-only cached last view with its timestamp; **no offline payments** |

## 4. Backend

```
server/
  config/        settings, urls
  accounts/      users, auth, sessions, recovery        (M2)
  ledger/        accounts, journal, postings            (M2)
  payments/      top-ups, transfers, payments           (M2)
  notify/        inbox                                  (M2)
  audit/         append-only events                     (M2)
  family/        families, rules, approvals             (M4)
  insights/      deterministic summaries                (M4)
  assistant/     tools, intent, templates, feedback     (M3)
  voice/         STT and TTS adapters                   (M3)
  devices/       enrolment, step-up challenges          (M5)
  qr/            issue and resolve codes                (M5)
  avatar/        config, consent, assets, stage         (M5)
```

Layering: **views → services → models**. Business rules live in services, so the assistant calls exactly the same permission-checked functions as the REST views.

### Service contracts shared across members

```python
ledger.post(type, entries=[(account, millimes), ...], actor, idempotency_ref, meta) -> JournalTransaction
payments.pay(actor, from_account, qr_target, amount_millimes) -> Paid | NeedsApproval | Refused
family.evaluate(child, amount_millimes, merchant, at) -> Allow | Approve(reasons) | Deny(reasons)
devices.require_stepup(request, action, payload) -> raises StepUpRequired | returns VerifiedStepUp
insights.spending(viewer, subject, period, category=None) -> Summary(total, items, as_of)
notify.send(user, kind, ref)
audit.record(actor, action, object, outcome, meta)
```

## 5. Money

| Rule | Design |
|---|---|
| Unit | Integer **millimes** (1 TND = 1,000). `BIGINT` in the database, integer in JSON, formatted only for display |
| Double entry | Every transaction has ≥ 2 postings summing to 0 |
| Simulated money source | A system account `demo_funding`, the only one allowed to go negative |
| Atomicity | One database transaction: lock affected accounts with `SELECT … FOR UPDATE` in id order, re-check rules and funds, insert, update cached balances |
| Immutability | No updates or deletes of journal rows (enforced by a database trigger); corrections are reversing entries |
| Duplicates | `Idempotency-Key` header required; unique per user; same key with a different body is rejected |
| Daily limits | Computed inside the same lock, day boundaries in `Africa/Tunis` |
| Verification | `manage.py check_ledger` recomputes balances and sums |

## 6. Key flows

### 6.1 Payment by QR

```mermaid
sequenceDiagram
  participant T as Teen app
  participant S as Server
  participant D as Database
  T->>S: POST /qr/resolve {code}
  S-->>T: merchant, amount (from server record)
  T->>T: confirmation screen, tap
  T->>S: POST /payments (Idempotency-Key)
  S->>D: begin · lock accounts
  S->>S: family.evaluate()
  alt allowed
    S->>D: journal + postings, commit
    S-->>T: 201 paid
  else needs approval
    S->>D: approval request (no money moves), commit
    S-->>T: 202 waiting for parent
  else refused
    S-->>T: 403 with reason
  end
```

### 6.2 Parent approval with step-up

```mermaid
sequenceDiagram
  participant P as Parent phone (trusted)
  participant S as Server
  P->>S: POST /stepup/challenges {action: approval.approve, ref}
  S-->>P: challenge id, nonce, payload, human summary, 90 s
  P->>P: show summary → device authentication → sign
  P->>S: POST /approvals/{id}/approve {challenge_id, signature}
  S->>S: verify session trusted, signature, challenge unused, payload hash
  S->>S: lock · re-check rules and funds · ledger.post
  S-->>P: executed
```

Rules are re-checked at execution time: a request can expire or the balance can change while it waits.

### 6.3 Voice command

```mermaid
sequenceDiagram
  participant U as App
  participant S as Server
  U->>U: hold to talk (expo-audio)
  U->>S: POST /voice/transcriptions (audio, language)
  S->>S: STT, then discard audio
  S-->>U: transcript + confidence band
  U->>U: user sees and may edit the text
  U->>S: POST /assistant/messages {text}
  S->>S: LLM picks one tool + arguments
  S->>S: validate, parse amount, check permission, compute
  S-->>U: templated answer + sources, or proposal card
  U->>S: POST /assistant/actions/{id}/confirm  (tap; step-up if required)
```

### 6.4 Avatar speech

App → `POST /voice/speech {message_id}` → server synthesises with Azure, collects viseme events → returns audio plus `visemes/vtimes/vdurations` → app posts them to the WebView → `head.speakAudio(...)`. Only server-rendered answer texts can be synthesised, which protects the free quota from abuse.

## 7. Degraded modes

| Failure | Behaviour |
|---|---|
| LLM unreachable or over quota | Rules parser for the supported intents; banner « mode simplifié » |
| Azure STT unavailable | Groq Whisper; then keyboard |
| Azure TTS unavailable | System voice via `expo-speech` with generic mouth movement; text always shown |
| WebView or WebGL fails | Static avatar snapshot; assistant keeps working |
| Selfie service fails | Manual creator |
| Tunnel down | Laptop hotspot and LAN address |
| Everything | Recorded backup video |

## 8. Environments and delivery

| Item | Choice |
|---|---|
| Development | Each developer: Django locally, Expo Go on their phone |
| Shared demo | Demo laptop runs Django (Waitress 3.0.2) and PostgreSQL; **cloudflared quick tunnel** gives HTTPS without an account or deployment. The URL changes at each start; the app reads it from a settings screen. Quick tunnels have no uptime promise |
| Secrets | `.env` on the server, never committed; `.env.example` committed |
| Reset | `manage.py seed_demo --reset` |
| CI (optional) | Linux job running tests; macOS job only for the tier B build |

## 9. Technology choices and why

| Layer | Choice | Reason | Main alternative and why not | If it fails |
|---|---|---|---|---|
| Mobile | Expo SDK 58 + TypeScript | Only practical iOS route from Windows; current SDK is what the store Expo Go supports | Flutter or bare React Native: need native builds for iPhone | Tier B build; Android phone |
| Backend | Django 5.2 LTS + DRF | Transactions, auth, admin, Python speech SDK | Supabase: money logic in SQL and a second server anyway | — |
| Database | PostgreSQL | Row locks and constraints that make the ledger claim true | SQLite: single writer; acceptable emergency fallback with immediate transaction mode | SQLite, stated openly |
| Ledger | Own double-entry module | Small, testable, millimes-native | Libraries: GPL, decimal-based or separate service | — |
| Sessions | Hashed opaque tokens bound to a device | Instant revocation | JWT: revocation is awkward | Knox |
| Device proof | ECDSA P-256 signatures | Same server check for software and Secure Enclave keys | Passkeys: need domain association | Tier A software key |
| Assistant | Groq `gpt-oss` tool selection + server templates | Free, no retention by default; numbers cannot be invented | Free Gemini: data used by Google | Rules parser |
| Speech | Azure Speech via server | Only option found with Tunisian recognition **and** Tunisian voices **and** visemes, within a free tier | Whisper only: no Tunisian TTS | Groq Whisper, local Derja model, system voice |
| Avatar | TalkingHead in WebView | MIT, lip sync built in, works with Expo Go's WebView | expo-gl: rebuild lip sync; Filament/WebGPU: native build | Static snapshot |
| Avatar creation | CC0 MPFB model, manual; Avaturn optional | Free and legal to store | MetaPerson: business account, US$800/month | Manual only |
| QR | `expo-camera` + `react-native-qrcode-svg` | In Expo Go, maintained | — | Type a short code |
| Face verification | Server-side: OpenCV YuNet and SFace, MediaPipe landmarks, small anti-spoof model | Works with Expo Go's camera; permissive model licences; template stays on the server | On-device libraries need our own iOS build; InsightFace weights are research only | Leave the requirement off |
| Notices | In-app inbox with polling | Push is not dependable in this setup | Remote push: needs own build, likely paid on iOS | — |

## 10. Technical risks

| # | Risk | Likelihood | Impact | Mitigation | Decision point |
|---|---|---|---|---|---|
| R1 | Expo Go SDK 58 does not run on a team iPhone, or Expo's membership route is required | Medium | Critical | Test first; tier B; tier C; Android | Before H0 |
| R2 | Avatar crashes or stutters in iOS WebView | Medium | High | Compress to ≤ 8 MB, one WebGL context, pause when hidden, snapshot fallback | H4 |
| R3 | Derja recognition too weak | High | Medium | French is the demo language; Derja labelled bêta; editable transcript | H14 |
| R4 | No Azure account | Medium | High for voice | Groq STT, local model, system voice, HeadAudio | Before H0 |
| R5 | No Face ID in Expo Go | Certain in tier A | Medium | Device passcode via the system prompt; say so; Face ID only in tier B | H4 |
| R6 | Software device key weaker than hardware key | Certain in tier A | Medium (prototype) | Label the key tier in data and UI; do not claim hardware protection | — |
| R7 | LLM free-tier token limit | Medium | Medium | Short prompts, per-developer keys, rules fallback, rehearse demo phrases | H18 |
| R8 | Avaturn unavailable, or export lacks mouth shapes | Medium | Low (P1) | Server-side check of every import; manual path | H11 |
| R9 | Scope too large for 25 h | High | Critical | P0/P1 split, cut order, feature freeze at H19 | H11, H18 |
| R10 | Venue network blocks tunnel or APIs | Medium | High | Phone hotspot; offline video | H0 |
| R11 | Audio session quirks (record then play, silent switch, WebView autoplay) | Medium | Medium | Early spike; user gesture unlocks audio | H11 |
| R12 | Azure audio format on Android | Low (iOS-first) | Low | iPhone records 16 kHz linear PCM; Android uses Groq fallback | — |
| R13 | Legal: children's data, biometrics, transfers | Certain for any real launch | Blocking for production | Fictional data only; adults' own voices with consent; legal work before any pilot | — |
| R14 | Incumbents already offer teen controls | Certain | Pitch risk | Lead with ask-with-receipts and takeover resistance | Pitch |
| R15 | Face verification fooled (rendered faces were accepted by the anti-spoof model in some tests) | High | High if over-claimed | Never sole authorisation; label experimental; test attacks on phones and report | Before the pitch |
