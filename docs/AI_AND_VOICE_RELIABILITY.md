# CreDo — AI and voice reliability

State at the end of Stage 3, 5 December 2026. Every figure below was measured on one Windows laptop (i5-13420H, CPU only). **Nothing was tested on a phone, by a Tunisian user, or with a real language model.**

**Voice is not reliable enough to act on by itself, and CreDo never lets it.**

## 1. What is promised

1. **Figures come from the ledger and are computed by code.** Sentences come from templates; free model text is never shown.
2. **Nothing moves without a tap** on a card showing recipient and amount; a parent also signs with the device.
3. **Amounts are read by code from the user's own words.** When they could mean two things, CreDo asks.
4. **A recipient must be named by the user.** A model cannot add one.
5. Answers about operations list them as receipts. "No data" and "incomplete period" are said.

A wrong *interpretation* is still possible (wrong period, wrong teenager). The answer restates what was understood.

## 2. How a message is handled

```mermaid
flowchart LR
  V[Recording] --> STT[Whisper on the server] --> T[Transcription shown<br/>editable] --> M
  K[Typed text] --> M[Message]
  M --> G{Fixed guards:<br/>advice, injection, unfreeze}
  G -->|pass| E{Model configured?}
  E -->|yes| L[Model picks one tool] -->|fails| R[Rules]
  E -->|no| R
  L & R --> C[Code: permissions, who, amount]
  C -->|read| A[Computed answer + receipts]
  C -->|prepare| P[Card] --> U[Tap, retype if dictated] --> S[Device signature] --> X[Same services as the buttons]
  C -->|unsure| Q[Question back]
```

| Piece | Choice |
|---|---|
| Framework | Pydantic AI 2.79 (MIT): each tool is a typed output, one request, no agent loop, no retry |
| Model | **Optional.** Groq (`openai/gpt-oss-20b`) with a key and the user's consent, or any OpenAI-compatible server |
| Default | Deterministic rules for French, English, Standard Arabic and Derja (Arabic and Latin script). The screen says « Mode simplifié » |
| What a model receives | The user's role and message. No balance, history, identifier, name list or credential (tested) |
| Tools | `API_SPEC.md` §12. Execution tools are reachable only from the confirmation endpoint |
| Logging | Proposals and executions go to the append-only audit log, without message text |

### 2.1 Guards

| Risk | Guard | Test |
|---|---|---|
| Invented figure or free text | Only templates are displayed | scripted model returning text → ignored |
| Unknown tool or invalid argument | Validation, then the rules | scripted model |
| Invented recipient or limit | Must appear in the message | scripted model |
| Model offered a forbidden tool | Tools filtered by role | teen sees no parent tool |
| Provider down | Rules, labelled; no new call for 30 s | scripted failure |
| Instructions hidden in a note | Notes are never sent to a model; every action needs a tap | hostile memo |
| Injection, investment or credit advice, unfreezing | Refused before any model | yes |
| Another family, a teen asking about a parent | Same permission functions as the screens | yes |
| Client claiming biometric success | Ignored; signature required | yes |

## 3. Amounts

| Said | CreDo does |
|---|---|
| number + dinar / DT / دينار | dinars |
| number + millime / مليم | millimes |
| « dinar ou noss », « دينار و نص », "a dinar and a half" | 1.500 |
| bare number below 100 | assumes dinars, shown in full on the card |
| bare number of 100 or more, « khamsa lef », « خمسة لاف » | asks: dinars or millimes |
| two different amounts, a correction | asks |
| a half or quarter it cannot attach to a number | asks |
| above 100 DT | extra warning on the card |

The Derja and Arabic word lists and templates were written without a native-speaker review. **Do this before showing Derja.**

## 4. Voice

### 4.1 Engines

| Language | Recognition (local) | Spoken voice (local) |
|---|---|---|
| French | Whisper small | Piper `fr_FR-siwis` |
| English | Whisper small | Piper `en_US-ljspeech` |
| Standard Arabic | Whisper small | Piper `ar_JO-clartts` (male, classical reading style; the avatar is female) |
| Tunisian Derja (**bêta**) | `TheBiggyBang/whisper-small-tunisian-derja` | **No free Tunisian voice**: the Arabic voice reads Derja text |

Both recognisers run on ONNX Runtime with greedy decoding. The Derja weights were placed into the Whisper ONNX graph by `scripts/convert_derja.py` (all 478 differing tensors located). Optional, never exercised: Groq Whisper, Azure voices (which include Tunisian ones).

Speech engines run in **separate processes with a time limit** (45 s). When one stalls or crashes it is restarted; the app then uses the phone's voice, or asks for typing. See §7.

### 4.2 Safeguards on dictation

| Rule | Detail |
|---|---|
| The transcription is always shown and editable | Nothing is sent without a tap |
| Confidence band | `reject`: average log-probability < −1.0, no-speech > 0.6, empty or looping → nothing is acted on. `review`: in between, or any money word. `high`: otherwise |
| Uncorrected dictated amount | Must be **typed again** to confirm (server-enforced) |
| A spoken « oui » | Confirms nothing |
| Audio | Held in memory, never stored; the phone deletes its file; only a hash of the text is kept one day |

Thresholds are not calibrated, and the bands are weak evidence: in the tests below, wrong transcriptions were often rated `high` by the recogniser.

## 5. What was not measured

Any phone microphone; any Tunisian speaker recording CreDo commands; background noise other than white noise; any language model; Azure or Groq; the Derja and Arabic wording as judged by people.

## 6. Measurements

Reproduce with the commands in `SETUP.md` §6. Raw outputs are in `server/evaluation/results/`.

### 6.1 Recognition on recordings of real people (public test sets, not CreDo commands)

| Language and set | Clips | WER (95 % bootstrap) | CER |
|---|---|---|---|
| French, FLEURS | 25 | **11.8 %** (9–15) | 5.1 % |
| English, FLEURS | 25 | **7.2 %** (5–10) | 3.0 % |
| Arabic, FLEURS (Egyptian speakers reading Standard Arabic) | 25 | **23.2 %** (19–29) | 6.4 % |
| Tunisian Derja, LinTO test splits, **Derja model** | 25 | **25.0 %** (15–35) | 7.3 % |
| Same clips, plain Whisper small | 25 | 56.8 % (48–66) | 22.7 % |

Caveats: 25 clips is small. LinTO is the Derja model's own data family: its authors say their held-out recordings were not trained on, but speakers may overlap. Sentences are read or conversational speech, not money commands. A first English run showed 69.7 % because CreDo discarded very quiet recordings as silence; that defect was fixed and the table shows the rerun.

### 6.2 Spoken commands with **synthetic** voices, through the rules engine

58 commands (the held-out set) read by the Piper voices, then recognised and interpreted. **Optimistic in some ways, pessimistic in others: not a measure for users.** Derja is read by a Standard Arabic voice, which explains much of its poor score.

| | n | WER clean / noisy | Task success clean | Task success, white noise 10 dB |
|---|---|---|---|---|
| All | 58 | 24.8 % / 33.2 % | **66 %** (53–76) | **50 %** (38–62) |
| French | 20 | 19.4 / 28.8 | 60 % (39–78) | 45 % (26–66) |
| English | 14 | 5.9 / 7.1 | 93 % (69–99) | 93 % (69–99) |
| Arabic | 12 | 31.5 / 37.0 | 58 % (32–81) | 33 % (14–61) |
| Derja | 12 | 62.3 / 83.0 | 50 % (25–75) | 25 % (9–53) |

Brackets are 95 % Wilson intervals. "Task success" = right tool and arguments, and the amount right or asked.

**Wrong amounts reaching a card: 2 of 15 clean, 2 of 15 noisy** (English and Arabic). In each, « and a half » was misheard and dropped. The parser now asks when it meets a fraction it cannot place; applied to the four recorded transcriptions, three now ask. One remains: noisy Arabic where « ونصف » became an unrelated word, so « 5 » is shown for « 5.5 ». The audio run was not repeated after the fix. **This is why the card, the retyping and the signature exist.**

### 6.3 Typed commands (61 held-out sentences, rules engine)

| | Tool correct | Amounts right or asked | Silently wrong amounts |
|---|---|---|---|
| **First run (the honest held-out figure)** | **49/61 = 80 %** (69–88) | 16/17 | **1** (« خمسة لاف » read as 5 DT) |
| After fixing that defect and the missed phrasings | 60/61 = 98 % (91–100) | 17/17 | 0 |

The second row is **not** held-out any more. By language in the first run: French 13/20, English 13/14, Arabic 12/12, Derja 11/15. The same developer wrote the rules and the sentences, so both rows overstate what users would get.

### 6.4 Language model

**Not measured.** No API key was available, and Windows refused to run the downloaded local runtime. The path is tested only with scripted models (10 tests). Before using one:

```powershell
python manage.py eval_assistant --engine llm --show-errors --save
```

### 6.5 Speed (spot checks on the laptop, server otherwise idle)

| Step | Time |
|---|---|
| Typed answer | under 0.2 s |
| Speech for an answer | 0.1–0.3 s once the voice is loaded |
| Transcription of an 8 s recording | about 2 s; about 9 s when switching between Derja and the other languages reloads a model |

With three headless browsers rendering 3D on the same machine, speech and recognition took many seconds.

### 6.6 Still to do: the team's own recordings

Four speakers × 15 sentences, with written consent, kept outside Git:

```text
<folder>/manifest.jsonl   {"file":"a1.m4a","lang":"aeb","role":"parent","text":"ابعث عشرة دنانير لآدم","tool":"prepare_transfer","subject":"Adam","amount":10000}
python manage.py eval_voice recordings <folder>
```

## 7. Known weaknesses

- **Derja is bêta** for typed commands and weak for spoken ones.
- Recognition errors on names (« Adam » heard as « Haddan », « Radan ») and on « dinars » (« dinners », « d'innards ») are common in synthetic French and English.
- **Speech stability.** During browser testing the web server stopped answering when a synthesis call stalled for minutes; the cause was not established. Since moving the engines into separate processes: three full browser runs, two clean (16/16) and one 15/16 with a stall of about 20 s in which ordinary requests also timed out; its cause is also unknown. Rehearse on the demo laptop with other programs closed, and keep typing as the fallback.
- One speech model in memory at a time (about 2 GB each).

## 8. Feedback and improvement

- « Signaler » under an answer, a transcription, a receipt's category or a tip.
- Stored only with the `feedback` consent: kind, language, the sentence and the comment with family names, e-mails and long numbers removed, tool and engine. No audio, balance or transaction. 90 days; deleted on withdrawal.
- A person reads it, then adds test sentences, parser rules or templates. **CreDo does not learn automatically**, trains nothing and shares nothing.
- Quality is measured with the evaluation commands above on public or synthetic data, or recordings given with explicit consent.
