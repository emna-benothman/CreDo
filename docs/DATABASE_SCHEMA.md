# CreDo — Database schema

Reflects the Stage 3 migrations (PostgreSQL 17, Django ORM). Keys are UUIDs unless noted; timestamps UTC; money `bigint` millimes in `*_millimes`; secrets stored only as hashes; face templates encrypted.

## 1. Overview

```mermaid
erDiagram
  USER ||--o{ DEVICE : enrols
  USER ||--o{ SESSION : has
  DEVICE ||--o{ SESSION : binds
  FAMILY ||--|{ FAMILY_MEMBER : groups
  USER ||--o| FAMILY_MEMBER : joins
  USER ||--o| CHILD_RULES : constrained_by
  USER ||--o{ LEDGER_ACCOUNT : owns
  JOURNAL_TRANSACTION ||--|{ POSTING : contains
  LEDGER_ACCOUNT ||--o{ POSTING : receives
  USER ||--o{ APPROVAL_REQUEST : raises
  APPROVAL_REQUEST |o--o| JOURNAL_TRANSACTION : executes_as
  MERCHANT ||--|| LEDGER_ACCOUNT : paid_into
  BILLER ||--|| LEDGER_ACCOUNT : paid_into
  JOURNAL_TRANSACTION ||--o| BILL_ORDER : tracked_by
  MERCHANT ||--o{ QR_CODE : shows
  USER ||--o| AVATAR_PROFILE : wears
  USER ||--o| FACE_TEMPLATE : enrols
  USER ||--o{ LIVENESS_SESSION : attempts
  USER ||--o{ FACE_CHECK : passes_or_fails
  USER ||--o{ CONSENT : grants
```

## 2. Identity and security (`accounts`, `devices`)

| Table | Fields | Rules |
|---|---|---|
| User | login (parents; unique), role, display_name, birth_year, language, governorate, password (Argon2), pin_hash, is_active, allow_first_device, face_required_for_sensitive | `allow_first_device` is set only by the demo seed |
| Session | user, device, access_hash, refresh_hash, previous_refresh_hash, trust, expiries, revoked_at, ip, user_agent, last_seen_at | hashes unique |
| AuthNonce | nonce, public_key_hash, expires_at, used_at | single use |
| AuthFailure | key, at | lockout counting |
| RecoveryCode | user, code_hash, used_at | |
| Consent | user, purpose, policy_version, withdrawn_at | history kept |
| Device | user, name, platform, public_key, key_tier, status, enrolled_via, trusted_at, cooldown_until, revoked_at, last_seen_at | unique (user, public_key) |
| EnrollmentRequest | user, device, match_code_hash, status, expires_at, decided_by | |
| StepUpChallenge | user, session, action, payload, payload_sha256, nonce, expires_at, consumed_at | single use |

## 3. Family (`family`)

| Table | Fields | Rules |
|---|---|---|
| Family | name | |
| FamilyMember | family, user (one family per user), role | |
| ChildRules | teen (key), per_payment_max_millimes, daily_max_millimes, spending_frozen, blocked_categories, version | |
| PairingCode | family, teen, code_hash, expires_at, used_at | |
| ApprovalRequest | family, teen, kind (`payment, transfer, bill, money_request`), amount_millimes (> 0), label, note, operation (JSON), reasons, status, expires_at (24 h), decided_by, decided_at, transaction | |

## 4. Ledger, payments, QR (`ledger`, `payments`, `qr`)

| Table | Fields | Enforced by the database |
|---|---|---|
| LedgerAccount | owner, kind (`wallet, savings, merchant, biller, demo_funding`), label, currency, balance_millimes, allow_negative | balance ≥ 0 unless `allow_negative`; only the funding account may be negative; one wallet per user |
| JournalTransaction | type, initiated_by, category, memo, from_label, to_label, public_ref (unique), reverses (unique), occurred_at | **append only** (trigger) |
| Posting (integer key) | transaction, account, amount_millimes ≠ 0, balance_after_millimes | **append only**; one per account per transaction; **sum 0 per transaction** (deferred trigger) |
| Merchant (integer) | name, category, account | |
| Biller (integer) | code, name, kind, icon, reference_label, reference_regex, account | |
| BillOrder | transaction, payer, biller, reference, status, settle_after | |
| IdempotencyRecord | user, key, request_sha256, response_status, response_body | unique (user, key) |
| QrCode | kind (`merchant, receive, request`), token_hash, merchant **or** recipient, amount_millimes, note, single_use, expires_at, used_at | exactly one target |

## 5. Notifications, audit (`notify`, `audit`)

| Table | Fields | Rules |
|---|---|---|
| Notification | user, kind, ref_type, ref_id, params, read_at | wording is on the client |
| AuditEvent | actor, device, category, action, object_type, object_id, outcome, meta, ip | **append only**; no secrets, images or templates. No hash chain yet |

## 6. Avatar and face (`avatar`, `face`)

| Table | Fields | Retention |
|---|---|---|
| AvatarProfile | user (key), method, appearance (JSON), version, snapshot (JPEG of the saved avatar) | until deleted |
| FaceTemplate | user (unique), ciphertext, model_name | until erased or consent withdrawn |
| LivenessSession | user, auth session, purpose, challenges, next_step, attempts, frame_hashes, vectors_cipher, spoof_margins, status, expires_at | vectors erased when the session ends |
| FaceCheck | user, auth session, passed, similarity | erased with face data |

No photograph is stored in any table.

## 7. Permissions

| Resource | Parent (trusted) | Teen | Quarantined | Other family |
|---|---|---|---|---|
| Own wallet, history | R | R | – | – |
| Teen's wallet, history | R | own | – | – |
| Parent's wallet, history | R own | – | – | – |
| Top-up | W signed | – | – | – |
| Send, pay, bills | W signed | W within rules | – | – |
| Rules | W signed (freeze unsigned) | R own | – | – |
| Approvals | R, decide (approve signed) | create, cancel, R own | – | – |
| Devices, sessions | R, revoke (own and teens') | R own, close own sessions | request access | – |
| Avatar | own R/W; sees family's | own R/W | – | – |
| Face | own, adults | – | – | – |

## 8. Demo data

`manage.py seed_demo [--reset]`: Famille Ben Salah (Leïla, Adam 15), four demo shops, seven simulated billers, four weeks of history posted through the ledger. `--reset` empties the whole database.

## 9. Planning, assistant and voice (Stage 3)

| Table | Fields | Rules and retention |
|---|---|---|
| AllowanceSchedule | teen (unique), parent, amount_millimes (> 0), frequency, next_date, anchor_day, active | |
| AllowanceRun | schedule, due_date, status (`paid, failed`), amount, transaction | **one per schedule and date** |
| SavingsGoal | owner, name, target_millimes, target_date, account (a `savings` ledger account), milestone, closed_at | money moves through the ledger (`savings_in`, `savings_out`) |
| Budget | owner, category, monthly_limit_millimes | unique (owner, category) |
| UpcomingBill | owner, biller, reference, amount, due_date, monthly, status, reminded_at, transaction, previous | entered by the user |
| CategoryOverride | user, transaction, category | statistics only |
| AssistantMessage | user, role, text, speech, language, tool, engine | 30 days; user can delete |
| AssistantAction | user, kind, data (JSON), language, source, requires_retype, status, expires_at (5 min) | 30 days |
| Feedback | user, kind, helpful, language, said, expected (names and numbers removed), tool, engine | consent; 90 days |
| Transcription | user, language, engine, band, text_sha256 | 1 day; **no audio and no words** |

Retention is applied by the scheduler (`planning/scheduler.py`), which runs on requests and from `manage.py run_scheduled --loop`.

## 10. Planned, not built

Account export and deletion; imported avatar files; audit hash chain.
