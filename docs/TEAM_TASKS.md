# CreDo — Team tasks (5 members, 25 hours)

Each member owns a vertical: their backend module, their screens and their tests. One owner per directory; others ask rather than edit. Hour figures are **estimates**, assuming the pre-flight checks were done. About 20 working hours per person remain after rest, meals and integration; P0 plans use 14–16.

## 0. Ownership as built in Stage 2

Stage 2 produced one consistent codebase along these boundaries. From now on each owner maintains and extends their folders; change another's folder by asking.

| Owner | Backend (`server/`) | App (`apps/mobile/`) | Next |
|---|---|---|---|
| M1 | — | `app/(auth)`, `app/(tabs)/home,activity,profile`, `app/transaction`, `src/ui`, `src/features/wallet` | Device testing, polish, strings file |
| M2 | `config`, `common`, `accounts`, `ledger`, `payments`, `notify`, `audit` | `src/api` | Export and deletion; auto-lock with M1 |
| M3 | (`assistant`, `voice`: not started) | (`src/features/assistant`) | Assistant and voice |
| M4 | `family`, `insights` | `app/(tabs)/family`, `app/child`, `app/add-child`, `src/features/family` | Savings goal, schedules |
| M5 | `devices`, `qr`, `avatar`, `face` | `src/features/avatar,face,pay,security`, `src/security`, `app/scan,confirm-payment,send,security,face,avatar,quarantine`, `app/(tabs)/pay` | Phone tests of camera, avatar and face; calibration |

`scripts/` is shared (integration: M5). M5 now carries face analysis too: **move face testing and calibration to M3 or M4 if voice slips**.

### Stage 3 additions

| Owner | New code to maintain | Next |
|---|---|---|
| M3 | `server/assistant`, `server/voice`, `server/evaluation`, `src/features/assistant`, `app/(tabs)/assistant` | Native-speaker review of Derja and Arabic word lists and templates; record the consented speech set; configure and measure a language model |
| M4 | `server/planning`, `server/insights`, `app/savings,insights,rules`, allowance and category controls | Device testing of the family journeys |
| M5 | `avatar/stage.html`, avatar snapshots, `scripts/e2e`, `scripts/demo_takeover.py` | Phone tests: stage load, audio, lip sync, silent switch |
| M1 | `src/features/notify`, navigation | Local notifications on a phone; strings file |
| M2 | `accounts` password and session changes | Export and deletion; auto-lock with M1 |

## 1. Ownership map

| Member | Mission | Backend | App | P0 |
|---|---|---|---|---|
| **M1** | Mobile application, interface, experience | — | `app/` shell, `src/ui`, `features/wallet`, auth screens, inbox, settings | ~14 h |
| **M2** | Backend, database, financial transactions | `config`, `accounts`, `ledger`, `payments`, `notify`, `audit` | — | ~15.5 h |
| **M3** | AI assistant and voice | `assistant`, `voice` | `features/assistant` | ~15.5 h |
| **M4** | CreDo Family, permissions, financial intelligence | `family`, `insights` | `features/family` (both roles) | ~15 h |
| **M5** | Avatar, device security, QR, integration | `devices`, `qr`, `avatar` | `features/avatar`, `features/security`, `features/pay` | ~16 h (+3 h selfie) |

## 2. Tasks

### M1 — Mobile and experience

| Task | h | Done when |
|---|---|---|
| Expo SDK 58 project, routing by role, API client from generated types | 2 | Runs on two iPhones |
| Design tokens (navy, teal, saffron; light and dark) and components: button, card, amount, sheet, empty, error, loading | 2.5 | Used by M3, M4, M5 |
| Sign-up, login, pairing screens (security calls via M5) | 2 | Against real API |
| Home, wallet, hide balance, history with search and filters, receipt | 4 | Seeded data, no hard-coded values |
| Weekly spending chart | 1 | Matches `/insights/spending` |
| Notification inbox and polling | 1 | |
| Demo banner, French strings, polish, accessibility pass | 1.5 | |
| P1: English strings | | |

### M2 — Backend and money

| Task | h | Done when |
|---|---|---|
| Django project, PostgreSQL, settings, OpenAPI | 1.5 | Schema published at H2 |
| Users, register, login, refresh, sessions, lockout | 3 | Quarantine flag honoured |
| Ledger module, constraints, immutability trigger, `check_ledger` | 3.5 | Sum-zero, no overdraft and concurrency tests pass |
| Top-up, allowance, payments, idempotency | 3.5 | Double submit moves money once |
| Notifications, audit, security events | 1.5 | |
| `seed_demo --reset` | 1.5 | Reset under 1 minute |
| Permission and isolation tests (with M4); export and delete (P1) | 1 | |

### M3 — Assistant and voice

| Task | h | Done when |
|---|---|---|
| Tool schemas, validation, French templates | 3 | Read intents answered with sources |
| Amount and date parser with tests | 2 | All rows of the amount table pass |
| Groq tool selection, rules fallback, mode indicator | 2.5 | Works with the network call disabled |
| Assistant screen, proposal and clarify cards, confirm | 3 | Proposal executes only on tap |
| Recording, transcription adapter, confidence bands | 2.5 | |
| Speech synthesis adapter with visemes | 1.5 | Avatar speaks (with M5) |
| Evaluation sets and measured results | 1 | Table filled honestly |
| P1: Derja templates and voice | | |

### M4 — Family, permissions, intelligence

| Task | h | Done when |
|---|---|---|
| Family, rules model, `family.evaluate` with tests | 3.5 | Limits, day boundary, freeze, categories |
| Approval lifecycle, expiry, execution through M2's service | 3 | Concurrent approve executes once |
| Deterministic insights | 2 | Totals equal ledger sums |
| Parent screens: children, rules, approvals | 3.5 | |
| Teen screens: remaining today, request money, request status | 2 | |
| Permission matrix tests, second-family isolation | 1 | Matrix in `DATABASE_SCHEMA.md` §8 covered |
| P1: savings goal; scheduled allowance | | |

### M5 — Avatar, device security, QR, integration

| Task | h | Done when |
|---|---|---|
| Devices, enrolment with number matching, step-up verification, recovery codes | 3.5 | Replay and wrong-payload tests fail as expected |
| Client key, local authentication, signing; quarantine and security centre screens | 3 | Stolen-password scenario works |
| QR issue and resolve; scanner and "my code" | 2 | Foreign codes refused |
| Avatar stage page and bridge | 3.5 | Speaks with supplied visemes |
| Customiser, save, snapshot | 2.5 | Same avatar in assistant |
| Demo laptop, tunnel, integration checkpoints | 1.5 | Each checkpoint recorded |
| P1: selfie import and GLB check (3 h); tier B build | | |

M5 is the most loaded role. Cut order for M5: selfie → tier B build → glasses and extra options → recovery-code regeneration screen. M5 coordinates integration but **does not fix other members' code**.

## 3. Integration points

| ID | Provider → consumer | Contract | Frozen / working |
|---|---|---|---|
| I1 | M2 → all | OpenAPI schema, error format, money rules | H2 / H5 |
| I2 | M1 → M3, M4, M5 | UI components and navigation | H3 / H5 |
| I3 | M2 → M4, M5, M3 | `ledger.post`, `payments.pay`, `notify.send`, `audit.record` | H2 / H7 |
| I4 | M4 → M2 | `family.evaluate(teen, amount, merchant, at)` | H2 / H7 |
| I5 | M5 → M2, M4, M3 | `devices.require_stepup` and app `signStepUp(action, params)` | H2 / H9 |
| I6 | M4 → M3 | `insights.*`, `family` read services | H3 / H10 |
| I7 | M5 ↔ M3 | WebView bridge; `/voice/speech` payload | H2 / H14 |
| I8 | M5 → M2 | QR resolve result consumed by `payments.pay` | H2 / H9 |
| I9 | M1 ↔ M5 | Login result `trust` routes to quarantine screens | H2 / H9 |

Until a provider is ready, consumers use a stub returning the documented example.

## 4. Pre-flight tasks (only if the rules allow work before the clock)

| Task | Owner |
|---|---|
| Expo Go SDK 58 on every iPhone; tunnel test | M1 + all |
| PostgreSQL on demo laptop; Python 3.13 environments | M2 |
| Groq keys per developer, check console quotas, enable zero data retention; Azure account and one ar-TN and one fr-FR synthesis with visemes | M3 |
| Native-speaker review of the amount rules; utterance lists; recording consents | M4 + M3 |
| Avatar load test on iPhone; MPFB exports and compression; Avaturn export test | M5 |
| Tier B unsigned build trial (time box 4 h) | M5 + M1 |

If pre-flight is forbidden, these become H0–H3 work and P1 is dropped immediately.

## 5. Working rules

- Branch per feature, small merges into `main`, never force-push.
- A task is done when it works on a real phone against the real backend.
- Ask for help after 45 minutes blocked.
- At each checkpoint: merge, `seed_demo --reset`, run the demo script as far as it goes.
- Shared pitch: M1 demo driving, M2 money integrity, M3 AI limits, M4 family and bank value, M5 security and avatar.
