# Inventaire des corpus audio d'arabe tunisien (B1)

Chaque source ci-dessous a été vérifiée directement sur sa page/API source le **2026-12-05** (Règle R4). Aucune donnée ni durée n'est inventée ; tout dataset sans licence claire ou restreint non-commercialement est écarté.

## Tableau comparatif

| Dataset & Source vérifiée | Taille / Durée | Domaine & Langue | Qualité des transcriptions | Licence exacte citée sur la source | Usage commercial permis | Décision pour CreDo |
|---|---|---|---|---|---|---|
| **TunSwitch** ([Zenodo 8370566](https://zenodo.org/records/8370566)) | ~14,27 h annotées (`TunSwitchCS` : 10h 00m 56s + 27m 17s ; `TunSwitchTO` : 3h 19m 06s + 28m 38s) + `weakly_labeled_tn.zip` | Derja tunisien seul (`TO`) et code-switching tunisien/français/anglais (`CS`) | Transcriptions SpeechBrain vérifiées ; `weakly_labeled` brut | **`cc-by-4.0`** (Zenodo API `metadata.license.id: cc-by-4.0`, `access_right: open`) | **Oui** (attribution requise) | **RETENU** (source principale externe pour pré-entraînement / complément + `weakly_labeled_tn` pour pseudo-étiquetage prudent) |
| **LinTO DataSet Audio for Arabic Tunisian** ([Hugging Face](https://huggingface.co/datasets/linagora/linto-dataset-audio-ar-tn)) | 92h 55m 48s train + 1h 29m 26s test (dont **81h 38m 09s** + **1h 20m 17s** étiquetées) | Podcasts, documentaires, histoires, shorts, YouTube, TunSwitch, MASC (derja + code-switching FR/EN) | Hétérogène selon sous-ensembles (certaines sources YouTube semi-automatiques/alignées ; `transcript` et `transcript_raw`) | **`cc-by-4.0`** (carte HF et section `## License`) | **Oui** (avec **réserve juridique** à valider par juriste sur les sous-ensembles issus de YouTube) | **RETENU SOUS RÉSERVE** (utiliser en priorité les sous-ensembles propres / CC-BY vérifiés comme TunSwitch, MASC, OneStory ; faire valider les extraits YouTube avant prod commerciale) |
| **Tunisian_MSA (SLR46)** ([OpenSLR 46](https://www.openslr.org/46/)) | **11,2 heures** (118 locuteurs près de Tunis, 2003) | Arabe standard moderne (MSA) lu/guidé avec accent tunisien (pas du derja pur) | Transcriptions propres pour apprentissage de la prononciation | **`Apache 2.0`** (page OpenSLR 46) | **Oui** | **COMPLÉMENT UNIQUEMENT** (utile pour l'acoustique tunisienne et les chiffres en MSA, insuffisant pour le derja/code-switching) |
| **Mozilla Common Voice — Arabic (`ar`)** ([Mozilla Data Collective](https://huggingface.co/datasets/mozilla-foundation/common_voice_17_0)) | ~158 h totales (`ar`, ~93 h validées sur v27 ; `aeb` n'a pas de corpus dédié séparé) | Parole lue en arabe général (majoritairement MSA ; accent tunisien minoritaire si filtré par métadonnées) | Validée par votes communautaires | **`CC0 1.0 Universal`** | **Oui** (domaine public) | **COMPLÉMENT FAIBLE** (non spécifique au derja tunisien ; utilisable uniquement si filtré sur locuteurs tunisiens) |
| **TuniSpeech-21h** ([Hugging Face](https://huggingface.co/datasets/TuniSpeech-AI/TuniSpeech-21h)) | **21h 06m 57s** (32 294 segments, 187 locuteurs, 16 kHz WAV) | Parole spontanée réseaux sociaux / TV (politique, culture, sport, vie courante) | Semi-automatique (Whisper/TurboScribe + correction manuelle « clean verbatim ») | **`cc-by-nc-sa-4.0`** (carte HF) | **Non** (clause **NC** = Non-Commercial) | **ÉCARTÉ** (interdit pour un produit commercial comme CreDo) |
| **TARIC / TARIC-SLU** ([GitHub elyadata/TARIC-SLU](https://github.com/elyadata/TARIC-SLU)) | Corpus dialogue ferroviaire tunisien (durée exacte non vérifiée sur source directe) | Dialogues transactionnels agent-client en tunisien | Annotations ASR + SLU | **Non vérifiée** (aucun fichier `LICENSE` dans le dépôt GitHub ; lien `demo-lia.univ-avignon.fr` en erreur SSL ; distribution académique LREC/ELRA) | **Non vérifié** | **ÉCARTÉ** (règle R4 : licence non vérifiable directement) |
| **Tunisian_dataset_STT-TTS15s_filtred_organiser_Mixed** ([Hugging Face](https://huggingface.co/datasets/Arbi-Houssem/Tunisian_dataset_STT-TTS15s_filtred_organiser_Mixed)) | 887 train + 222 validation (~156 Mo) | Audio tunisien segmenté <= 15 s | Phrases associées à `speaker_id` | **Absente / non spécifiée** (`cardData.license: None` sur la carte HF) | **Non vérifié** | **ÉCARTÉ** (règle R4 : licence absente) |
| Miroirs HF **tunis-ai/TunSwitch** et **MBZUAI/TunSwitch** | 5 082 train + 165 val (MBZUAI diacritisé) | Derja / code-switching | Transcriptions originales + diacritisées (MBZUAI) | **Absente sur les cartes HF** (`cardData.license: None`) | **Non vérifié sur ces miroirs** | **ÉCARTÉ en tant que miroir** (utiliser l'archive canonique **Zenodo 8370566** en `cc-by-4.0`) |

## Pourquoi la collecte propre (B2) reste indispensable
Aucun corpus public vérifié ne couvre le **vocabulaire financier tunisien** (« millimes », « dinars », « khamsin », « mitine », « tlet miya w khamsin », « STEG », « SONEDE », « ab3ath », « 3ayyet », noms tunisiens, hésitations/auto-corrections sur les montants). Les corpus généraux (`TunSwitch`, `LinTO`) servent au **socle acoustique derja/français**, tandis que la collecte B2 fournit les données cibles du domaine wallet (et constitue le seul jeu de test représentatif).

> **Note environnement** : Aucun corpus n'a été téléchargé dans cet environnement car aucun entraînement n'est lancé ici (Règle R5 : pas d'entraînement sans >= 10 h collectées/autorisées et GPU >= 24 Go).

## Import TunSwitch dans le pipeline (`ml/import_tunswitch.py`)
1. Télécharger depuis la page officielle https://zenodo.org/records/8370566 : `TunSwitchCS.zip` (1,6 Go), `TunSwitchTO.zip` (92 Mo),
   `test_wavs.zip` (284 Mo). `weakly_labeled_tn.zip` (16 Go) est exclu ici : il relève du pseudo-étiquetage (`augment.py`).
2. `python ml/import_tunswitch.py --zips-dir ml/data/downloads/tunswitch --out-dir ml/data/external/tunswitch`
   - vérifie les MD5 publiés par Zenodo, extrait en sécurité (WAV/CSV seulement), applique les contrôles audio de `prepare_data.py` ;
   - **train officiel** → `manifest_train.csv` en `source="external"` : toujours en entraînement, jamais dans la validation ou le test CreDo ;
   - **dev/test officiels** → `benchmark_dev.jsonl` / `benchmark_test.jsonl` : évaluation externe uniquement (jamais entraîné) ;
   - écrit `import_report.json` (heures, rejets par motif, conversions par type) et `ATTRIBUTION.md` (obligation CC-BY) ;
   - retire du train toute phrase identique à une phrase du dev/test officiel.
   - **Formats réels de l'archive** : les `.wav` de `TunSwitchTO` sont en fait du **WebM/Opus**. `TunSwitchCS` mélange
     PCM16 16 kHz, float32 16 kHz et PCM16 stéréo 44,1 kHz. `test_wavs` contient aussi du 48 kHz.
     Tout est ramené en **PCM16 mono 16 kHz** dans `converted/` :
     - le flottant 16 kHz est converti en stdlib ;
     - le reste passe par **PyAV** (FFmpeg embarqué, `pip install av numpy`).
     Sans PyAV, ces fichiers sont rejetés et comptés, jamais convertis en silence.
   - Les durées de la colonne `duration` de `TunSwitchTO` sont parfois fausses (≈ 1 s pour des clips de 3 à 6 s, en-têtes
     WebM) : seule la durée décodée fait foi.
   - Résultat de l'import du 2026-12-05 : train 7 327 clips / **10,87 h** ; dev 229 / 0,34 h ; test 599 / 0,78 h.
     Recouvrement test↔train : 0 audio, 0 texte. Rejets : 109 fichiers introuvables ou ambigus, 9 hors durée, 5 silencieux.
3. Combiner avec la collecte CreDo : `python ml/prepare_data.py --manifest <collecte.csv> ml/data/external/tunswitch/manifest_train.csv --out-dir ml/data/prepared`
4. Le seuil R5 (≥ 10 h) compte la parole humaine réelle **autorisée** : `real` (collecte CreDo) et `external` (corpus sous licence vérifiée).
   Les données `synthetic`, `pseudo` et `augmented` ne comptent jamais.
