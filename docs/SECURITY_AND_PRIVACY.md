# CreDo — Security and privacy

Scope: a 25-hour prototype with fictional money and data. This document says what the prototype protects, what it only simulates, and what a real launch would still need. It is not a security audit and not legal advice.

> **Stage 3.** Implemented as described except where marked. Not implemented: automatic app lock (T4), audit hash chain, account export and deletion. The face section (§3.4) replaces the Stage 1 rule that CreDo would never analyse faces. The assistant protections (T11, T12) are built and tested; see `AI_AND_VOICE_RELIABILITY.md`.

## 1. What we protect

| Asset | Why it matters |
|---|---|
| Authority to move money or loosen a teen's limits | Direct harm |
| Parent credentials, sessions, device keys, recovery codes | Gateway to the above |
| Family transaction history | Reveals a minor's life |
| Voice recordings, selfies, avatar likeness | Personal and face-derived data |
| Ledger and audit integrity | Trust and dispute resolution |
| Provider API keys | Cost and data exposure |

Adversaries: someone who knows the parent's password; a thief with a phone; a teen trying to lift limits or approve their own request; a malicious or curious user of another family; a network attacker; hostile text inside data (prompt injection).

## 2. Threats and protections

| ID | Threat | Protection | Remaining risk |
|---|---|---|---|
| T1 | Password stolen, used on another device | Quarantined session; device-bound approvals; alert | Alert is seen only when the parent opens the app (no dependable push) |
| T2 | Password guessing | Argon2 hashing; lockout per account and address; minimum 10 characters; generic error messages | Targeted lockout as a nuisance |
| T3 | Social engineering: "approve my login" | Number matching: the parent must type the code shown on the new device; single attempt; 3 requests an hour; plain warning text | A convinced parent can still approve |
| T4 | Stolen unlocked phone | Device authentication before each signature; (auto-lock: not built); remote revocation from another device or recovery | Whoever knows the phone passcode passes the prompt (certain in Expo Go) |
| T5 | Session token theft | Short-lived hashed tokens; rotating refresh with reuse detection; revocation; sensitive actions still need the device key | Reading data until expiry or revocation |
| T6 | Replayed or altered approval | Single-use 90 s challenge bound to device and payload hash; rules re-checked at execution | — |
| T7 | Double payment | Idempotency keys, row locks, state machine | — |
| T8 | Teen raises own limits or approves own request | Server role checks on every service; tests | — |
| T9 | Reading another family's objects (IDOR) | Queries scoped by family; 404 for foreign ids; isolation tests with a second family | — |
| T10 | Fake or tampered QR | Opaque server-issued token; recipient and amount shown from the server before confirming | A real merchant sticker could be covered by another valid demo merchant: show name and category clearly |
| T11 | Prompt injection through a note or merchant name | Model has no write tool; sees minimal fields; answers are templated; every action needs a tap | Wrong tool selection → wrong read answer, visible with sources |
| T12 | Spoken command from someone nearby, or a recording | Voice never executes; the transcription is shown and editable; an uncorrected dictated amount must be typed again; confirmation on screen; step-up | A person holding the unlocked phone and its passcode |
| T21 | The language model invents or swaps a recipient or amount | The recipient must appear in the user's own words; amounts are read by code from those words; proposals only; the card shows server records | A wrong read answer for a wrongly understood question; the answer restates what was understood |
| T22 | A client claims that biometrics succeeded | The server ignores such fields; only a signature over a one-time challenge bound to the exact parameters counts | A modified app could skip the local prompt: no attestation |
| T13 | API keys in the app or repository | Server only; `.env` ignored; secret scan before commits | — |
| T14 | Malicious upload (audio, GLB) | Size and type limits; GLB header and JSON parsed with limits; no external URIs; private storage with random names; selfie import URLs restricted to the provider's domain to prevent server-side request forgery | Parser bugs in rendering libraries |
| T15 | Man in the middle | HTTPS through the tunnel; no certificate overrides | The tunnel provider terminates TLS and could see traffic: acceptable only with fictional data. LAN fallback over plain HTTP is for the demo only |
| T16 | Public demo URL attacked | Random URL, lockouts, no admin through the tunnel, `DEBUG=False`, tunnel closed when idle | |
| T17 | WebView compromise (third-party scripts) | three.js and TalkingHead **served from our server, version-pinned**, no CDN; navigation restricted to our origin and, in the selfie flow only, the provider's; no tokens in the WebView | |
| T18 | Compromised or modified app | Server-side enforcement of everything | No app attestation in the prototype |
| T19 | Face presented from a photo, video or render | Random poses, repeated-image and same-person checks, anti-spoof model, rate limits; face never replaces the signature | **Weak**: renders were accepted in some tests; video and deepfake attacks not tested |
| T20 | Images injected directly into the face API | Needs a valid session on a trusted device; short sessions; attempt limits | The server cannot prove an image came from a camera |

## 3. Parent account protection

### 3.1 What happens if someone knows the parent's password but has no authenticated device

1. They log in. The server sees an unknown device key and opens a **quarantined** session.
2. They see only the account name and a screen « Appareil non reconnu ». **No balance, history, family list, rules or conversation.**
3. They cannot pay, transfer, approve, change rules, change the password, add or remove devices, or use the assistant.
4. The parent receives a security notification and a login entry with time, platform and IP.
5. The only options are: (a) ask the parent's trusted device to approve, which requires the parent to type the two digits shown on the attacker's screen after device authentication; or (b) enter a one-time recovery code they do not have.
6. The parent can reject, revoke one or all other sessions, and change the password (current password and signature; every other session is closed).
7. Three wrong passwords within 15 minutes alert the parent; five lock the account for that window.

`scripts/demo_takeover.py` plays this scenario against a running server with two simulated devices.

What this does **not** stop: an attacker who also holds a recovery code (they get in, but face the cooling-off and an alert), who holds the unlocked phone and its passcode, who persuades the parent to approve, or who compromises the server.

### 3.2 Trusted devices

| Situation | Rule |
|---|---|
| First device | Trusted at registration; recovery codes shown once |
| Teen device | Trusted by the pairing code the parent generated on a trusted device |
| New device | Quarantine → approval by a trusted device, or recovery code |
| Lost phone | Revoke from another trusted device; otherwise recovery code on the new phone |
| No device **and** no code | No self-service recovery in the prototype. In a real service: in-person identity check at the partner institution |
| Password reset | Not in the prototype (no verified e-mail or SMS channel) |

### 3.3 Suspicious activity signals (simple, explainable)

Built: new device login; 3 failed logins; failed step-up signature; refresh token reuse (session revoked); teen phone paired; device authorised or removed; password, recovery codes or face settings changed. Each creates a notification; sign-in and device events are also in the security journal. Not built: a payment-velocity alert. No behavioural scoring.

A phone with **no screen lock** can no longer confirm sensitive actions: the app refuses and asks for a passcode (Stage 2 let it through).

### 3.4 Biometrics and device keys

Two separate mechanisms:

1. **Device authentication** (passcode or biometrics) is asked from the operating system. CreDo never sees that biometric.
2. **CreDo face verification** (Stage 2, experimental, adults, opt-in): the server compares photos with an encrypted template. It can be required **in addition to** the device signature, never instead of it. Details, measurements and limits: `FACIAL_AI.md`.

| Tier | Where it runs | Key | User check | Honest strength |
|---|---|---|---|---|
| A | Expo Go | P-256 key generated in JavaScript, kept in SecureStore, this device only | `expo-local-authentication` prompt before reading the key. **Face ID is not available in Expo Go**; expect the device passcode on Face ID iPhones [TEST NEEDED] | Software key; the check is enforced by our app, not by the hardware |
| B / C | Own signed build | P-256 key in the Secure Enclave (`@sbaiahmed1/react-native-biometrics`), `biometryCurrentSet` | The operating system refuses to sign without biometrics; enrolling a new face or finger invalidates the key | Non-exportable hardware key |

In both tiers the server verifies only the signature. Without app attestation it **cannot prove** the key is in hardware or that biometrics were used. `device.key_tier` is shown in the security centre as declared by the app.

The avatar is decoration and identity. It is never accepted as proof of anything.

## 4. OWASP MASVS 2.1.0 mapping (targets, not a certification)

| Group | Prototype measures | Not done |
|---|---|---|
| STORAGE | Tokens and keys in SecureStore; no sensitive logs; cached views minimal and cleared on logout | Screenshot protection |
| CRYPTO | Platform and vetted libraries only; P-256 signatures; no home-made algorithms | Hardware keys in tier A |
| AUTH | Server-side authorisation; local authentication plus signature for sensitive actions | Attestation; strong identity proofing |
| NETWORK | HTTPS | Certificate pinning |
| PLATFORM | Restricted WebView; validated deep links; no sensitive data in notifications | |
| CODE | Pinned dependency versions and lockfiles; input validation; `npm audit`, `pip-audit` before freeze | Update enforcement |
| RESILIENCE | — | Anti-tampering, root detection: out of scope |
| PRIVACY | Minimisation, consent, export and deletion, clear labels | Formal impact assessment |

## 5. Data governance

### 5.1 Classification, retention, deletion

| Data | Purpose | Stored | Retention | Deletion |
|---|---|---|---|---|
| Name, login, birth year | Account | Database | While account exists | Anonymised on deletion |
| Password, PIN, recovery codes, tokens | Authentication | Hashes only | Until replaced or expired | Immediate |
| Ledger and audit entries | Integrity | Database | Demo: until reset. Real: statutory period to be set by a lawyer | Personal fields removed; amounts remain |
| **Voice audio** | Transcription | **Not stored** on the server (memory only); the phone deletes its recording after reading it | 0 | Automatic |
| Transcription record | Tell whether dictated text was corrected | Hash of the text, language, confidence band | 1 day | Automatic, or consent withdrawal |
| Transcripts and conversations | Context, traceability | Database | 30 days | User button |
| Feedback | Quality evaluation | Database, linked to the account so it can be deleted; family names, e-mails and long numbers removed | 90 days | Consent withdrawal or user request |
| **Selfie** | One-off avatar creation | **Never on CreDo servers.** Taken inside the provider's page | Provider's policy; Avaturn gives no fixed period | User asks the provider (in-app link and e-mail) |
| Imported 3D avatar (face-derived) | Display | Private server storage | While the user keeps it | "Delete my avatar" removes file and row |
| Face template (adults who opt in) | 1:1 verification | Encrypted 128-number vector | Until erased | "Delete my face data" or consent withdrawal |
| Face photos | Liveness and verification | **Not stored** (memory only) | 0 | Automatic |
| Device biometrics | — | **Never received** | — | — |
| IP, user agent | Security | Database | 30 days | Automatic job (P1); demo reset |
| Evaluation recordings | Measure speech quality | A folder outside Git, team members only | Until 30 days after the event | Manual, recorded in a log |

### 5.2 Consent

Separate, unticked, withdrawable. Built: `camera_qr`, `face_processing`, `voice_processing`, `feedback`, `assistant_cloud` (asked only when the server uses an external language model; without it the rules are used). Not built: `selfie_avatar`, `evaluation_recording` (collect written consent outside the app). Refusing one never blocks the wallet.

### 5.3 Training

**CreDo trains no model.** No financial record, selfie, recording or biometric information is used for training by us. Provider terms:

| Provider | What is sent | Their stated handling (read 5 Dec 2026) |
|---|---|---|
| Groq (only if a key is configured) | User's message; audio only if no local recogniser | No retention by default; logs up to 30 days for reliability or abuse; enable Zero Data Retention; US storage; training not addressed on that page |
| Azure Speech (only if a key is configured; **never exercised**) | Answer text to be spoken | Real-time speech audio not stored; choose a European region; the page read does not address training |
| Avaturn (opt-in) | Selfie, directly from the user's phone | May keep anonymised data for technology improvement "as long as necessary"; data annotation by service providers for video |
| Cloudflare tunnel | All traffic in transit | Transport only for the demo |

In the default configuration recognition and speech synthesis run on the CreDo server and nothing leaves it.

Google's free Gemini tier is excluded because its terms allow product improvement and human review of submitted content.

### 5.4 Selfie and face-derived data

1. Offered to **adults only**; the teen flow has no camera step.
2. Before the provider page opens: what is sent, to whom, in which countries, what they may keep, how to delete, and the manual alternative.
3. During the hackathon: only a team member's own face, with that member's written consent. No jury member or passer-by.
4. CreDo never uses a picture or model to identify a person among others; face verification is 1:1 against the signed-in adult's own template.
5. The imported model is private to the family and deletable.

## 6. Legal position (to be validated by a lawyer)

| Topic | Position |
|---|---|
| Law 2004-63 | Express written consent; authority (INPDP) formalities; transfers abroad need authorisation (Art. 52). Reported from a secondary commentary |
| Minors | Guardian consent **and family judge authorisation** are reported for processing a child's data (Art. 28). **A real launch with teenagers is blocked until this is resolved.** The prototype uses a fictional teen played by an adult team member |
| Regulator | Reported not functioning since 2024 (unofficial source): the authorisation path is uncertain |
| Reform | A new data protection law is discussed, not enacted |
| Payments | Real wallets require a licensed payment institution or bank partner |
| Identity | CreDo must not use the Kashy name or branding, or claim any partnership |

## 7. Secure development rules for the team

- No real personal data anywhere. No secrets in Git, screenshots or slides.
- `DEBUG=False` whenever the tunnel is up.
- Lockfiles committed; new dependencies need a licence check and a line in `THIRD_PARTY_NOTICES.md`.
- Before freeze: permission tests, isolation tests, idempotency and concurrency tests, `check_ledger`, dependency audit.

## 8. Shortcuts accepted for the prototype (say them if asked)

Software device keys in Expo Go · lock-screen notices only while the app runs (plus bill reminders scheduled on the phone) · uncalibrated, weak face anti-spoofing · plain HTTP on the local network · no automatic lock · no push notifications · no app attestation · no certificate pinning · tunnel instead of hosted infrastructure · shortened recovery cooling-off · no password reset · no identity verification · simulated money.
