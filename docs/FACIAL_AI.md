# CreDo — Facial AI foundation

Stage 2, 5 December 2026. **Experimental prototype.** Decision change: Stage 1 excluded our own face recognition; the team now wants its own face analysis instead of relying on Apple's Face ID. Nothing is trained; pretrained models only.

## 1. What it is, and is not

| It is | It is not |
|---|---|
| 1:1 verification of a signed-in **adult** against their own enrolled template | Identification of a person among others |
| An extra condition a parent may switch on for sensitive actions, **in addition to** the device signature | An authorisation by itself: it never moves money |
| A basic active liveness check plus a small anti-spoofing model | Protection against a prepared video, a deepfake or software feeding images to the API |
| Facial movement (blendshapes) to animate the avatar | Emotion recognition; no emotion is inferred or used anywhere |

**A passed check does not prove identity.**

## 2. Why it runs on the server

Native on-device libraries (VisionCamera with ML Kit, ONNX Runtime for React Native, MediaPipe native) need our own iOS build, which needs a Mac or a paid Apple membership, or the untested sideload route. `expo-camera` works in Expo Go, so the phone takes still photos and the backend analyses them. Recognition therefore never happens "on the frontend": the server holds the template and makes the decision.

Cost of this choice: photos cross the network (use HTTPS beyond a trusted Wi-Fi), there is no real-time tracking, and the server cannot prove a photo came from a camera.

## 3. Models

| Role | Model | Licence | Notes |
|---|---|---|---|
| Face detection | [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) 2023mar, 232 KB | MIT (read in the model folder) | WIDER Face AP 0.83 / 0.82 / 0.71 (publisher) |
| 1:1 embedding | [SFace](https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface) 2021dec, 38.7 MB | Apache-2.0 (model folder) | LFW accuracy 0.994 (publisher). LFW says little about our users. Training-data terms not reviewed |
| Landmarks, blendshapes, head pose | [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker), 3.8 MB; package 1.3.0 | Apache-2.0 (as stated on the [model card mirror](https://huggingface.co/litert-community/MediaPipe-FaceLandmarker)) | Its model card puts **identity recognition and surveillance out of scope**: we use it only for pose and movement |
| Anti-spoofing | [facenox/face-antispoof-onnx](https://github.com/facenox/face-antispoof-onnx), MiniFAS 128 px, 626 KB | Apache-2.0 repository | Publisher: 98.2 % on CelebA-Spoof. **That dataset is for research**; whether the weights may be used commercially is unresolved. Prototype only |
| **Rejected** | InsightFace model packs | Code MIT, but the project states its **models are for non-commercial research only** | |
| Not used | DeepFace (MIT wrapper over models with their own terms; includes emotion and attribute models we do not want) | | |

Files are downloaded by `manage.py fetch_face_models`, pinned to a commit or version and verified by SHA-256.

## 4. Protocol

```mermaid
sequenceDiagram
  participant A as App (adult, trusted device)
  participant S as Server
  A->>S: consent face_processing
  A->>S: POST /face/sessions {enroll or verify}
  S-->>A: 4 steps: front, 2 random poses, front (120 s)
  loop each step
    A->>S: one photo
    S->>S: one face? size, light, pose, same person, not a repeat
    S-->>A: passed, or what to correct
  end
  A->>S: complete
  S->>S: anti-spoof on front photos, then store or compare template
  S-->>A: passed or not (reason kept vague)
```

| Rule | Value |
|---|---|
| Random poses | 2 of: turn left, turn right, smile, open mouth, close eyes |
| Match threshold | cosine ≥ 0.363 (OpenCV's recommendation, **not calibrated**) |
| Same face within a sequence | cosine ≥ 0.30 |
| Anti-spoof | mean "real − fake" score of front photos ≥ `FACE_SPOOF_MIN_MARGIN` (0) |
| Attempts | 12 photos per session; 20 sessions or 6 failed verifications per hour |
| A passed verification counts for | 120 s, on that session only |

## 5. Protection of the data

- Explicit, versioned consent before any face photo; adults only, enforced by the server.
- Photos are processed in memory and **never written to disk or database**.
- The template (128 numbers) is encrypted with a key from `server/.env`. Working vectors are erased when a session ends.
- "Delete my face data" or withdrawing consent removes template, sessions and results. If the face requirement is on, removal asks for the password, so an unlocked phone alone cannot silently remove the protection.
- Audit entries record that a check happened, never images, templates or scores.
- Teenagers: no face enrolment, verification or expression analysis.

Encryption protects a copied database only if the key is not copied with it; on one demo laptop both are on the same disk.

## 6. What was measured (one computer, a handful of images — not an evaluation)

| Check | Result |
|---|---|
| Same sample photo, rotated 6° and resized | similarity 0.97 |
| Same sample photo mirrored | 0.96 |
| Two different sample photos | 0.07 |
| Sample photo against a render of our avatar | 0.08 |
| Head turned to the subject's own left / right (avatar renders) | yaw +15° / −36° |
| All four poses of a real HTTP session with avatar renders | accepted by the real models |
| Completing that session | **refused**: anti-spoof scored the two front renders −1.07 and −0.21 |
| Anti-spoof on other avatar renders | +2.9 to +8.2, **accepted as real** |
| Anti-spoof on two ordinary sample photos | +11.1 and +8.1 |
| Time per photo after loading (laptop CPU) | about 55–110 ms; first call about 9 s |

**Conclusion: the anti-spoofing model cannot be relied on against rendered faces.** No printed photo, screen replay or video attack was tried. No real person has completed enrolment through the app. No accuracy, false-accept or false-reject rate is known.

## 7. To do on real iPhones

| # | Test |
|---|---|
| 1 | Enrol and verify, five times, in good and poor light |
| 2 | Does "turn left" accept turning left? (front camera mirroring) Set `FACE_YAW_LEFT_SIGN` if not |
| 3 | A different consenting adult tries to verify; record how often it passes |
| 4 | Printed photo, photo on another screen, video of the owner: record what passes |
| 5 | Record similarity and spoof scores to calibrate both thresholds |
| 6 | Upload time on the venue network |

Report counts, not impressions. Recordings only with written consent, never in Git.

## 8. Fallbacks

| If | Then |
|---|---|
| Verification is unreliable | Leave the requirement off; device signature and passcode remain |
| The camera or models fail | The app works fully without face features; turning the requirement off needs password and device signature, not the face |
| A legal reviewer objects | Disable the `face` app; nothing else depends on it |

## 9. Avatar link

Done: `POST /face/expression` returns 52 blendshapes of one photo, applied to the avatar for four seconds (« Imiter »). Later: continuous tracking in the avatar WebView with MediaPipe's browser package (`getUserMedia` in a WebView inside Expo Go is **untested**), which would keep video on the phone. Such client-side results must never be used for authorisation.

## 10. Legal

Face templates are sensitive personal data. See `SECURITY_AND_PRIVACY.md` §6. For the hackathon: team members only, written consent, delete afterwards. A real launch needs legal advice, authority formalities and an independent security evaluation.
