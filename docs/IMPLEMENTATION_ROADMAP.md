# CreDo — Implementation roadmap (25 hours, four stages)

Research and design are this document set. The four **implementation** stages below were planned for the hackathon clock.

> **Status, 5 December 2026.** The application foundation (“Stage 2” of the project: accounts, family, wallet, QR, bills, avatar, face foundation) has been built and tested without phones: see `IMPLEMENTATION_STATUS.md`. It covers most of implementation stages 1 and 2 below, plus the avatar part of stage 3. Remaining: the device gates, assistant and voice, hardening and the demonstration.
>
> **Update after the project's “Stage 3”:** assistant, voice, talking avatar, family completion and analytics are built and tested without phones. What remains is the device checklist, native-speaker review, team recordings and the demonstration rehearsal.
>
> **Check the hackathon rules (gate G10) before relying on code written ahead of the clock.**

## Before hour 0 — go/no-go gates

Do these only if the hackathon rules allow preparation. They test things this research could not.

| Gate | Test | Pass | If it fails |
|---|---|---|---|
| G1 | Open a blank SDK 58 app in App Store Expo Go on each iPhone | Opens and reloads | `eas go`/paid account, tier B, or Android |
| G2 | Camera QR read, device-passcode prompt, SecureStore write in Expo Go | All work | Adjust security demo; typed code instead of camera |
| G3 | Phone reaches Django through a cloudflared tunnel on mobile data | Works | Laptop hotspot + LAN |
| G4 | Avatar stage with the compressed model for 5 minutes | No crash, ≤ 8 s load | Smaller model; still-image fallback |
| G5 | Azure: ar-TN and fr-FR transcription; synthesis returns visemes from Python on Windows | All work | Groq Whisper + system voice + HeadAudio |
| G6 | 20 Derja recordings through available engines | An engine gets most amounts | Derja becomes read-only demo or is dropped |
| G7 | Groq tool call within quota | Works | Rules parser only |
| G8 | Avaturn export with required shapes | `check_glb` passes | Remove selfie |
| G9 | (stretch) Unsigned IPA from GitHub Actions installed with Sideloadly, Face ID prompt shows | Works within 4 h | Stay on tier A |
| G10 | Read the official rules: pre-written code, external APIs, judging grid | Known | Plan accordingly |

## Stage 1 — Foundations (H0–H4)

| Work | Owner |
|---|---|
| Agree and freeze contracts I1–I9; repository layout; `.env.example`; lockfiles | all, H0–H2 |
| App shell, routing, design components | M1 |
| Django, models, auth skeleton, seed v1 | M2 |
| Tool schemas, templates, parser tests (no backend needed) | M3 |
| Rules engine with unit tests | M4 |
| Device model; avatar stage on a phone | M5 |

**Acceptance at H4**
- [ ] Login from a real iPhone against the laptop, seeded balance displayed.
- [ ] OpenAPI schema generates app types without manual edits.
- [ ] Avatar stage renders on the demo iPhone, or the fallback decision is written down.
- [ ] `family.evaluate` and parser tests pass.

## Stage 2 — Money and family, end to end (H4–H11)

| Work | Owner |
|---|---|
| Wallet, history, receipt | M1 |
| Ledger, top-up, allowance, payments, idempotency, notifications | M2 |
| Typed assistant with read intents and rules fallback | M3 |
| Approvals, rules screens, teen requests, insights | M4 |
| Step-up, device authentication, QR, quarantine | M5 |

**Acceptance at H11 (checkpoint — decide cuts)**
- [ ] Parent sends an allowance with a device signature; both balances update.
- [ ] Teen scans a QR and pays within limits.
- [ ] Over-limit payment waits; parent approves on the trusted phone; it executes once.
- [ ] Double tap or replayed request moves no extra money.
- [ ] `check_ledger` reports zero discrepancy.
- [ ] A password-only login on a third phone shows nothing financial.
- [ ] A typed question returns a computed answer with sources.

If the first five are not met, **everyone stops feature work in Stage 3 until they are.**

## Stage 3 — Assistant, voice and avatar (H11–H18)

Rest in rotation, two hours each, between H14 and H19: M1+M2, then M3+M4, M5 at the least critical moment with M1 covering integration.

| Work | Owner |
|---|---|
| Chart, inbox, empty and error states | M1 |
| Hardening, concurrency and permission tests | M2 |
| Voice in, voice out, proposals, confidence bands | M3 |
| Screens polish; assistant data services; isolation tests | M4 |
| Customiser, save, speaking preview, security centre; selfie if G8 passed | M5 |

**Acceptance at H18**
- [ ] French voice question answered aloud by the user's own avatar with moving lips.
- [ ] A spoken allowance produces a card; nothing moves until tapped and signed.
- [ ] An ambiguous amount triggers a question.
- [ ] With the LLM blocked, the supported questions still work and the mode is shown.
- [ ] Avatar is customised, saved and identical after restarting the app.
- [ ] Parent revokes a device and its session dies immediately.

P1 starts only if all boxes are ticked. Otherwise remove, in this order: selfie → Derja spoken replies → chart → savings goal → glasses/extra options → voice output in Derja (text stays) → voice input in Derja.

**Never removed:** ledger integrity, approval with device signature, quarantine, confirmation before any action, sources on answers, demo banner, text fallback.

## Stage 4 — Hardening and demonstration (H18–H25)

| Hours | Work |
|---|---|
| H18–H19 | Last merges. **Feature freeze at H19** |
| H19–H21 | Full tests, device checklist, security checks, dependency audit, licence file updated |
| H21–H22 | Measure the speech and intent sets; fill the results table |
| H22–H23 | Backup video; slides including limits |
| H23–H25 | Three timed rehearsals; tag the version; margin |

**Final acceptance**
- [ ] Demo script (`PRODUCT_SPEC.md` §11) passes three consecutive times in under 5 minutes.
- [ ] Automated tests pass: sum-zero postings, no overdraft, idempotency, concurrent approval, role and family isolation, step-up replay, no money without confirmation, digit grounding.
- [ ] `seed_demo --reset` restores the demo in under 1 minute.
- [ ] No secret in the repository; `DEBUG=False`; admin unreachable through the tunnel.
- [ ] Every third-party dependency actually used is in `THIRD_PARTY_NOTICES.md` with its version.
- [ ] Every claim in the slides is demonstrated or labelled as a hypothesis.
- [ ] Banner « Démonstration – aucun argent réel » visible on all screens.

## Contingency on the day

| Trigger | Decision |
|---|---|
| H4: avatar unstable | Still avatar fallback; M5 time goes to security |
| H11: money slice incomplete | M1 and M3 pair with M2 and M4 |
| H14: voice unreliable | French only, push-to-talk with editable transcript |
| H18: integration fragile | One scenario, one phone pair, no P1 |
| Venue network failure | Hotspot, rules parser, system voice |
| Total failure | Backup video, then walk through tests and ledger |

## After the hackathon (not planned in hours)

User interviews (H1–H3 of the product spec); legal advice on minors, biometrics and transfers; written licence answers from any avatar provider; a licensed payment partner; own signed builds, push and attestation; independent security review; speech evaluation with many more speakers.
