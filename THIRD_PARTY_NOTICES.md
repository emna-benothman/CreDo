# Third-party notices

Status on 5 December 2026, after Stage 3. Licences are as declared by each package or model; this is not a legal review. **Complete lists with exact versions, including transitive packages, are in `docs/licences/python.txt` (98) and `docs/licences/npm.txt` (573)**; regenerate with `py -3.12 scripts/license_report.py`.

## 1. The team's own material

| Item | Where | Note |
|---|---|---|
| HTML mockup, its design language and icon path strings | `design/mockup/`, reused in `apps/mobile/src/ui/Icon.tsx` | Described by the team as its own design. If any icon was copied from an icon set, add that set here |
| "Kashy" name | former name of the mockup folder | A product of Tunisie Telecom. Not used in the app |
| CreDo mark and hero artwork | `apps/mobile/src/ui/Logo.tsx`, `Hero.tsx` | Drawn for this project |

## 2. Mobile app (direct dependencies, installed)

| Package | Version | Licence |
|---|---|---|
| expo; expo-camera, -constants, -crypto, -font, -image-manipulator, -linking, -local-authentication, -router, -secure-store, -speech, -splash-screen, -status-bar; @expo/metro-runtime | 58.x | MIT |
| expo-asset, expo-audio, expo-file-system, expo-notifications | 58.x | MIT |
| react, react-dom | 19.3.0 | MIT |
| react-native | 0.88.1 | MIT |
| react-native-webview | 14.0.1 | MIT |
| react-native-svg | 15.16.0 | MIT |
| react-native-qrcode-svg | 6.3.57 | MIT |
| react-native-safe-area-context, react-native-screens | 5.11.1, 4.30.1 | MIT |
| react-native-web (test build only) | 0.21.4 | MIT |
| @tanstack/react-query | 5.108.5 | MIT |
| @noble/curves, @noble/hashes | 2.4.0 | MIT |
| @expo-google-fonts/plus-jakarta-sans | 0.4.2 | MIT; **font: SIL OFL 1.1** |
| typescript, @types/react (development) | 6.0.3, 19.3.x | Apache-2.0, MIT |

Transitive: mostly MIT, ISC, BSD, Apache-2.0; two MPL-2.0 build tools; one CC-BY-4.0 data package; `node-forge` is dual "BSD-3-Clause OR GPL-2.0" and is used under BSD.

## 3. Backend (direct dependencies, installed)

| Package | Version | Licence |
|---|---|---|
| Django | 5.2.20 | BSD-3-Clause |
| djangorestframework | 3.18.3 | BSD-3-Clause |
| argon2-cffi | 25.1.0 | MIT |
| cryptography | 51.0.1 | Apache-2.0 OR BSD-3-Clause |
| psycopg, psycopg-binary | 3.3.9 | **LGPL-3.0-only**, used unmodified |
| python-dotenv | 1.2.4 | BSD-3-Clause |
| waitress | 3.0.2 | ZPL 2.1 |
| qrcode | 8.2 | BSD |
| mediapipe | 1.3.0 | Apache-2.0 |
| opencv-contrib-python | 4.14.0.94 | Apache-2.0 (bundles third-party libraries, see its licence files) |
| onnxruntime | 1.32.0 | MIT |
| numpy | 2.5.5 | BSD-3-Clause and others |
| pillow | 13.0.0 | MIT-CMU |
| pydantic-ai-slim (with the `openai` client) | 2.79.0 (openai 3.65.0) | MIT (Apache-2.0) |
| av (PyAV, bundles FFmpeg libraries) | 19.0.2 | BSD-3-Clause; FFmpeg parts have their own (L)GPL terms |
| tokenizers | 0.23.3 | Apache-2.0 |
| onnx | 1.23.2 | Apache-2.0 |
| **piper-tts** (speech synthesis, includes espeak-ng data) | 1.9.0 | **GPL-3.0-or-later**. Used unmodified on the server. Distributing a server image that contains it brings GPL obligations: replace it or comply before any release |
| pytest, pytest-django, pip-audit, jiwer (development) | 9.2.0, 4.14.0, 2.10.1, 4.0.0 | MIT, BSD, Apache-2.0, Apache-2.0 |
| PostgreSQL (portable binaries, downloaded) | 17.12 | PostgreSQL Licence |

## 3b. Voice service `api/` (direct dependencies, installed with `npm ci`)

| Package | Version | Licence |
|---|---|---|
| fastify, @fastify/rate-limit, @fastify/static, @fastify/websocket | 5.12.8, 10.3.0, 8.3.0, 11.3.8 | MIT |
| zod | 3.25.76 | MIT |
| @anthropic-ai/sdk (optional model provider) | 0.40.1 | MIT |
| tsx, vitest (development) | 4.23.15, 2.1.9 | MIT |
| typescript (development) | 5.9.3 | Apache-2.0 |

The speech models and voices it uses on this computer are those of section 4, served by the backend. `ml/` (training scripts for a derja Whisper) adds Python dependencies listed in `ml/requirements.txt`, **not reviewed here**; the voice `facebook/mms-tts-ara` it mentions is CC-BY-NC 4.0 (demonstration only) and is not used by CreDo.

## 4. Models and assets (downloaded by setup, not committed)

| Item | Source and pin | Licence | Condition |
|---|---|---|---|
| YuNet `face_detection_yunet_2023mar.onnx` | opencv_zoo @ 48b10fa | MIT (Shiqi Yu) | keep notice |
| SFace `face_recognition_sface_2021dec.onnx` | opencv_zoo @ 48b10fa | Apache-2.0 | keep notice; training-data terms not reviewed |
| WeSpeaker ResNet34 `wespeaker_resnet34_LM.onnx` (speaker verification), as redistributed by sherpa-onnx (`speaker-recongition-models` release, SHA-256 pinned in `scripts/fetch_models.py`) | WeSpeaker project, Apache-2.0 | keep notice; trained on VoxCeleb: **training-data terms not reviewed, check before any commercial use** |
| LibriSpeech `validation.clean` recordings (tests only, never committed or shipped) | OpenSLR / Hugging Face `openslr/librispeech_asr` | CC-BY-4.0 (V. Panayotov et al.) | attribute; used by `scripts/e2e/fetch_voice_corpus.py` |
| `face_landmarker.task` | Google MediaPipe models, version 1 | Apache-2.0 (per model card) | not for identity recognition or surveillance |
| `best_model_quantized.onnx` (anti-spoof) | facenox/face-antispoof-onnx @ 2f8dd93, based on Minivision's Silent-Face-Anti-Spoofing | Apache-2.0 | trained on a research dataset (CelebA-Spoof): **prototype only** |
| three.js | npm 0.186.1 | MIT | keep notice |
| TalkingHead (Mika Suominen) | npm 1.8.2 | MIT | keep notice |
| `mpfb.glb` avatar (modified: textures resized, expression normals removed) | TalkingHead repository @ 1563de1 | CC0 per its README | confirm each included MPFB asset |
| Whisper small, ONNX export (`onnx-community/whisper-small` @ 36050c4) with tokenizer and settings from `openai/whisper-small` @ 973afd2 | Hugging Face | Apache-2.0 (base model) | keep notice |
| Tunisian Derja Whisper small (`TheBiggyBang/whisper-small-tunisian-derja` @ 7adf288), **weights placed into the ONNX graph above by `scripts/convert_derja.py`** | Hugging Face | Apache-2.0; trained on LINAGORA LinTO data, CC-BY-4.0 | **attribute LINAGORA LinTO**; modified form: format conversion only |
| Piper voice `fr_FR-siwis-medium` | rhasspy/piper-voices @ 0e65c26 | dataset CC-BY-4.0 (SIWIS) | attribute |
| Piper voice `en_US-ljspeech-medium` | same | dataset public domain (LJ Speech) | |
| Piper voice `ar_JO-clartts-medium` | same | dataset CC-BY-4.0 (ClArTTS) | attribute |
| Audio-to-viseme model and code (`@interviewflowai/talking-avatar` 0.3.0, InterviewFlowAI) | npm | MIT; model trained on LibriTTS-R (CC-BY-4.0) | keep notice; one export line is added to the bundle at download |
| Qwen3.5-4B GGUF (`unsloth/Qwen3.5-4B-GGUF`) and llama.cpp b13018 (**optional**) | Hugging Face, GitHub | Apache-2.0, MIT | downloaded only with `fetch_models.py llm`; not run by us (see status) |
| Evaluation audio, downloaded outside the repository: Google FLEURS; LINAGORA LinTO test splits | Hugging Face | CC-BY-4.0 | not redistributed |
| MediaPipe sample photos (tests only) | mediapipe-assets bucket | licence not stated | not redistributed; test use only |
| Expression-crop logic | reimplemented from facenox/face-antispoof-onnx | Apache-2.0 | credited in `server/face/engine.py` |

## 5. Optional external services (off unless a key is configured)

Groq (language model, recognition) and Azure Speech (synthesis) under their own terms. Neither was ever called during development.

Google Gemini API (language model and voice of the voice service `api/`), under Google's own terms and free-tier limits; Anthropic API as an alternative model. **Neither was called during development**: the voice service was verified with a scripted model only.

## 6. Planned, not installed

HeadAudio (MIT); Avaturn (attribution, written notice before commercial use, contradictory terms); @sbaiahmed1/react-native-biometrics (MIT); cloudflared (Apache-2.0).

## 7. Evaluated and not used

InsightFace models (non-commercial research) · django-ledger (GPL-3.0) · non-commercial Tunisian speech and voice models · an unlicensed Tunisian Whisper model · Piper voices trained on non-commercial data (`en_US-hfc_female`) · the `ar_JO-kareem` voice (dataset licence page gone) · faster-whisper / CTranslate2 (refused by Windows application control on the development PC) · non-commercial sample avatars · the Rocketbox avatars shipped with the talking-avatar package (a generic character would replace the user's own) · MetaPerson · Gemini free tier.
