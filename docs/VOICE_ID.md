# Voice identity: the assistant answers its owner's voice

Speech recognition decides **what** was said. It proves nothing about **who** said it. CreDo therefore checks the speaker with a separate model, **before** anything is understood.

## What it does

1. **Sign-up** (and Mon compte → Ma voix): the user agrees, then reads 4 sentences shown on screen. Each recording goes once to the backend (`POST /api/v1/voice/id/enrollments/<id>/samples`), which decodes it in memory, checks its quality, and computes a 256-number speaker embedding. After the 4th sentence the embeddings are compared with each other (two people taking turns are refused) and averaged into **one encrypted profile**. Recordings are never stored.
2. **Every spoken request** reaches the voice service (`api/`) as an `audio_file` or a PCM stream. Before the recording is sent to any speech recogniser (Gemini, Whisper) or to the language model, the service asks the backend (`/internal/voice/id/verify`, shared secret) whether it sounds like the owner of **that connection's** account.
3. Only the answer `match` lets the request continue. Different voice, doubt, no enrolled profile, unusable audio, a replayed upload, a pause after too many refusals, an unreachable or misbehaving backend, an unreadable answer, a timeout: all stop the request. The app shows « Voix différente détectée. Cet assistant est configuré uniquement pour votre voix. » (English: « Different voice detected. This assistant is configured for your voice only. »).
4. A refused recording produces no transcript, no model call, no spoken answer, no prepared action. Payments keep their own rules: the proposal, the retyped amount and the device signature.

The rule is enforced in the backend and in the voice service, not in the app: a client that skips the app and talks to the WebSocket hits the same gate.

## Technology

- **Model**: WeSpeaker ResNet34 (VoxCeleb), ONNX, 27 MB, run by the ONNX Runtime already used for speech recognition, in a worker process of its own (`server/voice/worker.py`, `server/voiceid/embedding.py`). Download: `py -3.12 scripts/fetch_models.py speaker` (setup does it). Nothing is trained here.
- **Features**: 80-band Kaldi log-mel filter bank computed in NumPy (no new dependency).
- **Score**: cosine similarity with the enrolled profile. Default threshold **0.55** (`VOICEID_THRESHOLD`), plus a "try again" band 0.08 below it. On 10 real LibriSpeech speakers (`scripts/e2e/voiceid_calibrate.py`): same speaker 0.66 and up (mean 0.89), different speakers 0.40 at most. That is a clean, studio-like corpus: **phone microphones, noise and short commands lower genuine scores, and the threshold has not been calibrated on real CreDo users.**
- **Storage**: `voiceid_voiceprofile.ciphertext`, a Fernet token of the 256 numbers sealed with the account id (a profile copied to another account does not open). Key: `VOICEID_KEY`, or derived from `FACE_TEMPLATE_KEY` when absent. No API ever returns a profile or an audio file.
- **Consent**: `speaker_profile`. Withdrawing it erases the profile.

## Safeguards

| Risk | What is done |
|---|---|
| One account using another's voice | The account comes from the connection's token; the profile is looked up by that account only; the sealed profile carries its owner's id |
| Missing profile treated as "ok" | `no_profile` is a refusal; the app sends the user to enrolment |
| Verification down | Every error, timeout or malformed answer is a refusal (`voice_unavailable`) |
| Replay of an upload | SHA-256 of each recording kept 24 h per account; the same bytes twice are refused |
| Guessing | After 8 refused checks in 10 minutes the voice pauses for 10 minutes |
| Bad audio | Silence, under 1 s of speech, too quiet, clipped, too noisy, unreadable, over 30 s: refused, the user may repeat |
| Live transcription | Disabled while verification is on: it would send unverified audio to an external service |
| Replacing or erasing the voice | Needs the account password (a teenager's PIN) as well as an open session |
| Logs | Outcome and score only. No audio, no embedding |

## What it cannot do

**There is no liveness detection.** The model compares timbre; it does not know whether it hears a person or a loudspeaker. A recording of the owner played near the microphone, or a good voice clone, can score high enough. A replayed *upload* is caught; a replayed *sound* is not. Voice is one signal. It is not Face ID, it does not replace the PIN, the device signature or the confirmation of every payment, and nothing here should be described as unspoofable.

Also: a typed message is not voice and is not checked by this gate (the account is already signed in, and payments still need the app's confirmation). A user who chose "text only" at sign-up is not asked to enrol until they press the microphone. Teenagers can enrol too.

## Settings

`VOICEID_THRESHOLD`, `VOICEID_UNCERTAIN_MARGIN`, `VOICEID_ENROLL_CONSISTENCY`, `VOICEID_MAX_FAILURES`, `VOICEID_LOCK_MINUTES`, `VOICEID_KEY`, `VOICEID_MODEL` in `server/.env`. In `api/.env`, `SPEAKER_CHECK=off` exists only for the standalone demo without accounts and is refused with a backend or in production.

## Tests

`server/tests/test_voiceid.py` (real model, real recordings: `py -3.12 scripts/e2e/fetch_voice_corpus.py server/tests/_assets/voices`), `api/test/speaker.test.ts`, and the live check `scripts/e2e/voiceid_check.mts` (real backend and database, real voice-service code, counting stand-ins for the recogniser and the language model).
