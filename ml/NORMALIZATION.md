# Normalisation des transcriptions — CreDo STT (`ml/NORMALIZATION.md`)

Ce document définit l'orthographe canonique unique utilisée pour préparer les transcriptions avant l'entraînement et l'évaluation de Whisper. Toutes les formes numériques et financières sont alignées sur [amounts.ts](file:///D:/credo-voice/api/src/domain/amounts.ts).

## 1. Règles générales
1. **Unicode & casse** : normalisation `NFKC`, suppression des caractères de contrôle, minuscules pour le texte latin/français/derja romanisé.
2. **Accents latins** : suppression des diacritiques français (`à -> a`, `é -> e`, etc.) pour la comparaison WER et le parseur (`strip()`), tout en conservant les chiffres arabizi (`3`, `7`, `9`) collés aux lettres (`3echrin`, `sab3a`, `tes3a`, `ab3ath`, `7el`).
3. **Arabe** :
   - Suppression des voyelles courtes (*tashkeel* : `U+064B..U+065F`, `U+0670`) et du *tatweel* (`U+0640`).
   - Normalisation des *alef* (`أ`, `إ`, `آ` → `ا`) et conversion des chiffres arabo-indiens (`٠-٩` → `0-9`).
4. **Ponctuation** : suppression de la ponctuation sauf `,` et `.` lorsqu'ils se trouvent entre deux chiffres (`12,500`, `1.5`). Espaces multiples réduits à un seul espace.

## 2. Orthographe canonique Derja romanisé (alignée sur `amounts.ts`)

| Valeur / Terme | Variantes rencontrées | Forme canonique retenue |
|---|---|---|
| 1 | `wahd`, `wahed`, `wa7ed` | `wahed` |
| 2 | `zouj`, `zouz` | `zouz` |
| 3 | `tleta`, `tlata`, `thlatha`, `tlet`, `thlet`, `tlat` | `thletha` |
| 4 | `arbaa`, `arba3a` | `arba3a` |
| 5 | `khamsa`, `5amsa` | `khamsa` |
| 6 | `sitta`, `setta` | `sitta` |
| 7 | `sabaa`, `sab3a` | `sab3a` |
| 8 | `tmanya`, `thmanya` | `thmanya` |
| 9 | `tis3a`, `tesaa`, `tes3a` | `tes3a` |
| 10 | `ashra`, `3achra`, `achra` | `achra` |
| 11–19 | `hdech`, `tnach`, `tlatach`, `khamestach`, ... | `hdhech`, `tnech`, `thlatach`, `arba3tach`, `khamstach`, `stach`, `sabatach`, `tmantach`, `tsa3tach` |
| 20, 30, 40, 50, 60, 70, 80, 90 | `achrin`, `tlatin`, `arbain`, `tmanin`, `tis3in` | `3echrin`, `thlathin`, `arba3in`, `khamsin`, `sittin`, `sab3in`, `thmanin`, `tes3in` |
| 100, 200, 1000 | `mia`, `miyya`, `mitin`, `elf`, `alef` | `miya`, `mitine`, `alf` |
| Conjonction | `wa`, `we` | `w` |
| Unités | `dinnar`, `millim`, `dt`, `tnd` | `dinar`, `millime` (`dt`/`tnd` conservés si prononcés) |
| Marques | `credo`, `steg`, `sonede` | `credo`, `steg`, `sonede` |

## 3. Règles en arabe (alignées sur P5 de `amounts.ts`)
- `واحد`, `زوز` / `اثنين`, `ثلاثة`, `أربعة`, `خمسة`, `ستة`, `سبعة`, `ثمانية`, `تسعة`, `عشرة`
- `عشرين`, `ثلاثين`, `أربعين`, `خمسين`, `ستين`, `سبعين`, `ثمانين`, `تسعين`
- `مية` / `مائة`, `ميتين` / `مائتين`, `ألف`, `دينار` / `دنانير`, `مليم` / `مليمات`
