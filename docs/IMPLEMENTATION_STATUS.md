# CreDo — Implementation status, end of Stage 3

5 December 2026. **No test has been run on a physical phone.**

## 1. How things were checked

| Check | Result |
|---|---|
| Backend tests (`pytest`, real PostgreSQL, real speech and face models) | **232 passed** |
| App type check and unit tests | passed; 12 tests |
| `expo-doctor` | 20/20 |
| iOS JavaScript bundle (export) | builds |
| Browser journeys in **headless Edge, web build**, real backend, separate parent, teen and intruder profiles | 16 journeys. Last three runs: **16/16, 15/16, 16/16** (see §5). No page errors |
| Stolen-password script with two simulated phones | every step as expected |
| Ledger consistency after the journeys | 0 discrepancy |
| `pip-audit` | no known vulnerability |
| `npm audit` (production) | 3 moderate in Expo's tooling, unchanged since Stage 2 |
| AI, voice and lip-sync measurements | `AI_AND_VOICE_RELIABILITY.md` §6, `AVATAR_SPEC.md` §0.1 |

The web build is a **test harness**: keys in `localStorage`, no passcode or Face ID prompt, an iframe instead of a WebView, a synthesised recording as the microphone, no phone notifications.

## 1b. First test on an iPhone (6 December)

| Reported | Found | Changed | Still open |
|---|---|---|---|
| Avatar does not work | No avatar was ever saved; nothing recorded why | Diagnostics log, lighter phone model, silent-switch and blocked-sound handling, no reload loop, visible reason | **Cause unknown until the phone is tried again** |
| Chat window laggy and impractical | Tiny conversation area under a tall header and tab bar; whole screen redrawn per keystroke; 3D view running in the background; a speech process holding 1.9 GB on the laptop | New layout (settings in one button, avatar shrinks and tab bar hides while typing), input isolated, 3D paused off screen, synthesis memory halved | Not re-tried on the phone |
| Chatbot not working well | Greetings (« عالسلامة وينك », « Wnk ») not understood; no memory of its own question; empty new account | Greetings and thanks in four languages, tappable examples, one-step follow-up, guidance on an empty account | **Still fixed rules**: free conversation needs a language model |

## 1c. Jury remarks (7 December)

Answers point by point: [JURY_BRIEF.md](JURY_BRIEF.md). Code changes:

| Remark | Change | Checked | Limits |
|---|---|---|---|
| Shop QR: price inside, single use | `qr/` : till (`/demo/till`, `POST /till/charges`), first scanner owns a code, 3 minutes to pay, then dead; my own code is replaced once scanned; migration `qr.0002` | `tests/test_qr.py` (12) and the wallet, concurrency, planning, assistant tests updated | Demo till prints its keys (`DEMO_TILL`); not tried with a phone camera |
| Account questionnaire | 8-step wizard, server-validated answers that drive profile, protection and next steps; migration `accounts.0004` | `tests/test_auth.py`; type check | Not seen on a phone |
| Avatar: no female default, selfie suggestion | Style chosen first; `POST /avatar/from-selfie`; short hair grown from the skull; fairer skin tint | `tests/test_avatar.py`, `tests/test_face_models.py`; stage rendered in headless Edge for the 3 styles | One body model; glasses not detected; skin follows photo light |
| Verify vs register face | Face screen rewritten around the two states; shared `FaceFlow` | type check | Not seen on a phone |
| Parent account taken over | Face requirement switched on at registration of the face; always asked from 200 DT; alert on a failed check | `tests/test_face.py` | Spoofing limits as before |
| Learning data | `manage.py export_learning_set` (consented, de-identified) | `tests/test_assistant.py` | Still no automatic learning, by design |

| Voice: wake word « Credo » | Spoken commands must start with it (`api/src/voice/wake.ts`); microphone permission asked in the app | 347 service tests; live run on a real backend with the real model, 5 of 5 cases as expected: `scripts/e2e/voice_live_prep.py` then `voice_live_check.mjs` (natural recorded voices, not a person at an iPhone microphone) | Recogniser writes « Crédo », « Crido », « crédit » (all accepted); telling it the wake word makes it invent the word, so it is not told; Gemini free voice quota ≈ 10 a day; Tunisian accent needs an Azure key |

After updating, run `py -3.12 scripts/setup.py` (two migrations) and restart the backend and Expo.

## 2. Stage 3 brief, item by item

| Brief | Delivered | Missing or limited | Needs a phone |
|---|---|---|---|
| **1. Assistant** | Connected to the ledger through permission-checked tools; text answers with receipts; proposals for transfers, bills, payment and money requests, pocket money, limits, freeze; confirmation, signature, audit | **No real language model has been run**: default is a rules engine for a limited set of phrasings. Groq or another server can be configured | — |
| **2. Talking avatar** | The user's avatar speaks server audio; audio-driven mouth; blink, states, interruption; picture reused across the app | Mouth shapes approximate (p/b/m closures 53–79 %); one female base; male Arabic voice | **WebView load, memory, heat, sound, silent switch** |
| **3. Voice** | Voice service `api/` (merged from branch `aivocal`): push-to-talk recording, Whisper on this computer, language model chooses tools, derja replies, sentence-by-sentence voice into the 3D avatar, barge-in, text at any time; proposals confirmed in the app. Checked against the real backend with a scripted model (`scripts/e2e/voice_bridge_check.mts`, `voice_journey.mjs`) | **Never run with a real Gemini key, a real Tunisian voice, or on a phone**; the derja Whisper fine-tune of `ml/` is not wired (the backend's own Whisper is used); weekly/monthly child limits and unfreezing stay in the app screens; no WAV/VAD hands-free mode in the app (push-to-talk only) | **Microphone, audio session after recording** |
| **4. Family** | Add, rename, close a child; balances; one-off and daily, weekly, monthly allowances; per-payment and daily limits; blocked categories; approvals; freeze; alerts; teen rules screen, allowance history, savings goals, QR | One parent per family; no weekly or monthly spending limit; allowances need the server running (missed dates paid once) | Pairing by scanning |
| **5. Account protection** | Quarantine of new devices, alerts (logins, repeated failures, teen pairing, security changes), session list, revoke one or all, password change, signed sensitive actions, lockouts, phone without a lock refused | **Face ID is not available in Expo Go**; software key; no push, so alerts are seen when the app is open; no auto-lock | **Passcode prompt and its cancellation** (logic unit-tested only) |
| **6. Analytics** | Categories, monthly report, income and spending, six-month trend, budgets, savings progress, unusual and recurring spending, own-category correction | Simple stated rules, not a model; needs history | — |
| **7. Awareness** | Tips built from the wallet's figures; plain explanations of limits; needs and wants split (heuristic) | French and the assistant languages only; not tested with teenagers | — |
| **8. Quality** | Feedback with consent, scrubbing, 90-day retention; held-out command set; evaluation commands | No automatic learning (by design) | — |
| **9. Notifications** | In-app inbox; phone alerts while the app runs; bill reminders scheduled on the phone | **No push** | **All phone notifications** |
| **10. Testing** | See §1 | Biometric failure only simulated | |

## 3. Physical-device checklist (in order)

| # | Test | Pass |
|---|---|---|
| 1 | Expo Go opens the project on each iPhone; phone reaches the backend | welcome → sign in |
| 2 | A signed top-up; then **cancel** the passcode prompt | success; then « Confirmation annulée », nothing changes |
| 3 | Assistant screen: avatar loads; ask the balance; hear it from the speaker | audible, mouth follows |
| 4 | « Silence », then speak with the microphone while it talks | stops at once |
| 5 | Record, then play: volume and route (not the earpiece); silent switch on | behaviour known |
| 6 | Dictate in French and Derja; correct; send; confirm a transfer by retyping the amount | executes once |
| 7 | Five minutes on the assistant screen; background and return | no crash, no heavy heat |
| 8 | Allow notifications; add a bill due in two days | reminder shown |
| 9 | Pair a teen phone by scanning; scan a shop code; exceed a limit; approve | executes once |
| 10 | Third phone with the parent password | sees nothing |
| 11 | Face checks: `FACIAL_AI.md` §7 · dark mode, small screen, large text | record |

## 4. Differences from the design

| Planned | Built | Why |
|---|---|---|
| Groq model required, Azure speech | Rules by default; local Whisper and Piper | No keys |
| faster-whisper, llama.cpp | Whisper on ONNX Runtime; local model unused | Windows application control refused both |
| No tool to change limits | Prepared, then confirmed and signed | Stage 3 brief |
| Tabs with Profil | « CreDo » replaces it; profile from the home header | Assistant needs the place |
| Python `drf-spectacular`, `django-axes`, chart library | not used | as in Stage 2 |

## 5. Known limitations worth saying aloud

- **The assistant understands fixed phrasings** unless a model is configured, and no model has been measured.
- **Spoken Derja is unreliable.** Type it, or demo in French.
- **Speech engine stalls** were seen during testing and the root cause is unknown; they are now isolated and time-limited. One of the last three browser runs still had a 20 s stall.
- Spoken « and a half » can be lost; always read the card.
- Alerts about a suspicious login are only seen when the app is open.
- Whoever knows the phone passcode can confirm actions on that phone.
- The anti-spoofing model accepted some rendered faces (Stage 2).
- The demo server uses plain HTTP on the local network.
- Piper is GPL-3.0: fine for a prototype, to be settled before any distribution.

## 6. Before the next run on this computer

The backend and Expo that were running while Stage 3 was built still use the old server code and an old database. Stop both, then:

```powershell
py -3.12 scripts/setup.py
py -3.12 scripts/serve.py
cd apps/mobile; npx expo start --clear
```

`manage.py seed_demo --reset` gives the new demo data (savings goal, budget, upcoming bill, weekly pocket money); it erases the database and phones must sign in again.
