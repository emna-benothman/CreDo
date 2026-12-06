# CreDo — Réponse point par point aux remarques du jury

Écrit pour : le jury et les membres de l'équipe qui présentent. Chaque point dit **ce qui est fait**, **où le voir** et **ce qui reste limité**. Rien ici n'a été testé sur un iPhone.

## 1. Objectif principal et solution

**Problème.** Un adolescent tunisien n'a pas de moyen simple de payer et d'apprendre à gérer l'argent, et ses parents n'ont pas de moyen sûr de le cadrer sans lui donner leur carte.

**Solution.** CreDo est un portefeuille familial (argent fictif) : le parent crée un compte, associe le téléphone de chaque enfant, fixe argent de poche et limites ; l'enfant paie par QR code chez le commerçant ; tout dépassement attend la validation du parent ; un avatar 3D parle à l'utilisateur (texte ou voix, en français, derja ou anglais) et ne fait que **proposer** : rien ne bouge sans confirmation signée.

## 2. Architecture (une phrase par bloc ; détail : `ARCHITECTURE.md`)

| Bloc | Rôle | Pourquoi ce choix |
|---|---|---|
| App Expo / React Native (TypeScript) | iPhone via Expo Go, sans Mac | Seule voie réaliste sans Mac ni licence |
| Django + PostgreSQL | Registre en partie double (millimes entiers), famille, règles, assistant, avatar, visage | Transactions et verrous de ligne : un solde ne peut pas être dépassé par deux requêtes simultanées |
| Service vocal Node (`api/`) | Voix → modèle de langage → outils → voix ; lit et **prépare** via Django, ne déplace jamais d'argent | Isolé : une panne de la voix ne touche pas le registre |
| Whisper (ONNX) + Piper | Reconnaissance et synthèse locales | Gratuit, hors ligne, aucune voix envoyée à un tiers ; CTranslate2 et llama.cpp sont refusés par Windows sur la machine de développement |
| YuNet, SFace, MediaPipe, MiniFAS | Détection, correspondance 1:1, repères du visage, anti-usurpation | Modèles préentraînés sous licence libre ; le serveur ne garde qu'une empreinte chiffrée |
| Three.js + TalkingHead | Avatar 3D, bouche pilotée par l'audio | Servi par notre propre serveur : le téléphone ne charge aucun code d'un CDN |

## 3. Valeur ajoutée

* **L'IA explique, le code calcule** : tout chiffre vient du registre, avec reçu ; le modèle ne fait aucune arithmétique et ne peut pas payer.
* **Cadre familial réel** : plafonds, catégories bloquées, validation parent signée, gel, argent de poche programmé.
* **Un QR code qui porte le prix et ne sert qu'une fois** (voir §9).
* **Protection du compte parent par le visage** (voir §4.3) et pas seulement par un mot de passe.
* **Derja et voix** : peu de produits financiers parlent la langue des utilisateurs.

## 4. Fiabilité et sécurité de la solution

### 4.1 Sécurité des paiements
Montants entiers en millimes ; écritures en partie double, somme nulle, vérifiée par `manage.py check_ledger` ; clé d'idempotence (un rejeu ne paie pas deux fois) ; verrous (`test_concurrency.py` : quatre paiements simultanés, un seul passe) ; chaque action sensible est **signée par la clé du téléphone** sur un contenu précis (changer un montant change la signature).

### 4.2 Protection des utilisateurs et des données
Mots de passe Argon2 ; jetons hachés, rotation et détection de rejeu ; blocage après échecs ; nouvel appareil mis en quarantaine, accepté seulement depuis un appareil de confiance ; alertes de sécurité ; consentements par finalité ; photos jamais enregistrées ; effacement à tout moment. Détail et limites assumées : `SECURITY_AND_PRIVACY.md`.

### 4.3 Si quelqu'un accède au compte du parent : reconnaissance faciale
Trois couches, toutes testées (`tests/test_face.py`, `tests/test_takeover.py`) :

1. **Mot de passe volé** : le voleur n'a pas l'appareil de confiance ; son téléphone est en quarantaine et ne voit rien.
2. **Téléphone déverrouillé ou code connu** : dès qu'un visage est enregistré, la protection « visage exigé » est **activée automatiquement** ; chaque action sensible (virement, paiement, validation, changement de règles, nouvel appareil…) demande en plus une vérification du visage du propriétaire, avec poses aléatoires (tourner la tête, sourire…) et anti-usurpation.
3. **Gros montants** : à partir de 200 DT, le visage est demandé **même si le propriétaire a désactivé l'exigence**.

Un visage refusé prévient le propriétaire (« Visage non reconnu », une alerte par tranche de 10 minutes). Désactiver la protection ou effacer l'empreinte exige le mot de passe.

**Limites dites tout haut** : une vidéo préparée ou un trucage peut tromper le modèle ; le seuil de correspondance n'est pas calibré sur des utilisateurs tunisiens ; la fonction est marquée « expérimentale » et ne déplace jamais d'argent seule.

### 4.4 L'ambiguïté « vérifier / enregistrer mon visage » (corrigée)
L'écran Face distinguait mal les deux boutons. Maintenant : un encart dit si le visage est **déjà enregistré** ; tant qu'il ne l'est pas, **un seul** bouton, « Enregistrer mon visage » (une fois, avec l'explication) ; ensuite **« Vérifier mon visage »** (avant une action sensible, valable 2 minutes) et, à part, « Réenregistrer ». Le même enchaînement est proposé juste après la création du compte si l'utilisateur a choisi la protection renforcée.

## 5. Fiabilité des données (IA)

| Question | Réponse |
|---|---|
| D'où viennent les chiffres de l'assistant ? | Du registre, par des outils soumis aux droits de l'utilisateur ; chaque réponse chiffrée cite ses opérations |
| Que fait l'IA de ce que dit l'utilisateur ? | Elle choisit un outil ; les montants parlés sont relus par du code (`assistant/amounts.py`) ; un montant dicté doit être **retapé** pour confirmer |
| Données conservées pour l'auto-apprentissage ? | Les retours (« Signaler ») sont conservés **avec consentement**, sans noms ni nombres, 90 jours. **Nouveau** : `manage.py export_learning_set` en tire un jeu **anonymisé** (sans utilisateur, date ni identifiant), uniquement pour les consentements actifs |
| L'IA apprend-elle toute seule ? | **Non, volontairement.** Une personne relit le jeu, corrige les étiquettes, l'ajoute aux cas de test ou aux règles ; un changement n'est livré que si `eval_assistant` ne régresse pas, **montants d'abord** (`improvement-loop.md`). Un modèle qui apprendrait seul sur de l'argent serait un risque, pas une valeur |
| Pourquoi cette pile ? | Whisper : meilleur modèle ouvert multilingue et une variante derja existe ; Piper : voix locale légère ; SFace/YuNet : modèles de l'OpenCV Zoo, petits et sous licence permissive ; règles déterministes en repli : l'app marche sans clé ni réseau |

Licences et exclusions : `THIRD_PARTY_NOTICES.md`.

## 6. Marge d'erreur de la voix

Mesures (jeux publics, **pas** des commandes CreDo ; `AI_AND_VOICE_RELIABILITY.md` §6) : erreur de mots français 11,8 % (9–15), anglais 7,2 % (5–10), arabe 23,2 %, derja 25,0 % (15–35) contre 56,8 % pour Whisper standard. Commandes parlées avec voix synthétiques : réussite 66 % au calme, 50 % avec bruit blanc. **Cela veut dire qu'on doit compter sur 1 mot sur 8 faux en français et 1 sur 4 en derja.** La conception en tient compte :

* le texte reconnu est **toujours affiché et corrigeable** avant envoi ;
* un enregistrement de mauvaise qualité (bandes `reject`/`review`) n'est jamais exécuté ;
* tout montant dicté est **retapé** par l'utilisateur, la signature de l'appareil reste obligatoire ;
* « oui » prononcé ne confirme rien ;
* le clavier reste disponible partout.

La marge n'est donc pas « la voix ne se trompe pas » mais « **une erreur de voix ne peut pas déplacer d'argent** ». Non mesuré : microphone d'iPhone, vrais locuteurs tunisiens disant des commandes, Gemini réel (seul un modèle scripté a été exécuté).

## 7. Prouver la fiabilité

| Preuve | Commande | Résultat |
|---|---|---|
| Tests du serveur (PostgreSQL réel, vrais modèles de visage) | `cd server && python -m pytest -q` | voir `IMPLEMENTATION_STATUS.md` §1 ; dernier passage le 7 décembre : **271 réussis, 0 échec** (127 s) |
| Cohérence du registre | `manage.py check_ledger` | 0 écart |
| Concurrence, rejeu, double dépense | `tests/test_concurrency.py`, `tests/test_qr.py` | un seul paiement passe |
| Prise de contrôle | `tests/test_takeover.py`, `tests/test_face.py`, `scripts/demo_takeover.py` | le voleur est arrêté à chaque étape |
| Compréhension de l'assistant | `manage.py eval_assistant --show-errors` | intervalles de Wilson à 95 % |
| Voix | `docs/AI_AND_VOICE_RELIABILITY.md` §6 | WER avec intervalles |
| Avatar | `scripts/e2e/stage_shots.mjs` (Edge sans écran, vérifié pour les 3 styles) | images `docs/screenshots/avatar_style_*.png` |
| Parcours navigateur | `scripts/e2e/README.md` | 16 parcours, sur le web, pas sur un iPhone |

## 8. Compte : questionnaire à choix multiples (nouveau)

Créer un compte est maintenant un **questionnaire moderne, une question par écran**, avec barre de progression, grandes cartes tactiles et récapitulatif : 1) le compte (prénom, identifiant, mot de passe, année de naissance) ; 2) objectifs (plusieurs choix) ; 3) qui utilise CreDo (enfants) ; 4) langue de l'assistant ; 5) gouvernorat ; 6) niveau de protection (standard / renforcée) ; 7) voix ou clavier ; 8) avatar (selfie ou à la main). Les réponses ne sont pas décoratives : langue et gouvernorat remplissent le profil ; « protection renforcée » enchaîne sur l'enregistrement du visage ; un foyer avec enfants propose d'ajouter un enfant ; l'étape profil est supprimée. Côté serveur : `accounts/questionnaire.py`, validé, modifiable ensuite par `PUT /me/questionnaire`.

## 9. QR code des commerçants : prix intégré, usage unique (corrigé)

* **Le prix n'est plus saisi par le client.** Le commerçant entre l'addition sur **sa caisse** (`/demo/till`, ou `POST /till/charges` avec la clé de la caisse) et obtient un code **pour ce prix**. Le client scanne : montant et commerçant sont affichés, non modifiables (le serveur refuse tout autre montant, la signature couvre le montant).
* **Ne sert qu'une fois.** Le premier à scanner **en devient propriétaire** : personne d'autre ne peut le scanner, et seul lui peut le payer (connaître l'identifiant ne suffit pas). Il a **3 minutes** après le scan ; ensuite le code est **mort pour toujours** (il ne ressuscite pas). Un code payé est consommé. Un code non scanné expire après 5 minutes.
* La caisse voit l'état en direct : en attente → scanné → payé / expiré.
* Même règle pour « Mon QR » (je reçois) : dès qu'il est scanné, un nouveau apparaît ; les demandes de paiement le sont déjà (24 h, un paiement).
* Le jeton du code est dérivé d'un secret du serveur ; on peut réafficher un code en attente sans le stocker.

**Limite** : en démonstration, la page de caisse affiche les clés des caisses (`DEMO_TILL=true`). Hors démonstration, la caisse s'authentifie avec sa clé (`X-Till-Key`) derrière sa propre connexion et on met `DEMO_TILL=false`.

## 10. Avatar (corrigé)

* **Plus de féminin par défaut.** Un nouveau compte ne reçoit aucun avatar : il **choisit** d'abord un style (Féminin, Masculin, Neutre, rien de présélectionné), puis la manière de créer son avatar.
* **Selfie → avatar prédéfini, modifiable.** Pour un adulte ayant consenti, une photo est lue sur le serveur : couleur de peau, des yeux, des cheveux (repères du visage et iris), choisies dans la palette de l'app, puis affichées dans l'éditeur où **tout est modifiable**. La photo n'est ni enregistrée ni renvoyée. Le style n'est **jamais deviné d'après le visage**. Les adolescents n'ont pas d'analyse de visage : ils composent leur avatar à la main.
* **Trois styles réels** sur un même modèle 3D : queue de cheval (Féminin), coupe courte nette (Masculin), coupe courte plus douce (Neutre). Les cheveux courts sont **générés à partir du crâne du modèle** (vérifié en images dans Edge sans écran). Une peau très claire est maintenant possible (teinte `s0`, qui éclaircit au lieu d'assombrir).

**Limites** : un seul modèle de corps (un corps masculin demande un export Blender/MPFB non disponible ici) ; la teinte de peau suit la lumière de la photo (lue sur deux photos publiques : yeux et cheveux bien lus, peau à vérifier) ; les lunettes ne sont **pas** détectées (un test de contours donnait le même score avec et sans lunettes) ; une écharpe ou un chapeau au-dessus du front est lu comme des cheveux ; la ligne des cheveux est en escalier.
