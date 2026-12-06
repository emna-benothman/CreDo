# CreDo — API contracts

Reflects the Stage 3 implementation. Base path `/api/v1`, JSON. The app's types in `apps/mobile/src/api/types.ts` mirror this document: change them together. No generated OpenAPI schema is published.

## 1. Conventions

| Item | Rule |
|---|---|
| Auth | `Authorization: Bearer <access token>` (opaque, 15 min). Refresh token 7 days, rotated at each use; presenting an old one revokes the session |
| Money | integer `*_millimes`, strictly positive unless stated; floats and strings are refused; max 5 000 DT per operation |
| Dates | ISO 8601 with offset |
| **I** | needs `Idempotency-Key` (16–64 characters). Same key and body replays the answer with `Idempotent-Replay: true`; a failed operation does not consume the key |
| **S** | needs `stepup: {challenge_id, signature}` |
| Errors | `{"error": {"code","message","field","request_id", …}}` |

| Code | HTTP |
|---|---|
| `validation_error`, `pairing_invalid`, `qr_foreign`, `amount_mismatch` | 400 |
| `not_authenticated`, `invalid_credentials`, `device_proof_invalid` | 401 |
| `device_quarantined`, `device_revoked`, `forbidden`, `rule_denied`, `stepup_required`, `stepup_invalid`, `cooldown`, `match_code_wrong`, `face_check_required`, `password_required`, `consent_required` | 403 |
| `not_found` (also for other families' objects) | 404 |
| `insufficient_funds`, `idempotency_conflict`, `state_conflict`, `login_taken`, `qr_used`, `qr_expired`, `face_not_enrolled`, `face_session_closed` | 409 |
| `rate_limited` | 429 |
| `face_unavailable`, `voice_unavailable` | 503 |

Access: P parent, T teen, Q quarantined session, – anonymous.

## 2. Device proof

Every sign-in proves possession of the phone's key.

1. `POST /auth/nonce {public_key}` → `{nonce}` (90 s, single use). `public_key`: base64 DER SPKI, P-256.
2. Sign `credo.v1|auth|{nonce}` (ECDSA, SHA-256, DER, base64).
3. Send `{device: {name, platform, public_key, key_tier}, nonce, signature}` with the sign-in.

## 3. Accounts and sessions

| Method and path | Access | Body and notes |
|---|---|---|
| `POST /auth/register` | – | `{login, password, display_name, birth_year, family_name?}` + proof. Adults only. Returns session and 8 `recovery_codes` once |
| `POST /auth/login` | – | `{login, password}` + proof. Unknown device → `trust: "quarantined"` |
| `POST /auth/pair` | – | `{pairing_code, pin}` + proof (teen) |
| `POST /auth/pin-login` | – | `{pin}` + proof from the paired phone |
| `POST /auth/refresh` | – | `{refresh_token}` |
| `POST /auth/logout` | P T Q | |
| `POST /auth/recovery` | P T Q | `{recovery_code}` trusts this device, with a cooldown |
| `POST /auth/password` | P | S; `{current_password, new_password}`; closes every other session → `{sessions_closed}` |
| `POST /sessions/revoke-others` | P T | no signature: protecting must be easy |
| `GET /me` · `PATCH /me` | P T Q · P T | Quarantined: id, role, name, trust, device id only. Patch `{display_name?, language?, governorate?}` |
| `GET /sessions` · `DELETE /sessions/{id}` | P T | A parent also sees and closes teens' sessions |
| `GET /consents` · `POST /consents {purpose}` | P T | purposes `camera_qr`, `face_processing` (adults), `voice_processing`, `feedback`, `assistant_cloud` |
| `DELETE /consents/{purpose}` or `POST …/withdraw` | P T | face withdrawal erases data; `{password}` required if the face requirement is on |
| `GET /reference` | – | governorates |
| `GET /health` | – | |

Session payload: `{access_token, refresh_token, trust, device_id, user}`.

## 4. Devices and step-up

| Method and path | Access | Notes |
|---|---|---|
| `GET /devices` | P T | parent also sees teens' |
| `DELETE /devices/{id}` or `POST /devices/{id}/revoke` **S** | P | closes its sessions |
| `POST /devices/enrollment-requests` | Q | → `{id, match_code, expires_at}`; 3 per hour; blocked 15 min after a refusal |
| `GET /devices/enrollment-requests` | P | pending, without the code |
| `GET /devices/enrollment-requests/mine` | Q P T | `{status, device_trusted}`; then refresh the token |
| `POST …/{id}/approve` **S** | P | `{match_code}`: one attempt |
| `POST …/{id}/reject` | P | |
| `POST /recovery-codes` **S** | P | |
| `POST /stepup/challenges` | P | `{action, params}` → `{challenge_id, nonce, action, payload, payload_sha256, message, expires_at}` (90 s) |

Sign `message` = `credo.v1|{challenge_id}|{nonce}|{action}|{payload_sha256}`. The same parameters must be sent with the action.

| Action | `params` | Face requirement applies |
|---|---|---|
| `topup.demo` | `amount_millimes` | yes |
| `transfer.send` | `to_user_id, amount_millimes` | yes |
| `payment.parent` | `qr_id, amount_millimes` (null if fixed) | yes |
| `bill.parent` | `biller_id, reference, amount_millimes` | yes |
| `approval.approve` | `approval_id` | yes |
| `rules.update` | `teen_id, per_payment_max_millimes, daily_max_millimes, version, blocked_categories?` | yes |
| `allowance.set` | `teen_id, amount_millimes, frequency, first_date` | yes |
| `child.remove` | `teen_id` | yes |
| `password.change` | – | yes |
| `rules.unfreeze` | `teen_id` | yes |
| `device.approve` | `request_id` | yes |
| `recovery.regenerate` | – | yes |
| `child.add` | `display_name, birth_year` | no |
| `device.revoke` | `device_id` | no |
| `face.settings` | `required` | no |

## 5. Wallet, bills and QR

| Method and path | Access | Flags | Notes |
|---|---|---|---|
| `GET /accounts` | P T | | own, plus teens for a parent |
| `GET /transactions` | P T | | `owner, q, category, direction=in\|out, from, to, limit≤50, offset` → `{results, next_offset}` |
| `GET /transactions/{id}` | P T | | receipt with `balance_after_millimes`, `simulated: true` |
| `GET /insights/spending` | P T | | `subject, period=last_7_days\|this_week\|last_week\|this_month` |
| `POST /demo/topups` | P | I S | ≤ 1 000 DT, fictional |
| `POST /transfers` | P T | I, S for parents | `{to_user_id, amount_millimes, note?}` |
| `POST /payments` | P T | I, S for parents | `{qr_id, amount_millimes?, note?}` |
| `GET /billers` · `POST /bills` | P T | I, S for parents | `{biller_id, reference, amount_millimes}`; ≤ 1 000 DT |
| `GET /merchants` | P T | | |
| `POST /recipients/lookup` | P T | | `{phone}` → adult CreDo user; rate limited |
| `GET /qr/me` | P T | | receive code, 10 min |
| `POST /qr/requests` | P T | | `{amount_millimes, note?}`, single use, 24 h |
| `POST /qr/resolve` | P T | | `{code}` → `{qr_id, kind, to, category, amount_millimes, note, in_family}` |

Payment result: `201 {status:"paid", transaction, balance_after_millimes}` or, for a teen over the rules, `202 {status:"needs_approval", approval_id, reasons}`.

Transaction: `{id, reference, type, direction, amount_millimes, title, category, memo, status: completed|processing|failed|reversed, occurred_at}`. Bills show `processing` and settle after about 15 s (simulation); a reference ending `0000` fails and is refunded by a `reversal`.

QR content `credo://q/1/<opaque token>`; pairing QR `credo://pair/1/<code>`.

## 6. Family

| Method and path | Access | Flags |
|---|---|---|
| `GET /family` · `PATCH /family {name}` | P T · P | |
| `POST /family/children` | P | S (13–17) → `{child, pairing_code, expires_at}` |
| `POST /family/children/{id}/pairing-code` | P | 10 min, single use |
| `GET` · `PUT /family/children/{id}/rules` | P, T(own) · P | S on PUT; stale `version` → `state_conflict`; `blocked_categories` ⊂ `food, education, groceries, bills, transfer` |
| `PATCH /family/children/{id}` | P | `{display_name}` |
| `POST /family/children/{id}/remove` | P | S; wallet and savings return to the parent, devices and sessions closed |
| `GET` · `PUT` · `DELETE /family/children/{id}/allowance` | P, T(read) | S on PUT `{amount_millimes ≤ 500000, frequency: daily\|weekly\|monthly, first_date}` → `{schedule, history}` |
| `POST …/freeze` | P | no signature: protecting must be easy |
| `POST …/unfreeze` | P | S |
| `GET /approvals?status=` | P T | |
| `POST /approvals` | T | I; money request `{amount_millimes ≤ 500000, note?}` |
| `POST /approvals/{id}/approve` | P | I S; rules and funds re-checked |
| `POST /approvals/{id}/reject` · `/cancel` | P · T | |

## 7. Notifications and security

`GET /notifications?unread=true` → `{unread, results}` · `POST /notifications/{id}/read` · `POST /notifications/read-all` · `GET /security/events`.

## 8. Avatar and face

| Method and path | Access | Notes |
|---|---|---|
| `GET /avatar` · `PUT /avatar` · `DELETE /avatar` | P T | `{base, skin, hair, eyes, outfit, glasses}`, catalogue ids only |
| `GET /avatar/catalog` | P T | |
| `POST /avatar/diagnostics` | – | `{event ≤ 40, detail ≤ 500}`: technical events of the 3D view, appended to `%LOCALAPPDATA%\CreDo\avatar-diagnostics.log` (capped); no user data; 120/min per address |
| `PUT /avatar/snapshot` | P T | `{image}`: 192×192 JPEG data URL of the saved avatar, re-encoded by the server; returned in `avatar.snapshot` to the family |
| `GET /face` | adult P | status |
| `POST /face/sessions` | adult P | `{purpose: enroll\|verify}` → `{id, steps:[{name, instruction}], expires_at}` |
| `POST /face/sessions/{id}/frames` | adult P | `{step, image: base64 JPEG/PNG ≤ 1.5 MB}` → `{passed, reason, session_status, done?}` |
| `POST /face/sessions/{id}/complete` | adult P | `{passed, purpose, valid_seconds?}` |
| `DELETE /face/template` or `POST /face/template/erase` | adult P | `{password?}` |
| `POST /face/settings` | adult P | S; `{required, password?}` |
| `POST /face/expression` | adult P | `{image}` → `{face_found, blendshapes, head}`; nothing stored |

Face endpoints need the `face_processing` consent.

## 9. Pages outside the API

| Path | Content |
|---|---|
| `/avatar/stage` | 3D stage; receives appearance, animation and the audio to speak |
| `/avatar/vendor/…` | pinned libraries and model |
| `/demo/till` | demonstration shop till: enter a price, get a one-time QR carrying it (`POST /till/charges`, `GET /till/charges/<id>` with header `X-Till-Key`) |

Stage messages (`{v:1, type}`): app → `appearance`, `speak_audio{id, audio_b64}`, `speak{id, words, wtimes, wdurations, durationMs}` (fallback without server audio), `stop`, `state{state: idle|listening|thinking}`, `snapshot`, `expression{blendshapes}`, `pause`, `resume`; stage → `ready`, `loaded{ms}`, `speakStart{id, analysisMs, durationMs, visemes}`, `speakEnd{id, reason}`, `snapshot{image}`, `error{code, id}`.

## 10. Limits

Sign-in failures: 5 per account and 40 per address in 15 min (the third wrong password also alerts the owner) · authentication endpoints 60/min per address · recipient lookup 20/min · face 60/min · assistant 30/min · voice 30/min · enrolment requests 3/h.

## 11. Savings, budgets, bills and analytics

| Method and path | Access | Notes |
|---|---|---|
| `GET /savings/goals?owner=` · `POST /savings/goals` | P T | own, or a teen's for the parent · `{name, target_millimes, target_date?}` |
| `POST /savings/goals/{id}/in` · `/out` | owner | I; `{amount_millimes}` between own wallet and own pot |
| `POST /savings/goals/{id}/close` | owner | the pot returns to the wallet |
| `GET /budgets?owner=` · `PUT /budgets` | P T | `{category, monthly_limit_millimes}` (0 removes). A budget warns, it never blocks |
| `GET /upcoming-bills` · `POST /upcoming-bills` | P T | bills the user enters: `{biller_id, reference, amount_millimes, due_date, monthly}`. CreDo cannot fetch bills |
| `POST /upcoming-bills/{id}/pay` · `/cancel` | owner | pay: I, S for parents (`bill.parent`); same rules as paying by hand |
| `GET /insights/spending?subject=&period=` | P T | periods also `today, yesterday, last_30_days, last_month`; returns `data_since`, `complete` |
| `GET /insights/report?subject=&month=YYYY-MM` | P T | income, spending, categories, top recipients, previous month, six-month trend; `no_data`, `partial` |
| `GET /insights/alerts?subject=` | P T | unusual spending (needs ≥ 5 earlier operations) and recurring expenses |
| `GET /insights/tips?subject=&language=` | P T | guidance built from the wallet's own figures |
| `PUT /transactions/{id}/category` | owner | `{category}`: corrects one's own statistics only; ledger and rules unchanged |

## 12. Assistant, voice and feedback

| Method and path | Access | Notes |
|---|---|---|
| `GET /assistant/status` | P T | `{assistant: {provider, available, consent_needed, fallback}, voice_service: bool}` (true when the voice service is configured **and** listening) |
| `POST /assistant/messages` | P T | Typed messages, understood by fixed rules (or a model): the simplified mode used when the voice service is down. `{text ≤ 500, language: fr\|en\|ar\|aeb}` → `{message_id, tool, engine: llm\|rules, degraded, text, sources[], proposal, suggestions[]}` |
| `POST /assistant/actions/{id}/confirm` | owner | I; `{stepup?}` as given by `proposal.stepup`; `{retyped_millimes}` when `requires_retype` |
| `POST /assistant/actions/{id}/revise` · `/cancel` | owner | `{amount_millimes}` makes a new proposal · |
| `GET` · `DELETE /assistant/history` | P T | kept 30 days |
| `POST /voice/session` | P T | consent `assistant_cloud`; 503 `voice_unavailable` when the service is off → `{token, url, expires_in}`: a one-hour token (HMAC of the user id, `VOICE_SERVICE_SECRET`) and the WebSocket address of the voice service |
| `GET` · `POST` · `DELETE /feedback` | P T | POST needs consent `feedback`; `{kind: transcription\|answer\|categorization\|recommendation, message_id?, said?, expected?}` |

**Voice service (`api/`, port 3000)**: the app opens `wss://…/voice`, sends `{type:"auth", token}`, then `{type:"text", text}` or `{type:"audio_file", mime, data: base64}` (the phone's m4a/webm; ≤ 30 s), `{type:"interrupt"}` and `{type:"announce_confirmed", id}`. It answers with `transcript`, `assistant_text` (arabizi to show, `spoken` in Arabic letters), `audio` (one sentence each), `tts_failed`, `ui_action` (`confirmation` carrying the backend's proposal, `navigate`, `cancelled`) and `error`. Protocol: `docs/INTEGRATION.md` §5.

**Internal door for the voice service** (shared secret `X-Voice-Secret`, never used by the app): `POST /internal/voice/repo {user_id, op, args}` (reads and prepared actions: balance, transactions, spending, contacts, bills, children, create_pending, get_pending, cancel_pending…), `POST /internal/voice/v1/audio/transcriptions` (OpenAI-compatible, local Whisper) and `POST /internal/voice/v1/audio/speech` (OpenAI-compatible, local Piper voice). The service **cannot execute**: `create_pending` only makes a proposal, confirmed by the user with the usual signature on `POST /assistant/actions/{id}/confirm`.

Proposal: `{id, kind: transfer\|bill\|payment_request\|money_request\|allowance_schedule\|limits\|freeze, rows[], confirm_text, amount_millimes, warnings[], requires_retype, editable_amount, stepup, expires_at (5 min)}`.

When an answer is a question (amount, recipient, child, limit, search words, bill), the next message of up to seven words within three minutes is read together with the request it completes; « non » / « annule » drops it. Greetings, thanks and misunderstandings return tappable examples in `suggestions`.

### Tools

| Tool | Kind | Offered to |
|---|---|---|
| `get_wallet_balance`, `get_transactions`, `search_transactions`, `calculate_spending`, `explain_spending`, `get_bills`, `get_savings_progress`, `get_spending_rules`, `get_pending_approvals`, `get_financial_tips` | read | P T |
| `get_family_balances` | read | P |
| `prepare_transfer`, `pay_bill`, `generate_payment_request` | prepare a proposal | P T |
| `request_money` | prepare | T |
| `allocate_child_allowance`, `update_spending_limits`, `freeze_child_wallet` | prepare | P |
| `help`, `cannot_help` | fixed text | P T |
| `execute_transfer` and the other executions | **confirmation endpoint only**; never offered to the model | – |

There is no tool to approve a request, unfreeze, add a device or change a password.

## 13. Not implemented

`/privacy/export`, account deletion, avatar selfie import, push notifications.
