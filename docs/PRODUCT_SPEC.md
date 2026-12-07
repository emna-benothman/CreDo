# CreDo — Product specification

Date: 5 December 2026 · Status: Stage 3 built (see `IMPLEMENTATION_STATUS.md`) · Build window: 25-hour hackathon, 5 people

> **Changes made in Stage 3:** savings goals, scheduled allowances, category restrictions, budgets and bill reminders moved into scope; the assistant also prepares limit changes, freezes and bill payments (each confirmed and, for parents, signed); the tabs are Accueil · Famille · Payer · Activité · CreDo.

> **Changes decided for Stage 2:** simulated bill payments are included; the team wants its own face analysis instead of relying on Face ID, so an experimental, server-side 1:1 face verification for adults is added (`FACIAL_AI.md`). Where §10 below differs, this note wins.

> CreDo is a **demonstration prototype**. No real money, no bank integration, no real customer data. Every screen carries the banner **« Démonstration – aucun argent réel »**.

> **Relation to `CreDo_Cahier_des_charges.pdf`.** That earlier document defines CreDo as a crowdfunding loan platform. The team's decision of 5 December 2026 replaces it with the family wallet defined here. Only its engineering rules are carried over: integer millimes, an append-only ledger, "the AI explains, the code calculates", honest labels, and the demo banner. The PDF is in Git history (commit `1bf151c`); if it is kept in the repository, mark it as superseded so nobody builds from it.

## 1. Objective

**Let a Tunisian parent give a teenager real spending autonomy without losing control: every dinar can be asked about in the family's own language, and nothing sensitive happens without the parent's own phone.**

One sentence for the jury: *« CreDo, c'est l'argent de la famille qu'on peut interroger, et qu'un mot de passe volé ne suffit pas à vider. »*

## 2. Problem

These are **working hypotheses**. No user interview has been run yet.

| # | Hypothesis | How to test it cheaply |
|---|---|---|
| H1 | Teen pocket money is mostly cash, so parents see nothing and teens learn little about budgeting. | 5 parents, 5 teens: how is money given, what do parents know a week later? |
| H2 | Wallet screens assume comfort with written French and financial vocabulary; asking in Derja or French is easier. | Same task done by tapping and by asking; compare success and time. |
| H3 | Parents hesitate to digitise children's money because one stolen or shared password could expose the whole family. | Ask what would stop them; show the "stolen password" demo and ask again. |

Context, from secondary sources: Tunisia counted about 512,000 active mobile wallets in H1 2026, up 16.4 % ([Fintech Tunisia, citing BCT figures](https://fintechtunisia.com/blog/mobile-payments-tunisia.html)). That shows a market exists; it does not show that families want CreDo.

## 3. Target users

| User | Profile | Needs | In the MVP |
|---|---|---|---|
| **Parent (primary)** | 30–55, smartphone, 1–3 teenagers, French and/or Derja | Send money, set limits, approve exceptions, understand spending, feel safe | Yes |
| **Teen (primary)** | 13–17, own phone | Pay by QR, ask for money without a long conversation, see what is left, have their own identity in the app | Yes |
| Child under 13 | No own phone assumed | Savings view managed by a parent | No |
| Bank or payment institution (buyer) | Licensed partner | Young customers, family linkage, fewer account-takeover incidents | Pitch only |

Fictional demo family: **Leïla** (parent) and **Adam** (15). Merchant: **Librairie El Amal (démo)**.

## 4. Solution

Four things, each serving the objective:

1. **Family wallet** — a parent tops up (simulated), sends an allowance, sets per-payment and daily limits, and freezes a card-like "spend switch" instantly.
2. **Ask-and-approve** — a teen pays by QR within the limits. Above them, the request waits for the parent, who approves **on their trusted device** with device authentication.
3. **« Demande à ton CreDo »** — an assistant, shown as the user's own 3D avatar, answers money questions by text or push-to-talk and shows the transactions behind each answer. It can prepare an action; it can never execute one.
4. **Family shield** — new-device quarantine, security alerts, session list with one-tap revocation, recovery codes.

The **avatar** is the face of the assistant everywhere. It exists for attachment and clarity. It is **never** a security signal: a face on a screen proves nothing.

## 5. Main user journey

```mermaid
flowchart LR
  A[Parent signs up] --> B[Trusted device + recovery codes]
  B --> C[Creates avatar<br/>manual, or selfie if available]
  C --> D[Adds teen, shows pairing QR]
  D --> E[Teen pairs phone,<br/>customises own avatar]
  E --> F[Allowance + limits]
  F --> G[Teen pays by QR]
  G -->|within limits| H[Paid, both see it]
  G -->|over limit| I[Approval request]
  I --> J[Parent approves on trusted device]
  J --> H
  H --> K[Either asks the assistant<br/>and sees the receipts]
```

**Security beat (shown in the demo):** someone logs in with Leïla's password on another phone. They see no balance and cannot approve anything. Leïla sees the alert on her phone and revokes the session.

## 6. Existing alternatives

Read from public pages on 5 December 2026. Features not mentioned on a page may still exist.

| Alternative | What its public pages describe | What we did not find |
|---|---|---|
| **Kashy** (Tunisie Telecom with ViaMobile, launched March 2026) | Wallet, QR payments, bills, top-ups, cash-out, PIN and Face ID/Touch ID. [App Store release notes](https://apps.apple.com/app/id6756111686) mention **"Kashy Kids"** money requests with validation, caps and notifications, and **"Kashy Ados"** with parent choice of where a teen can pay and activity follow-up | A voice or AI assistant; avatar; description of new-device quarantine |
| **Flexee Pay** ([site](https://www.flexeepay.tn/en/), ages 12–25, announced as coming soon) | Parent top-ups and scheduled transfers, real-time tracking, goals, challenges, an "AI Financial Coach" for the young user | Spending limits or approvals; voice |
| **D17, Flouci** | General wallets ([overview](https://fintechtunisia.com/blog/mobile-payments-tunisia.html)) | Teen or family features |
| Cash and family trust | Free, universal | Any record |

**Honest consequence: parental controls and QR payments are not new in Tunisia.** CreDo must not be pitched as "the first family wallet". Its claim rests on the combination below, and each item must be shown working.

| Added value | Why it differs | Proof in the demo |
|---|---|---|
| Money you can **ask** about, in French or Derja, with receipts | The answer is computed by the server from the ledger; the user can open each transaction behind it | "Combien Adam a dépensé cette semaine ?" → total plus the list |
| Approval bound to the **parent's phone**, not the password | A signature from an enrolled device key is required server-side | Stolen-password scenario |
| A **teen-owned identity** (avatar) that carries across the app | Engagement hypothesis, unproven | Teen creates and hears their avatar |

## 7. Why use it regularly

| Rhythm | Trigger |
|---|---|
| Daily | Teen pays by QR; checks what is left today |
| Several times a week | Approval or money request |
| Weekly | Allowance; parent asks for the week's summary |
| Rare but decisive | Lost phone, unknown login, freeze |

Retention is a hypothesis. Measure in a pilot: weekly active families, requests per teen per week, share of payments by QR versus cash declared.

## 8. Why a bank or payment institution would care

All hypotheses to validate with a banker.

| Lever | Content | Indicator |
|---|---|---|
| Acquisition | The teen becomes a customer years before their first salary | Linked teen accounts per parent customer |
| Deposits and flows | Allowance moves from cash to account | Monthly family volume |
| Digital payment adoption | QR habit; fits the national [TUNPAY](https://fintechtunisia.com/blog/mobile-payments-tunisia.html) label announced May 2026 | QR payments per teen per month |
| Takeover resistance | Device-bound approvals reduce what a stolen password can do | Blocked attempts; support cases |
| Explainability | Fewer "what is this charge?" contacts | Questions answered by the assistant |
| Auditability | Append-only ledger and audit log | Dispute resolution time |

Limits: low revenue per teen account; children's data and consent are heavy obligations (see `SECURITY_AND_PRIVACY.md`); offering this for real needs a licensed payment institution or bank partner.

## 9. Reference project (Kashy folder)

`design/mockup/` is a static web demo: [index.html](../design/mockup/index.html), [css/style.css](../design/mockup/css/style.css), [js/app.js](../design/mockup/js/app.js) (86 lines, largely minified), [assets/logo.svg](../design/mockup/assets/logo.svg). It has no backend, persistence, tests or build step. It already carries the name "CreDo", while **Kashy is a real product of Tunisie Telecom** — CreDo must not reuse the Kashy name, logo or look, or suggest any link.

### 9.1 What exists

| Screen / part | Behaviour |
|---|---|
| Accueil | Hero with balance (hide/show), Charger / Envoyer / Retirer, five bill and top-up services, promo carousel |
| Bonus | Points, promos, rewards, promo code, referral history — all static |
| Payer | Drawn QR image, simulated scanner that always returns "Café Les Berges" |
| Historique | Text search, month and category filters |
| Profil | Identity card, completion bar, settings modals, light/dark toggle |
| Navigation | 5-tab bottom bar with raised "Payer"; sidebar on desktop; hash routing |
| Design | CSS tokens, light and dark, reduced-motion support, 360 px breakpoint |

### 9.2 Defects found by reading the code

| Finding | Where | Consequence for CreDo |
|---|---|---|
| Balance and amounts are floating-point numbers changed in the page | `app.js` lines 60, 68, 74 | Server ledger in integer millimes |
| No persistence; reload resets everything | line 7 | Server source of truth |
| The QR codes are decorative patterns, not encoded data | lines 57, 82 | Real encoding and real scanning |
| `V.pay` and `scan` are each defined twice. `scan` is a function declaration with an amount check (line 69) and is also assigned at line 59; because declarations are hoisted, the assignment wins and the checked version never runs | lines 42/58, 59/69 | One implementation, typed |
| Dates are hard-coded; history filters match on the text "déc"/"nov" | lines 44, 68, 74 | ISO dates, server filtering |
| Transaction titles are inserted as HTML without escaping | line 26 | Native text components; never build UI from strings |
| "Sécurité" switches change nothing | line 78 | Never show a control that does nothing |
| Starting balance is 0 while history shows spending | line 7 | Consistent seeded data |

### 9.3 Reuse, improve, replace, drop

| Element | Decision |
|---|---|
| Balance with hide toggle; transaction list with search and filters; confirm-before-send summary sheet; plain French error messages; light/dark tokens; central Pay button | **Reuse the idea**, rebuilt in React Native |
| Icon path data (inline SVG strings) | **Reusable** through `react-native-svg`, provided the team confirms it wrote or may reuse them (their origin is not stated) |
| QR show/scan | **Replace** with server-issued codes and the camera |
| Profile "Sécurité" | **Replace** with a working security centre |
| Violet/mint palette, skyline hero, promo carousel | **Replace** (distinct identity) |
| Bill payments and phone top-ups (STEG, SONEDE, telecom…) | **Kept as simulations** (Stage 2 decision) |
| Bonus points, referrals, promo codes, cash withdrawal, card top-up options | **Drop** — none serves the objective |

### 9.4 CreDo identity (proposed)

| Aspect | Kashy-based demo | CreDo |
|---|---|---|
| Home | Balance first | **Family and avatar first**: "Demande à ton CreDo" beside the balance |
| Tabs | Accueil · Bonus · Payer · Historique · Profil | Accueil · Famille · **Payer** · Activité · Assistant |
| Colours | Violet `#6D4AFF`, mint `#5EEAC4` | Deep navy `#0B2A4A`, teal `#4FD1C5` (as in the CreDo PDF cover), saffron `#F2A93B` for "waiting for you" |
| Dark surface | Violet-black | `#07182B` with text `#F2F6FA` |
| Tone | Offers and rewards | Calm, explicit, no promotions |

Computed contrast: white on navy 14.5:1, navy on teal 7.8:1, navy on saffron 7.3:1, teal on dark 9.6:1 — all above WCAG AA for text. Status is never carried by colour alone.

## 10. Scope

### 10.1 P0 — essential for the demo

| Area | Feature | Serves |
|---|---|---|
| Account | Parent sign-up and login; teen created by parent and paired by QR | Control |
| Security | Trusted device key, new-device quarantine, session list and revoke, recovery codes | Safety |
| Wallet | Balances, simulated top-up, allowance transfer, history with search/filter | Autonomy |
| Pay | Scan a demo merchant QR, confirm, pay | Autonomy |
| Family | Per-payment and daily limits, freeze, approval requests, money requests | Control |
| Approval | Signed approval on trusted device with device authentication | Safety |
| Assistant | Text and push-to-talk in French (Derja tried and labelled "bêta"); balance, spending, history, rules, pending requests; prepare allowance or money request | Understanding |
| Avatar | Manual customisation (skin tone, hair colour, eye colour, outfit colour, glasses), speaking preview, saved, used as the assistant | Identity |
| Insight | One weekly spending chart by category | Understanding |
| Notices | In-app inbox (refreshed while the app is open) | Safety |

### 10.2 P1 — only if P0 passes at H18

Selfie avatar through Avaturn (adults only) · Derja spoken replies · extra hairstyles and a second base body (needs assets prepared beforehand) · savings goal · scheduled allowance · own signed iOS build with Face ID and Secure Enclave key · English interface.

### 10.3 Later

Real payment institution integration · passkeys · remote push · app attestation · Arabic interface with right-to-left layout · facial-feature sliders · under-13 mode · more merchants and categories · spoken-conversation mode.

### 10.4 Explicitly excluded

Real money, card data, identity verification, credit or lending, investment advice, real bill payment (bills are simulated), loyalty points, face recognition of anyone but the consenting signed-in adult, emotion recognition, training models on user data.

## 11. Demo script (5 minutes)

| Time | Shown |
|---|---|
| 0:00 | The problem in one family |
| 0:30 | Leïla's avatar says hello; she sends Adam 20 DT with a 10 DT per-payment limit |
| 1:15 | Adam scans the bookshop QR: 6.500 DT passes |
| 1:45 | Adam tries 14 DT: waits for Leïla |
| 2:10 | Leïla approves on her phone with device authentication |
| 2:45 | Leïla asks by voice what Adam spent this week; opens a receipt |
| 3:30 | Stolen password on a third phone: nothing visible; Leïla revokes |
| 4:20 | Why a partner institution cares; honest limits |

## 12. Success criteria for the MVP

- The demo script runs three times in a row without touching code.
- Ledger postings sum to zero and cached balances equal recomputed balances after every run.
- No money moves without a tap on a confirmation screen; sensitive actions also require a device signature.
- A password alone gives no access to balances, history or approvals on a new device.
- The same avatar appears on both the preview and the assistant.
- The demo still works with the LLM unreachable (rules fallback, labelled on screen).
