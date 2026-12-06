# CreDo — Technical research

Research date: **5 December 2026**. Versions and counts change quickly; re-check before installing.

## 0. How to read the evidence

| Tag | Meaning |
|---|---|
| **[API]** | Queried directly from the npm, PyPI, GitHub or Hugging Face APIs on the research date |
| **[SRC]** | File or source code inspected |
| **[DOC]** | Official page read through a fetch tool that returns quotes and summaries |
| **[WEB]** | Search results or secondary articles; not confirmed at the source |
| **[TEST NEEDED]** | Nobody on this project has run it. Do not treat as working |

**Nothing in this document has been run on a physical iPhone or Android phone.** No speech or LLM API was called. §§1–11 are the Stage 1 research, done before anything was installed; §12 records what Stage 2 installed and measured. In GitHub tables, "open" counts issues **and** pull requests together, and "push" is the date of the last push.

## 1. The platform constraint: Windows, physical iPhones, no Mac

| Finding | Evidence |
|---|---|
| Latest stable Expo is **58.1.1** (2 Dec 2026), React Native 0.88.1, React 19.3.0 | [API] npm `bundledNativeModules.json` |
| Expo Go on the App Store lists support for **SDK 58** (58.0.5, then 58.0.8), iOS 16.4+. Its description still mentions React Native 0.86 | [DOC] [App Store](https://apps.apple.com/us/app/expo-go/id982107779) |
| Expo's setup page (modified 17 Aug 2026) still says installing Expo Go on an iPhone needs an Apple Developer membership (`eas go` + TestFlight). This predates the SDK 58 store release and conflicts with the listing | [DOC] [Expo docs](https://docs.expo.dev/get-started/expo-go/) — **verify on a team iPhone first** |
| Expo Go on a physical iPhone connects only if the CLI and the app are signed in to the same (free) Expo account | [DOC] same page |
| EAS development builds on a physical iPhone need a **paid Apple Developer Program** membership | [DOC] same page and [tutorial](https://docs.expo.dev/tutorial/eas/ios-development-build-for-devices/) |
| **Face ID does not work in Expo Go**; SecureStore `requireAuthentication` is unsupported there on devices with biometrics | [SRC] SDK 58 docs source; [DOC] [LocalAuthentication](https://docs.expo.dev/versions/v58.0.0/sdk/local-authentication/), [SecureStore](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/) |
| Remote push is unavailable in Expo Go on Android; local notifications work. The note does not state the iOS case | [SRC] SDK 58 notifications docs |
| A free Apple ID ("Personal Team"): up to 10 App IDs, 3 devices, 3 apps per device, profiles expire after **7 days** | [DOC] [Apple](https://developer.apple.com/support/compare-memberships/) |
| Sideloadly installs IPAs from Windows with a free Apple ID; needs the web (not Microsoft Store) versions of iTunes and iCloud | [DOC] [sideloadly.io](https://sideloadly.io) |
| GitHub-hosted macOS runners are free for **public** repositories. This repository is **private**: GitHub Free includes US$12 of usage and standard macOS costs US$0.062/min, about **190 macOS minutes a month** | [DOC] [billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions), [rates](https://docs.github.com/en/billing/reference/actions-runner-pricing); [API] repository visibility; the 190 figure is our division |
| Community example building unsigned Expo Go IPAs with GitHub Actions: [Expo-Go-IOS-IPA-Builder](https://github.com/Vaibhavsh0120/Expo-Go-IOS-IPA-Builder), MIT, 6 stars | [API] — shows the technique exists; we have not run it |

### Three ways to run on the team's iPhones

| Tier | How | Cost | Gives | Does not give | Status |
|---|---|---|---|---|---|
| **A (baseline)** | Expo Go from the App Store | Free | Camera, WebView, audio, SecureStore, local notifications | Face ID, Secure Enclave keys, extra native modules, reliable push | [TEST NEEDED] |
| **B (stretch)** | `expo prebuild` + unsigned build on a GitHub macOS runner, signed and installed with Sideloadly | Free within quota | Own app, Face ID usage string, native modules | Push and app attestation (free-tier availability **unconfirmed**); expires weekly | [TEST NEEDED] — our inference from the facts above |
| **C (paid fallback)** | Apple Developer Program + EAS Build | About US$99/year ([figure quoted by Sideloadly](https://sideloadly.io)) | Everything, including TestFlight | — | Only if the team chooses to pay |

**Decision:** every P0 feature must work in tier A. Tier B is a time-boxed spike done before the hackathon if rules allow. If using Sideloadly, sign with a **throwaway Apple ID**: the tool asks for Apple credentials.

Android: EAS can produce installable APKs without an Apple-style fee; no Android device was assumed or tested.

## 2. Mobile libraries

| Need | Candidate | Version (date) · licence · weekly npm downloads | GitHub ★ / forks / open / push | Expo Go | Verdict |
|---|---|---|---|---|---|
| Framework | `expo` | 58.1.1 (2 Dec) · MIT · 18.5 M | 54,020 / 15,435 / 1,009 / 5 Dec | — | **Use** |
| Routing | `expo-router` | 58.0.34 · MIT · 12.9 M | (expo repo) | Yes | **Use** |
| Server data | `@tanstack/react-query` | 5.108.5 · MIT · 95 M | 50,841 / 4,246 / 153 / 5 Dec | Yes (JS) | **Use** (polling, cache) |
| Local state | `zustand` | 5.1.0 · MIT · 98.7 M | — | Yes (JS) | Use if needed |
| Validation | `zod` | 4.6.7 · MIT · 466 M | 44,625 / 2,413 / 138 / 2 Dec | Yes (JS) | **Use** |
| API types | `openapi-typescript` | 7.13.0 · MIT · 19.7 M | — | dev tool | **Use** |
| Camera / QR scan | `expo-camera` | 58.0.14 · MIT · 5.2 M | (expo repo) | Yes | **Use** |
| QR drawing | `react-native-qrcode-svg` | 6.3.57 (2 Dec) · MIT · 1.6 M | 1,177 / 225 / 58 / 2 Dec | Yes (with `react-native-svg`) | **Use** |
| Vector graphics | `react-native-svg` | 15.16.x (SDK pins 15.16.0) · MIT · 14.7 M | 8,020 / 1,238 / 304 / 5 Dec | Yes | **Use** |
| Charts | `react-native-gifted-charts` | 1.4.83 · MIT · 393 k | 1,376 / 208 / 92 / 2 Dec | Expected (SVG) | **Use** [TEST NEEDED] |
| Charts (alt.) | `victory-native` | 44.0.0 · MIT on npm, no licence detected by GitHub · 732 k | 1,240 / 115 / 91 / 1 Dec | Needs Skia | Reserve |
| Biometric prompt | `expo-local-authentication` | 58.0.3 · MIT · 3.4 M | (expo repo) | Yes, **no Face ID** | **Use** |
| Secure storage | `expo-secure-store` | 58.0.3 · MIT · 13 M | (expo repo) | Yes, limited | **Use** |
| Randomness | `expo-crypto` | 58.0.9 · MIT · 10.4 M | (expo repo) | Yes | **Use** |
| Audio record/play | `expo-audio` | 58.0.12 · MIT · 6 M | (expo repo) | Yes | **Use**. iOS supports linear PCM output [SRC] `RecordingConstants.ts` |
| System speech | `expo-speech` | 58.0.4 · MIT · 950 k | (expo repo) | Yes | Fallback TTS |
| Local notices | `expo-notifications` | 58.1.11 · MIT · 10.9 M | (expo repo) | Local only (see §1) | P1 |
| WebView | `react-native-webview` | 14.0.1 (SDK pin) · MIT · 9 M | 7,203 / 3,198 / 121 / 14 Nov | Yes | **Use** (avatar) |

## 3. Backend and database

| Option | Facts [API] | For | Against |
|---|---|---|---|
| **Django 5.2 LTS + DRF** | Django 5.2.20 (2 Dec; 6.1.4 is newer), BSD-3; 91 k ★. DRF 3.18.3, 30 k ★ | Mature auth, ORM transactions and row locks, admin for demo inspection, Python for speech SDK; the team's earlier plan was already Django | Two languages across the stack |
| Django Ninja | 1.8.0, MIT | Less boilerplate, typed schemas | Smaller ecosystem for auth and permissions |
| FastAPI | 0.165.2, MIT | Fast to write | Auth, migrations and admin must be assembled |
| Supabase | 115 k ★, Apache-2.0 | Hosted Postgres, auth, row security | Ledger logic moves to SQL functions; speech and LLM still need a server; a second backend in 25 h |

**Decision:** Django 5.2 LTS, Django REST Framework, `drf-spectacular` 0.30.0 (BSD-3) for OpenAPI, **PostgreSQL** installed natively on the demo laptop (Docker and `psql` are not installed on the research machine).

### Ledger

| Option | Facts | Verdict |
|---|---|---|
| `django-hordak` | 2.0.0 (Nov 2024), MIT, 273 ★ | Double-entry with its own money types and database triggers; adapting to integer millimes costs more than it saves. Good reading |
| `django-ledger` | 0.9.3.2, **GPL-3.0**, 1,400 ★ | Rejected: copyleft and full business accounting |
| Formance Ledger | MIT, 1,501 ★ | Separate service in another language |
| TigerBeetle | Apache-2.0, 17.6 k ★ | Excellent, but another server to learn and operate |
| **Small in-house double-entry module** | Two tables, one posting function, tests | **Chosen.** The reason to write it: needs are tiny and must be explainable |

### Auth and supporting packages

| Package | Version · licence | Use |
|---|---|---|
| `argon2-cffi` | 25.1.0 · MIT | Password hashing (Django's Argon2 hasher) |
| `django-axes` | 9.1.0 · MIT · 1,710 ★ | Login lockout |
| `cryptography` | 51.0.1 · Apache-2.0/BSD | Verify ECDSA device signatures |
| `django-rest-knox` | 6.0.0 · MIT · 1,268 ★ | Hashed revocable tokens; **candidate** for sessions |
| `djangorestframework-simplejwt` | 5.5.1 (Jul 2025) · MIT | Rejected: revocation per session is central and stateless JWTs work against it |
| `psycopg` | 3.3.9 · LGPL-3.0 | PostgreSQL driver |
| `pytest-django` | 4.14.0 · BSD | Tests |

We chose a small `Session` table with hashed opaque tokens because each session must bind to a device and a trust level. M2 may use Knox for the token mechanics if it fits that in under an hour.

## 4. Device security and biometrics

| Candidate | Facts | Finding |
|---|---|---|
| `@sbaiahmed1/react-native-biometrics` | 0.17.1 (16 Nov), MIT, 128 ★ / 17 forks / 1 open, push 25 Nov; 36 k weekly downloads | **[SRC] inspected:** EC-256 keys are created with `kSecAttrTokenIDSecureEnclave`, `kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly`, `.privateKeyUsage`, and `.biometryCurrentSet`, `.biometryAny` or `.userPresence`; public key exported as SPKI base64. This is what tier B/C needs. Not usable in Expo Go. Small project: pin the version. Android code not reviewed |
| `react-native-biometrics` (SelfLender) | 3.0.1, **last release Sep 2022**, 695 ★, 128 open | Rejected: stale |
| `react-native-passkey` / `react-native-passkeys` | 3.7.1 (4 Dec) / 0.4.2, MIT | Later. Passkeys need a domain association; availability with a free Apple team is unconfirmed |
| `@noble/curves` | 2.4.0, MIT, 51.9 M weekly, 978 ★ | **Tier A** P-256 signing in JavaScript; key stored in SecureStore. Weaker: the key is readable by the app process |
| `expo-app-integrity` (npm) | 0.3.0, April 2023, 2 k weekly | Rejected as stale. Attestation is out of MVP |

OWASP: [MASVS](https://github.com/OWASP/masvs) latest release **v2.1.0** (Jan 2024) [API]; the MASTG and MASWE companions were updated in 2026 [WEB].

## 5. AI assistant (language model with tools)

| Option | Data terms | Limits | Verdict |
|---|---|---|---|
| **Groq**, `openai/gpt-oss-120b` or `-20b` | "By default, Groq does not retain customer data for inference requests"; logs up to 30 days for reliability or abuse; Zero Data Retention can be enabled; US storage; the page is silent on training [DOC] [your data](https://console.groq.com/docs/your-data) | Free plan table: 30 requests/min, 1,000/day, **8,000 tokens/min**, 200,000/day (the page's tab attribution is ambiguous) [DOC] [limits](https://console.groq.com/docs/rate-limits). A secondary source reports lower speech limits from 14 Dec 2026 [WEB] | **Chosen**, with a rules fallback |
| Gemini free tier | Google **uses submitted content to improve products**, human reviewers may read it, "do not submit sensitive, confidential, or personal information"; 18+ [DOC] [terms](https://ai.google.dev/gemini-api/terms) | Free Flash models | **Rejected** for a finance assistant |
| Local model (e.g. via Ollama) | Private | Hardware dependent; tool calling and Derja quality unknown | Not evaluated |
| Paid APIs | Better terms | Cost | Excluded by constraint |

Packages: `groq` 1.7.0, Apache-2.0. The tool-use page states all hosted models support tool use [DOC]; strict schema enforcement was not confirmed, so the server validates every tool argument.

At 8,000 tokens a minute, a 1,500-token request allows about five calls a minute **per organisation**. Each developer uses their own key; prompts stay short.

## 6. Speech to text

| Option | Languages | Cost / quota | Published accuracy | Privacy | Notes |
|---|---|---|---|---|---|
| **Azure Speech** | **ar-TN**, ar-SA, fr-FR, en-US listed [DOC] [languages](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support) | Free tier F0: **5 audio hours/month** real-time [DOC] [pricing](https://azure.microsoft.com/en-us/pricing/details/cognitive-services/speech-services/). [Azure for Students](https://azure.microsoft.com/en-us/free/students/): US$100, no card, full-time students | None found for ar-TN | Real-time audio processed in memory, not stored [DOC] [privacy](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/speech-service/speech-to-text/data-privacy-security) | **Primary.** SDK 1.53.1 is proprietary |
| **Groq Whisper** `large-v3` / `-turbo` | Multilingual | Free plan: 20 requests/min, 2,000/day, 25 MB files [DOC] | No Derja figure | As in §5 | Returns `avg_logprob`, `no_speech_prob`, word timestamps [DOC] [speech](https://console.groq.com/docs/speech-to-text). **Fallback** |
| Device recogniser `expo-speech-recognition` | Depends on the OS | Free | Unknown; ar-TN on iOS unverified | On device or Apple/Google | 58.1.2, MIT, 700 ★. Needs an own build (tier B/C) |
| `whisper.rn` / `react-native-executorch` | On device | Free | — | Best | 0.7.4 MIT 811 ★ / 0.11.1 1,803 ★. Native builds, large models: later |

### Tunisian Derja models on Hugging Face

All error rates are **self-reported on different test sets and cannot be compared**. [DOC] model cards; [API] downloads and licences.

| Model | Licence | Reported error | Downloads 30 d | Verdict |
|---|---|---|---|---|
| [TheBiggyBang/whisper-small-tunisian-derja(-ct2)](https://huggingface.co/TheBiggyBang/whisper-small-tunisian-derja) | Apache-2.0; trained on LinTO data stated CC-BY-4.0 | CT2 int8: WER 30.4 (normalised 29.5), CER 12.0, 482 clips. Untuned whisper-small: WER 79.1 on the same set | 526 (CT2) | **Best local candidate**: 250 MB, card recommends it for CPU use; run with `faster-whisper` 1.2.1 (MIT). [TEST NEEDED] |
| [linagora/linto-asr-ar-tn-0.1](https://huggingface.co/linagora/linto-asr-ar-tn-0.1) (Kaldi/Vosk) | Apache-2.0 | WER 4.5–37.5 across six sets; 20.5 on TunSwitch code-switch | 0 reported | Alternative; older toolkit |
| [montachouig/whisper-large-v3-tunisian](https://huggingface.co/montachouig/whisper-large-v3-tunisian) | Apache-2.0 | Validation WER 21.7 only | 196 | LoRA on large-v3: needs GPU in practice |
| [oddadmix/Whisperv3-tunisian-codeswitch](https://huggingface.co/oddadmix/Whisperv3-tunisian-codeswitch) | **No licence** | Blind-test WER 15.2 | 757 | **Cannot use** |
| [TuniSpeech-AI/whisper-tunisian-dialect](https://huggingface.co/TuniSpeech-AI/whisper-tunisian-dialect) | **CC-BY-NC-4.0** | No figures | 526 | Rejected: non-commercial |

## 7. Speech synthesis

| Option | Tunisian voice | Visemes | Licence / cost | Verdict |
|---|---|---|---|---|
| **Azure neural TTS** | `ar-TN-ReemNeural`, `ar-TN-HediNeural` [DOC, summary-grade for the voice rows] | **ar-TN: viseme IDs; fr-FR: viseme IDs and blend shapes** [DOC] verbatim table. Events documented through the Speech SDK | F0: 0.5 M characters/month | **Primary** |
| iOS/Android system voices (`expo-speech`) | No Tunisian voice assumed | None | Free | Offline fallback |
| `HeadTTS` (Kokoro-based) | No | Yes | MIT, 187 ★ | English-centred; not needed |
| Derja TTS on Hugging Face ([Nouira-Oussema/Tunisian-TTS](https://huggingface.co/Nouira-Oussema/Tunisian-TTS), [silma-tts-derja](https://huggingface.co/Ghazouaniwala/silma-tts-derja)) | Yes | No | **CC-BY-NC-4.0**; others found had no licence | Rejected |

Azure reads Arabic script; Derja replies must be authored in Arabic script and checked by a native speaker.

## 8. Avatar

### 8.1 Selfie-to-3D services

| Service | Free path | Price | Rights | Selfie data | Verdict |
|---|---|---|---|---|---|
| **Avaturn** [DOC] [integration](https://docs.avaturn.me/docs/integration/overview/), [pricing](https://avaturn.me/pricing/), [terms](https://docs.google.com/document/d/e/2PACX-1vT5_TR6-MNs29LqI-LLKHvIKHVE0iluuapOpHODGRVDaqyfuCsEgaiE3ZIliI1-FN_-9rxJZ3iVo_jJ/pub), [privacy](https://docs.google.com/document/d/e/2PACX-1vT-lYthxjPO4SbgkB2kJN8dTFWvRVdF3srOs37oRBgL7IYXK0PAD62u-tF8JXo8ULV6_KVfRW_kuIMo/pub) | Web embed "free", export from the embed, native WebView supported. REST API paid only | PRO US$800/month | Terms §4 allow commercial use after written notice, with attribution; §7 speaks of personal use only and excludes commercial use — **contradictory**. Avatars remain Avaturn's property. Own-server storage not addressed | Google Cloud and AWS; anonymised data may be kept for improvement "as long as necessary"; minimum age 13 | **Optional P1, adults only, prototype only.** Documents dated 2023, site footer 2025: confirm it still works |
| **MetaPerson / Avatar SDK** [DOC] [pricing](https://avatarsdk.com/pricing-cloud/), [web integration](https://docs.metaperson.avatarsdk.com/web_integration/), [EULA](https://avatarsdk.com/eula/), [privacy](https://avatarsdk.com/privacy-policy/) | First avatar free in their UI; 7-day **API** trial; embedded export may be inactive below Pro | Pro US$800/month | EULA: accounts only for **business entities**, no personal accounts; no clear grant to embed avatars in a third-party app | Privacy policy allows using image data to train vision algorithms, with named exemptions that do not include the web Creator | **Rejected** |
| Ready Player Me | — | — | — | — | **Gone**: acquired by Netflix, public services ended 31 Jan 2026 [WEB] [TechCrunch](https://techcrunch.com/2025/12/19/netflix-acquires-gaming-avatar-maker-ready-player-me/) |
| Union Avatars | — | — | — | — | Reported shut down by a competitor's blog [WEB] |

### 8.2 Open and manual sources

| Source | Facts | Verdict |
|---|---|---|
| **MPFB** (MakeHuman for Blender) | 829 ★, v2.0.18 (Oct), push 26 Nov; assets CC0/CC-BY | **Chosen** base for manual avatars |
| TalkingHead sample `mpfb.glb` | README states CC0. **[SRC] we parsed the file:** 52/52 ARKit shapes, 14/15 Oculus visemes (`viseme_sil`, the neutral one, absent), 67 joints, 83,686 triangles, **36.8 MB** with 7 PNG textures (about 19 MB); separate hair, clothing, eye, eyebrow meshes and materials. A female model | **Use as first avatar.** Must be compressed; compressed size **not measured**. Check each included MPFB asset's own licence |
| Other TalkingHead samples (Ready Player Me, Avaturn, Avatar SDK, VRoid) | README marks them non-commercial | Do not ship |
| Microsoft Rocketbox | MIT, **archived** (2022), needs re-rigging | Not in 25 h |
| VRoid Studio / [CharacterStudio](https://github.com/M3-org/CharacterStudio) (MIT, 402 ★) | VRM, anime-leaning; VRM mouth presets are not the ARKit/viseme set without conversion | Rejected for likeness |
| DECA (2,544 ★, 2023), EMOCA | Face reconstruction research; non-standard or non-commercial licences, no rigged avatar | Rejected |
| Hunyuan3D-2, TRELLIS | Generate static meshes, no face rig | Rejected |

**Conclusion: we found no free, open-source, commercially usable pipeline from a selfie to a rigged, lip-sync-ready avatar.** The honest fallback is manual customisation.

### 8.3 Rendering on mobile

| Approach | Facts | Expo Go | Verdict |
|---|---|---|---|
| **WebView + three.js + TalkingHead** | TalkingHead 1.8.2 (25 Oct), **MIT**, 1,731 ★ / 378 / 7 open; three 0.187 MIT. [SRC] `speakAudio` consumes `visemes`/`vtimes`/`vdurations`. README: tested on desktop browsers and iPad; iPhone not mentioned | Yes | **Chosen** |
| `expo-gl` + `@react-three/fiber` | fiber 9.8.2, MIT, 34 k ★. `expo-three` stale (Jul 2024, 103 open). Older reports of texture loading failures in React Native [WEB] | Yes | Backup; lip sync would be rebuilt |
| `react-native-filament` | 1.11.0 (May 2026), MIT, 1,435 ★ | No | Later |
| `react-native-webgpu` | 0.27.1 (2 Dec), MIT, 1,296 ★ | No | Later |

Known risk: iOS WebView processes can crash under GPU memory pressure with large models [WEB] ([report with 45 MB GLB](https://discourse.threejs.org/t/ios-webview-crash-when-45mb-glb-loaded/61515)). **[TEST NEEDED] on the oldest team iPhone.**

### 8.4 Lip sync

| Option | Input | Facts | Verdict |
|---|---|---|---|
| **Azure viseme events → TalkingHead** | Timings from TTS | Works for ar-TN and fr-FR per Microsoft's table; needs our 22-to-15 mapping | **Primary** |
| TalkingHead text modules | Text | French and English included; **no Arabic** [DOC] README | French fallback |
| [HeadAudio](https://github.com/met4citizen/HeadAudio) | Audio only | MIT, 61 ★, v1.1.0; README: tested on iPhone/iPad Safari; accuracy "far from optimal"; shipped model trained for English | **Fallback** for any audio |
| `wawa-lipsync` | Audio | 0.0.2, last push Nov 2025 | Not needed |
| Rhubarb Lip Sync | Offline files | 2,844 ★, release 2025 | Not real time |

## 9. Competitors and market

See `PRODUCT_SPEC.md` §6. Sources: [Kashy listing](https://apps.apple.com/app/id6756111686), [Kashy launch](https://afriqueitnews.com/fintech/tunisie-telecom-lance-dans-fintech-avec-portefeuille-mobile-kashy/), [Flexee Pay](https://www.flexeepay.tn/en/), [wallet landscape](https://fintechtunisia.com/blog/mobile-payments-tunisia.html).

## 10. Legal notes (not legal advice)

| Topic | Finding | Evidence |
|---|---|---|
| Personal data | Organic Law 2004-63 still in force; a replacement bill is not enacted | [WEB] [commentary](https://www.recordinglaw.com/world-laws/world-data-privacy-laws/tunisia-data-privacy-laws/); official text not retrieved |
| Children | Guardian consent **and family judge authorisation** (Art. 28) | [WEB] same, to verify against the statute |
| Sensitive data | Art. 14 categories need express consent and authority approval; biometrics not named in the commentary's list, other guides treat them as sensitive | [WEB], conflicting |
| Transfers abroad | Authority (INPDP) authorisation (Art. 52) | [WEB] |
| Authority availability | The earlier CreDo PDF reports the INPDP not functioning since 2024 | Unofficial source |
| Payments | Operating a wallet needs a payment institution licence or bank partner | [WEB] landscape article |

## 11. What remains unverified

1. Expo Go SDK 58 on each team iPhone.
2. Unsigned build on GitHub Actions plus Sideloadly.
3. WebView avatar: load time, memory, frame rate, audio playback, silent switch.
4. Compressed model size and visual quality.
5. Azure account availability, ar-TN recognition quality, viseme events from the Python SDK on Windows.
6. Derja accuracy of any model on our speakers.
7. Avaturn export: still operating, morph targets present in a real export.
8. Groq quotas shown in each team member's console.
9. PostgreSQL install on the demo laptop; tunnel reachability on the venue network.

Each has a gate and a fallback in `IMPLEMENTATION_ROADMAP.md`.

## 12. Stage 2: facial AI and measured results

### 12.1 Facial AI candidates

| Candidate | Facts (5 Dec 2026) | Verdict |
|---|---|---|
| OpenCV Zoo YuNet + SFace | [opencv_zoo](https://github.com/opencv/opencv_zoo) 1,161 ★, push 20 Oct; YuNet MIT, SFace Apache-2.0 (licence files read); SFace LFW 0.994 | **Chosen** for detection and 1:1 matching |
| MediaPipe Face Landmarker | 38 k ★, v1.3.0 (3 Dec), Apache-2.0; 478 landmarks, 52 blendshapes, head matrix; model card excludes identity recognition | **Chosen** for pose and movement only |
| InsightFace | 30 k ★; README: models for **non-commercial research only** | Rejected |
| DeepFace | 23.8 k ★, MIT wrapper over third-party weights | Not used |
| facenox/face-antispoof-onnx | 286 ★, Apache-2.0, release Jan 2026; MiniFAS 600 KB; evaluated on CelebA-Spoof (research dataset). Preprocessing read in source and reproduced | **Used, prototype only** |
| minivision-ai/Silent-Face-Anti-Spoofing | 1,860 ★, Apache-2.0, last push 2023 | Origin of the architecture |
| On-device: VisionCamera + ML Kit, onnxruntime-react-native, MediaPipe native | Need a development build | Not possible in Expo Go; later |
| MediaPipe in a WebView (browser package) | Possible in principle; `getUserMedia` in Expo Go's WebView untested | Candidate for live avatar tracking |

### 12.2 Installed and measured

Python 3.12; Django 5.2.20; PostgreSQL 17.12 (EDB portable binaries); Expo 58.1.1, React Native 0.88.1. Exact lists: `docs/licences/`. Test results: `IMPLEMENTATION_STATUS.md`. Face measurements and the anti-spoofing weakness: `FACIAL_AI.md` §6.

Corrections to Stage 1 statements: the sample avatar's morph data is already stored sparsely; texture resizing alone gave 20.4 MB, removing per-expression normals 11.6 MB. `react-native-webview` 14.0.1's combined prop type resolves to `never` under TypeScript 6 and needs a cast. Expo Router in SDK 58 passes `navigateToTab` (not `navigation`) to a custom tab bar.

## 13. Stage 3: assistant, voice and avatar (5 December 2026)

Registry, repository and model-card figures were read from the npm, PyPI, GitHub and Hugging Face APIs on that day.

### 13.1 AI framework

| Candidate | Facts | Verdict |
|---|---|---|
| **Pydantic AI** (`pydantic-ai-slim` 2.79.0) | MIT, 21.5 k ★, pushed the same day; any OpenAI-compatible server and Groq; tools as typed outputs; scripted models for tests | **Chosen**: one request returns exactly one validated tool call |
| `groq` SDK alone | Apache-2.0 | Would mean writing the validation ourselves |
| LangChain / LangGraph | Agent loops and graphs | More machinery than one routing step needs |

### 13.2 Avatar speech

| Candidate | Facts | Verdict |
|---|---|---|
| **`@interviewflowai/talking-avatar` 0.3.0** | MIT code and 1 MB model, 21 ★, 913 weekly downloads, pushed 23 Nov; causal network on log-mel frames; README: 82 % of 10 ms frames and 99 % of p/b/m closures on held-out **English** speakers; other languages drawn with nearest English shapes; ships its own Rocketbox avatars | **Model and viseme code used**; its renderer and avatars are not, so the user's own avatar stays. Young, small project: version and checksum pinned |
| HeadAudio 1.1.0 | MIT, 61 ★; MFCC classifier; its README calls accuracy "far from optimal" | Fallback candidate |
| `@pixiv/three-vrm` 3.6.1 | MIT, 2.3 k ★ | For VRM files; our avatar is a GLB with ARKit and Oculus shapes already. Not needed |
| TalkingHead 1.8.2 | already in place | Kept for rendering, blinking and idle motion |
| Rhubarb Lip Sync | offline files | Not needed once analysis runs in the page |

### 13.3 Speech recognition and synthesis

| Item | Finding |
|---|---|
| faster-whisper 1.2.1 / CTranslate2 4.9.2 | Planned, installed, then **refused by Windows application control** (error 4551) on the development PC |
| ONNX Runtime 1.32 (already used for the face model) | Loads normally. **Chosen**: own 150-line Whisper decoder (greedy) |
| Tunisian Derja | `TheBiggyBang/whisper-small-tunisian-derja` (Apache-2.0) ships only PyTorch and CTranslate2. Its weights were placed into the ONNX export of Whisper small; all 478 differing tensors were located |
| Piper 1.9.0 (GPL-3.0) | Local voices with phoneme timings. **No freely licensed Tunisian voice found** |
| Azure Speech | Only option known to us with Tunisian voices; no account available; adapter written, never exercised |

### 13.4 Local language model

llama.cpp b13018 (Vulkan) with Qwen3.5-4B Q4_K_M (Apache-2.0, 2.7 GB) was downloaded and checksum-verified, but **Windows refused to run the executable** on the development PC. We did not try to get around that. The language-model path is therefore tested with scripted models only: **no real model's accuracy has been measured.**

### 13.5 Test audio

Google FLEURS (CC-BY-4.0) for French, English and Egyptian-accented Standard Arabic; LINAGORA LinTO test splits (CC-BY-4.0) for Derja. Results: `AI_AND_VOICE_RELIABILITY.md` §6.

### 13.6 Speech engine stability

With synthesis and recognition inside the web server, browser testing produced calls that did not return for minutes, after which the server stopped answering. Synthesis alone (30 repetitions, then 32 from changing threads) did not reproduce it, and the root cause is **not established**. Changes made: engines in separate processes with a time limit; ONNX Runtime thread spinning disabled. Measured side effect on an idle server: speech 0.8–2.8 s → 0.1–0.3 s, an 8 s transcription 7.3 s → 2.1 s.

