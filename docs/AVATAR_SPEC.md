# CreDo — Avatar specification

Owner: M5. The avatar is a core feature: it is how the user is represented and how the assistant speaks.

## 0. Stage 3 status

**Where §§1–6 below differ from this section, this section describes the code.**

| Item | State |
|---|---|
| Stage page | Self-hosted three 0.186.1, TalkingHead 1.8.2 and the viseme model of `@interviewflowai/talking-avatar` 0.3.0 |
| The assistant is the user's avatar | Same model and appearance on the assistant screen; a stored 192 px picture of it on the home header, assistant card, tab bar and family lists |
| Speech | The server's audio is **played by the stage** and the mouth is computed from that audio before playback; mouth driven from the audio clock |
| Without a server voice | Phone's system voice with word-timing animation, labelled approximate |
| States | listening (raised brows, attention), thinking (eyes up), speaking, neutral; blinking and idle motion from TalkingHead. Never « listening » while speaking |
| Interruption | « Silence », the microphone, a new message or leaving the screen stop sound and mouth |
| Phones | same character with 512 px textures (5.7 MB over the network instead of 7.7), 25 fps; voice set to play despite the silent switch where Safari allows it; tap to retry blocked sound; one reload after the system closes the view, then a message; paused when another tab is shown |
| Diagnostics | the page and the app report loading steps and failures to the server log |
| Reported 6 December | **the avatar did not work on a team iPhone**; cause not yet identified. It loads in Playwright's WebKit with audio stubbed (that build has none) |
| Customisation | unchanged from Stage 2: one female base, tints, glasses. No selfie creation, no hairstyles |
| Lists | pictures; initials only until the first picture is taken |

### 0.1 Lip sync accuracy

The model listens to audio and was **trained on English** speech (LibriTTS-R). Its authors report 82 % correct 10 ms frames and 99 % of p/b/m closures on held-out English speakers; **we did not reproduce the latter.** `manage.py eval_lipsync` checks the mouth against our synthesiser's own phoneme timings (8 sentences per language, synthetic speech):

| | French | English | Arabic | Derja text, Arabic voice |
|---|---|---|---|---|
| Lips close on p/b/m | 53 % (8/15) | 60 % (9/15) | 79 % (15/19) | 64 % (14/22) |
| Lip–teeth shape on f/v | 67 % | 75 % | 60 % (3/5) | 83 % (5/6) |
| Mouth opens on a-like vowels | 100 % | 100 % | 90 % | 94 % |
| Lips round on o/u | 70 % | 83 % | 70 % | 72 % |
| Mouth moving during speech | 99 % of frames | 99 % | 98 % | 95 % |

Silence stayed still where the audio had any. **In every language the mouth shapes are approximate**: the mouth clearly follows the voice, but about a third to a half of lip closures are missed. Sounds that English lacks (Arabic emphatics and pharyngeals) get the nearest English shape. Nobody has judged how natural it looks; do that on a phone.

In the browser checks the mouth moved during speech in French, English, Arabic and Derja, was at rest 0.9 s after the audio ended, and stopped within 0.5 s of « Silence ».

Not tried: `@pixiv/three-vrm` (VRM files; ours is a GLB), the talking-avatar package's own renderer and avatars (a generic character would replace the user's).

## 1. Experience

| Step | Screen | Behaviour |
|---|---|---|
| 1 | After sign-up (parent) or pairing (teen) | « Créez votre avatar ». Can be skipped; a default is used |
| 2 | Choose | **Personnaliser** (everyone) · **À partir d'un selfie** (adults, only if the provider is available) |
| 3a | Selfie | Consent screen → provider's page inside a WebView → export |
| 3b | Manual | Pick a base, then adjust |
| 4 | Adjust | Appearance controls with live 3D preview |
| 5 | « Écoutez-moi » | The avatar greets the user by name, with moving lips |
| 6 | Save | Stored in the profile |
| 7 | Everywhere | Same avatar in the assistant, home header and family list (still image in lists) |

**Honesty rule:** a manually built avatar is called « votre avatar », never « votre sosie » or "your 3D likeness". The word *selfie* appears only in a flow that actually used one.

## 2. Creation paths

### 2.1 Manual (P0)

Base: a character made with MPFB. The first candidate is TalkingHead's `mpfb.glb`, which its README places under CC0.

**Inspected on 5 December 2026:** glTF 2.0 from Blender; 52/52 ARKit blendshapes; 14/15 Oculus visemes (only the neutral `viseme_sil` is absent); 67 joints under `Armature`; 83,686 triangles; 36.8 MB, of which about 19 MB are seven PNG textures; meshes `base`, `female_casualsuit01`, `high-poly`, `mind_eyebrows_02`, `mind_eyelashes_02`, `ponytail01`, `teeth_base`, `tongue01`, each with its own material.

| Control | Method | Level | Caveat |
|---|---|---|---|
| Skin tone (6) | Tint or swap of the body texture | P0 | The base texture is light-skinned; multiplying darkens but can look flat. Better: export 3 skin textures from MPFB beforehand |
| Hair colour (6) | Tint hair and eyebrow materials | P0 | Light colours need a light base texture |
| Eye colour (5) | Swap iris texture | P0 | |
| Outfit colour (6) | Tint clothing material | P0 | |
| Glasses (3 + none) | Simple geometry made by us, attached to the head bone | P0 | |
| Voice (2 per language) | Setting | P0 | |
| Second base (male) | Extra MPFB export | **P0 if prepared before the hackathon**, else P1 | A single female base cannot represent everyone |
| Hairstyle (3 per base), headscarf | Extra meshes exported with the same rig | P1 | Needs Blender work; check each asset licence |
| Facial features (face width, jaw, nose, lips) | Extra shape keys exported from MPFB, driven by sliders | Later (P1 only if exported beforehand) | The inspected file has **no** such shapes |
| Accessories, more clothing | More meshes | Later | |

Preparation (before the clock, if rules allow): install Blender and MPFB; follow TalkingHead's [MPFB instructions](https://github.com/met4citizen/TalkingHead/blob/main/blender/MPFB/MPFB.md); export two bases; record the licence of **every** asset used (MPFB assets are CC0 or CC-BY; CC-BY needs attribution); compress with glTF-Transform (meshopt, WebP, 1024 px) to **≤ 8 MB** each. **The compression has not been run or measured.**

### 2.2 Selfie (P1, adults only) — Avaturn

| Point | Detail |
|---|---|
| Integration | Their web embed in a WebView, with a free subdomain from their developer portal (the shared demo subdomain is limited). GLB URL returned by the export event |
| Free tier | Embed and export described as free; REST API paid; PRO US$800/month |
| Morph targets | ARKit and visemes claimed on the home page only. **Verify on a real export** |
| Licence | Terms §4 permit commercial use after written notice, with attribution and link; §7 contradicts this; avatars remain Avaturn's property; storing copies on our server is not addressed. **Prototype use only; write to hello@avaturn.me before anything more** |
| Data | Selfie goes from the phone to Avaturn (Google Cloud, AWS); minimum age 13; CreDo restricts to 18+ |
| Status | Legal documents dated January 2023, footer 2025: confirm it works before relying on it |

Import pipeline: user finishes → app sends the export URL → server accepts only the provider's domains → downloads (≤ 15 MB) → parses the GLB: checks size, rig, ARKit and viseme names, no external references → stores privately with a random name → records provider and checks. If checks fail: « Cet avatar ne peut pas parler dans CreDo » and the manual path.

**Gate (before the hackathon):** one team member creates and exports an avatar, and `check_glb` reports rig + 52 ARKit + visemes. Otherwise the selfie option is removed from the build, not shown disabled.

MetaPerson was rejected (business accounts only, US$800/month, data may train vision algorithms); Ready Player Me is closed. See `TECHNICAL_RESEARCH.md` §8. **If no service is usable, CreDo offers manual customisation only and says so.**

## 3. Rendering

A single page, `/avatar/stage`, served by our backend with **pinned, self-hosted** three.js and TalkingHead 1.8.x (MIT), loaded in `react-native-webview`. No CDN.

```mermaid
flowchart LR
  A[React Native] -- postMessage JSON --> W[WebView stage]
  W -- events --> A
  W -- GET stage, GLB --> S[Django static and signed asset URLs]
  A -- speech request --> S2[voice service] --> Az[Azure TTS + visemes]
```

### 3.1 Bridge protocol (freeze at H2)

```jsonc
// app → stage
{"v":1,"type":"load","assetUrl":"…","appearance":{…},"view":"head"}
{"v":1,"type":"appearance","appearance":{…}}
{"v":1,"type":"speak","id":"m42","audio_b64":"…","visemes":["PP","aa"],"vtimes":[0,90],"vdurations":[90,120]}
{"v":1,"type":"stop"} {"v":1,"type":"pause"} {"v":1,"type":"resume"} {"v":1,"type":"snapshot"}
// stage → app
{"v":1,"type":"ready"} {"v":1,"type":"loaded","ms":3200}
{"v":1,"type":"speakStart","id":"m42"} {"v":1,"type":"speakEnd","id":"m42"}
{"v":1,"type":"snapshot","png_b64":"…"}
{"v":1,"type":"error","code":"webgl_unavailable｜load_failed｜context_lost｜audio_blocked"}
```

### 3.2 Appearance schema

```json
{"base":"mpfb_f1","skin":"s3","hair":"h_pony","hairColor":"c2","eyes":"e_brown",
 "outfit":"o1","outfitColor":"navy","glasses":null,"voice":{"fr-FR":"fr-FR-DeniseNeural","ar-TN":"ar-TN-ReemNeural"}}
```

Only listed identifiers are accepted; no free colours or URLs from the client.

### 3.3 Budget and robustness

| Item | Target (unmeasured) |
|---|---|
| Model file | ≤ 8 MB, textures ≤ 1024 px |
| First load on venue Wi-Fi | ≤ 8 s, cached afterwards |
| Frame rate | 30 fps (`modelFPS: 30`, pixel ratio 1) |
| WebGL views | **Exactly one**; lists use saved snapshots |
| Background or hidden | Rendering paused |
| `context_lost` or process termination | Reload once, then snapshot |
| Audio | `allowsInlineMediaPlayback`, no user-action requirement; unlock on first tap; check the silent switch and the speaker route after recording |

## 4. Speech and lip sync

| Level | Source | Used when |
|---|---|---|
| 1 | Azure viseme events → `speakAudio` with `visemes/vtimes/vdurations` (the library code consumes these) | Normal |
| 2 | HeadAudio, audio-driven (MIT; its model is trained on English) | Audio without visemes |
| 3 | `expo-speech` system voice, simple mouth loop | No Azure |

Facial life: blinking, idle motion and eye contact come from TalkingHead; one neutral mood and one happy mood. No emotional manipulation (no sad face when money is spent).

### 4.1 Azure viseme ID → Oculus viseme (proposed; tune by eye)

| Azure | Sounds | Oculus | Azure | Sounds | Oculus |
|---|---|---|---|---|---|
| 0 | silence | sil | 11 | aɪ | aa |
| 1 | æ ə ʌ | aa | 12 | h | kk |
| 2 | ɑ | aa | 13 | ɹ | RR |
| 3 | ɔ | O | 14 | l | nn |
| 4 | ɛ ʊ | E | 15 | s z | SS |
| 5 | ɝ | RR | 16 | ʃ tʃ dʒ ʒ | CH |
| 6 | j i ɪ | I | 17 | ð | TH |
| 7 | w u | U | 18 | f v | FF |
| 8 | o | O | 19 | d t n θ | DD |
| 9 | aʊ | aa | 20 | k g ŋ | kk |
| 10 | ɔɪ | O | 21 | p b m | PP |

Check the ID-to-sound list against Microsoft's viseme page when implementing. `sil` is the rest pose.

## 5. Storage, privacy, deletion

| Data | Where | Deletion |
|---|---|---|
| Appearance JSON | `avatar_profile` | With "delete avatar" or account |
| Built-in bases and parts | Server static files, public | — |
| Imported selfie avatar | Private server storage; signed URL valid 5 min; visible to the family only | File and row removed |
| Snapshot image | App cache and server (family only) | Same |
| Selfie photo | **Never received by CreDo** | Provider; show how |

Teens: manual only. An imported avatar is face-derived personal data: consent first, no reuse, no training, no identification. Details in `SECURITY_AND_PRIVACY.md` §5.

## 6. Device test checklist (nothing below has been run)

| # | Check on every team iPhone, and one Android if available | Pass |
|---|---|---|
| 1 | Stage loads in Expo Go over the tunnel | no crash |
| 2 | Load time and file size recorded | ≤ 8 s |
| 3 | 5 minutes idle and speaking | no crash or heavy heat |
| 4 | Speak, record, speak again | audible from the speaker |
| 5 | Silent switch on | behaviour known and handled |
| 6 | Background and return, ten times | recovers |
| 7 | French and Derja lip sync | judged acceptable by two people |
| 8 | Appearance change | under 1 s, no reload |
| 9 | Selfie export (if used) | passes `check_glb` |

If items 1–3 fail on the demo phone after two hours of work: ship pre-rendered still avatars with an animated sound indicator, keep the 3D creator only on the device where it works, and say so.
