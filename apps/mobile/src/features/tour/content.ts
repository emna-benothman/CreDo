/**
 * Visite guidée « Découvrir CreDo » : TOUT le texte de la visite est ici, en français.
 * Seules les phrases d'exemple adressées à l'assistant ont aussi une version en derja tunisienne
 * (lettres latines), pour montrer que CreDo comprend les deux. Aucun autre écran n'est concerné.
 *
 * Fichier sans dépendance à React : il est vérifié par tests/tour.test.mjs.
 */

export type Role = "parent" | "teen";
export type Mode = "guided" | "jury";

/** Une tâche n'est jamais bloquante : « Suivant » reste toujours possible. */
export type Task =
  | { kind: "visit"; path: string; label: string; success: string }
  | { kind: "ask"; label: string; success: string }
  | { kind: "manual"; label: string; success: string };

export type Ask = { lang: "fr" | "derja"; text: string };

export type Step = {
  id: string;
  chapter: string;
  route: string;
  /** Absent : les deux profils voient l'étape. */
  roles?: Role[];
  title: string;
  body: string;
  tip?: string;
  task?: Task;
  asks?: Ask[];
};

export type Chapter = { id: string; title: string; description: string };

export type JuryStep = {
  id: string;
  route: string;
  title: string;
  /** Ce que la personne qui présente dit pendant cette étape. */
  say: string;
  seconds: number;
  /** Question envoyée automatiquement à l'assistant pendant cette étape. */
  ask?: Ask;
};

export const JURY_SECONDS = 180;

export const CHAPTERS: Chapter[] = [
  { id: "bienvenue", title: "Bienvenue", description: "Ce qu’est CreDo, en trente secondes." },
  { id: "portefeuille", title: "Votre portefeuille", description: "Votre solde et les gestes du quotidien." },
  { id: "paiement", title: "Payer par QR", description: "Payer chez un commerçant, sans argent réel." },
  { id: "famille", title: "La famille", description: "L’argent de poche, les limites et les validations." },
  { id: "assistant", title: "L’assistant CreDo", description: "Parlez ou écrivez, en français ou en derja." },
  { id: "outils", title: "Factures, épargne et analyses", description: "Garder la main sur son budget." },
  { id: "securite", title: "Sécurité et confidentialité", description: "Vos appareils, vos accords, votre avatar." },
];

export const FR_ASKS: Ask[] = [
  { lang: "fr", text: "Quel est mon solde ?" },
  { lang: "fr", text: "Combien j’ai dépensé ce mois ?" },
  { lang: "fr", text: "Quelles sont mes dernières opérations ?" },
];
export const DERJA_ASKS: Ask[] = [
  { lang: "derja", text: "Qaddech 3andi flous ?" },
  { lang: "derja", text: "Qaddech sraft hal chhar ?" },
  { lang: "derja", text: "Chnowa khallast ekher marra ?" },
];

export const STEPS: Step[] = [
  {
    id: "bienvenue", chapter: "bienvenue", route: "/home",
    title: "Bienvenue dans CreDo",
    body: "CreDo est un portefeuille pensé pour toute la famille : l’argent de poche des ados, les paiements par QR et un assistant qui vous répond à la voix, en français comme en derja.",
    tip: "Tout est fictif : aucune banque, aucun argent réel. Vous pouvez tout essayer sans risque.",
  },
  {
    id: "solde", chapter: "portefeuille", route: "/home",
    title: "Votre solde, en un coup d’œil",
    body: "Le solde s’affiche en haut de l’accueil, en dinars. En dessous, trois gestes suffisent pour la plupart des besoins : recharger (ou demander), envoyer et recevoir.",
    task: { kind: "manual", label: "Touchez l’œil à côté du solde pour le masquer, puis touchez-le de nouveau.", success: "Parfait : vous pouvez cacher votre solde quand quelqu’un regarde votre écran." },
  },
  {
    id: "envoyer", chapter: "portefeuille", route: "/home",
    title: "Envoyer de l’argent",
    body: "Choisissez un proche, saisissez un montant, puis confirmez. Chaque envoi passe par un écran de confirmation : rien ne part sans votre accord.",
    task: { kind: "visit", path: "/send", label: "Touchez « Envoyer » sur l’accueil pour voir l’écran d’envoi.", success: "Bien vu. Vous pouvez revenir à la visite avec « Suivant »." },
  },
  {
    id: "qr", chapter: "paiement", route: "/pay",
    title: "Payer avec un QR code",
    body: "Chez un commerçant, scannez son QR pour payer. Quand le commerçant affiche un QR avec le prix, il ne fonctionne qu’une seule fois : impossible de le réutiliser ou de payer deux fois.",
    tip: "Vous pouvez aussi créer votre propre QR avec « Demander » pour vous faire payer par un proche.",
    task: { kind: "manual", label: "Repérez le bouton « Scanner » et la zone « Demande de paiement ».", success: "C’est tout : un paiement par QR se fait en quelques secondes." },
  },
  {
    id: "famille-parent", chapter: "famille", route: "/family", roles: ["parent"],
    title: "Votre famille, sous contrôle",
    body: "Ajoutez un adolescent, envoyez-lui de l’argent de poche et fixez ses limites : montant par jour, par paiement, catégories bloquées. Vous pouvez aussi geler ses dépenses en un geste.",
    tip: "Quand l’ado dépasse sa limite, sa demande arrive chez vous : vous acceptez ou vous refusez.",
    task: { kind: "visit", path: "/add-child", label: "Touchez « Ajouter un adolescent » pour voir comment on crée son compte.", success: "Très bien : le compte de l’ado se crée avec un simple code d’appairage." },
  },
  {
    id: "famille-ado", chapter: "famille", route: "/family", roles: ["teen"],
    title: "Vos demandes à votre parent",
    body: "Quand vous avez besoin de plus que votre limite du jour, vous envoyez une demande à votre parent, avec la raison. Il répond depuis son téléphone et vous êtes prévenu tout de suite.",
    task: { kind: "visit", path: "/rules", label: "Ouvrez « Mes règles » depuis l’accueil pour voir vos limites.", success: "Bien joué : vous savez maintenant combien vous pouvez dépenser sans demander." },
  },
  {
    id: "assistant-fr", chapter: "assistant", route: "/assistant",
    title: "Demandez à CreDo, en français",
    body: "L’assistant comprend vos questions sur le solde, les dépenses, les factures et les envois. Il lit les chiffres dans votre compte : il n’invente jamais un montant.",
    tip: "À la voix, commencez toujours par « Credo », puis votre demande.",
    asks: FR_ASKS,
    task: { kind: "ask", label: "Touchez une question ci-dessous pour l’envoyer à CreDo.", success: "Question envoyée. Regardez la réponse de CreDo à l’écran." },
  },
  {
    id: "assistant-derja", chapter: "assistant", route: "/assistant",
    title: "Et en derja tunisienne",
    body: "CreDo comprend aussi la derja écrite en lettres latines et répond dans la langue de la maison. Essayez une phrase comme on la dit tous les jours.",
    tip: "Rien ne bouge sans votre confirmation : un envoi d’argent demande toujours un « Oui ».",
    asks: DERJA_ASKS,
    task: { kind: "ask", label: "Touchez une phrase en derja pour la poser à CreDo.", success: "Question envoyée. CreDo vous répond en derja." },
  },
  {
    id: "factures", chapter: "outils", route: "/home", roles: ["parent"],
    title: "Factures et recharges",
    body: "STEG, SONEDE, téléphone : retrouvez vos factures à venir, payez-les ou programmez un rappel. C’est une simulation : aucun fournisseur n’est contacté.",
    task: { kind: "visit", path: "/bills", label: "Touchez « Factures » pour voir les échéances.", success: "Bien vu : les factures en retard sont signalées pour ne rien oublier." },
  },
  {
    id: "epargne", chapter: "outils", route: "/savings",
    title: "Épargne et objectifs",
    body: "Fixez un objectif (un téléphone, un voyage), puis mettez de côté un peu chaque semaine. Le montant mis de côté reste visible et peut être repris à tout moment.",
  },
  {
    id: "analyses", chapter: "outils", route: "/insights",
    title: "Analyses de vos dépenses",
    body: "Revenus, dépenses, catégories et dépenses qui reviennent : CreDo vous montre où part l’argent et propose des conseils tirés de vos propres opérations.",
  },
  {
    id: "securite", chapter: "securite", route: "/security",
    title: "Votre sécurité, appareil par appareil",
    body: "Chaque téléphone est reconnu par une clé qui reste sur l’appareil. Vous voyez les appareils et les sessions ouvertes, et vous pouvez en fermer un à distance. Les codes de récupération vous protègent si vous perdez votre téléphone.",
    tip: "Pour les montants importants, CreDo demande aussi une vérification du visage, avec votre accord.",
  },
  {
    id: "consentements", chapter: "securite", route: "/consents",
    title: "Vos accords, vous décidez",
    body: "La caméra, la voix et l’analyse du visage ne servent qu’avec votre accord, retirable à tout moment. CreDo vous explique à quoi sert chaque donnée avant de la demander.",
  },
  {
    id: "avatar", chapter: "securite", route: "/avatar",
    title: "Votre avatar, votre assistant",
    body: "Votre avatar en 3D est le visage de l’assistant : vous choisissez son style, ses traits et sa voix. Il parle et réagit quand vous lui parlez.",
  },
];

/** Présentation devant le jury : neuf étapes, exactement 3 minutes. */
export const JURY_STEPS: JuryStep[] = [
  {
    id: "promesse", route: "/home", seconds: 20, title: "La promesse",
    say: "Les familles tunisiennes veulent apprendre à leurs ados à gérer l’argent, sans banque ni risque. CreDo est un portefeuille familial avec un assistant qui parle derja.",
  },
  {
    id: "portefeuille", route: "/home", seconds: 20, title: "Le portefeuille",
    say: "Voici l’accueil : solde, recharge, envoi, factures. Tout est simulé, un bandeau le rappelle sur chaque écran.",
  },
  {
    id: "qr", route: "/pay", seconds: 25, title: "Le paiement par QR",
    say: "Le commerçant affiche un QR avec le prix. Il ne marche qu’une fois : pas de double paiement possible. Chaque paiement demande une confirmation.",
  },
  {
    id: "famille", route: "/family", seconds: 25, title: "La famille",
    say: "Le parent fixe des limites à l’ado : par jour, par paiement, par catégorie. Au-delà, la demande arrive chez le parent, qui valide ou refuse.",
  },
  {
    id: "assistant-fr", route: "/assistant", seconds: 20, title: "L’assistant en français",
    say: "Je pose une question en français. Les montants viennent du compte, jamais de l’intelligence artificielle : elle explique, le code calcule.",
    ask: { lang: "fr", text: "Quel est mon solde ?" },
  },
  {
    id: "assistant-derja", route: "/assistant", seconds: 25, title: "L’assistant en derja",
    say: "Même question, en derja tunisienne. CreDo comprend et répond dans la langue de la maison, à l’écran et à la voix.",
    ask: { lang: "derja", text: "Qaddech sraft hal chhar ?" },
  },
  {
    id: "securite", route: "/security", seconds: 20, title: "La sécurité",
    say: "Chaque téléphone a sa clé, les sessions sont visibles et fermables, et les montants importants demandent une vérification du visage.",
  },
  {
    id: "avatar", route: "/avatar", seconds: 15, title: "L’avatar",
    say: "L’avatar en 3D est le visage de l’assistant. Il est personnalisable et réagit à la voix.",
  },
  {
    id: "conclusion", route: "/home", seconds: 10, title: "Conclusion",
    say: "CreDo : l’argent de la famille, clair et sous contrôle. Merci pour votre attention.",
  },
];

/** Tous les textes de l'interface de la visite. */
export const UI = {
  entry: "Découvrir CreDo",
  entrySubtitle: "Visite guidée de l’application, en quelques minutes.",
  screenTitle: "Découvrir CreDo",
  intro: "Choisissez comment vous voulez découvrir CreDo. Tout est fictif : vous ne risquez rien.",
  guidedTitle: "Visite guidée",
  guidedSubtitle: "Chapitre par chapitre, avec de petites tâches à essayer.",
  guidedStart: "Commencer la visite",
  guidedResume: "Reprendre la visite",
  guidedRestart: "Recommencer au début",
  juryTitle: "Présentation jury · 3 minutes",
  jurySubtitle: "Un parcours chronométré, en neuf étapes, avec le texte à dire.",
  juryStart: "Lancer la présentation",
  chaptersTitle: "Les chapitres",
  chapterDone: "Terminé",
  chapterTodo: "À découvrir",
  chapterCount: (n: number) => (n > 1 ? `${n} étapes` : "1 étape"),
  resumeAt: (step: number, total: number) => `Vous vous étiez arrêté à l’étape ${step} sur ${total}.`,
  progress: (step: number, total: number) => `Étape ${step} sur ${total}`,
  chapterLabel: (n: number, total: number) => `Chapitre ${n} sur ${total}`,
  next: "Suivant",
  previous: "Précédent",
  skipChapter: "Passer ce chapitre",
  skipChapterShort: "Passer",
  exit: "Quitter",
  finish: "Terminer",
  tryIt: "À vous de jouer",
  taskTitle: "À essayer",
  taskDone: "C’est fait",
  taskDoneBadge: "Tâche réussie",
  taskTodoBadge: "À essayer",
  taskManualButton: "J’ai essayé",
  hide: "Masquer",
  show: "Afficher la visite",
  minimize: "Réduire la visite",
  askTitle: "Questions à poser à CreDo",
  askFrench: "Français",
  askDerja: "Derja tunisienne",
  askHint: "Touchez une phrase : elle est envoyée à l’assistant.",
  askSent: "Question envoyée",
  tipTitle: "À savoir",
  // Confirmations
  exitTitle: "Quitter la visite ?",
  exitBody: "Votre progression est enregistrée. Vous pourrez reprendre depuis « Découvrir CreDo », dans l’accueil ou dans votre compte.",
  exitConfirm: "Oui, quitter",
  exitStay: "Continuer la visite",
  skipTitle: "Passer ce chapitre ?",
  skipBody: (chapter: string) => `Le chapitre « ${chapter} » sera marqué comme passé. Vous pourrez le revoir en recommençant la visite.`,
  skipConfirm: "Oui, passer",
  skipStay: "Rester ici",
  restartTitle: "Recommencer la visite ?",
  restartBody: "Votre progression actuelle sera effacée.",
  restartConfirm: "Oui, recommencer",
  restartCancel: "Annuler",
  // Erreurs
  errorTitle: "Cet écran n’a pas pu s’ouvrir",
  errorBody: "L’écran demandé n’est pas disponible pour le moment. Vous pouvez réessayer ou passer à l’étape suivante.",
  errorRetry: "Réessayer",
  askError: "La question n’a pas pu être envoyée. Vérifiez la connexion au serveur, puis réessayez.",
  // Succès
  stepSuccess: "Bravo !",
  // Mode jury
  juryLabel: "Présentation jury",
  juryRemaining: (clock: string) => `Temps restant : ${clock}`,
  juryStepOf: (step: number, total: number) => `Étape ${step} sur ${total}`,
  jurySay: "À dire",
  juryPause: "Pause",
  juryResume: "Reprendre",
  juryBackToStep: "Ouvrir les notes",
  juryAuto: "Les étapes s’enchaînent toutes seules.",
  // Récapitulatif
  recapTitle: "Visite terminée",
  recapJuryTitle: "Présentation terminée",
  recapIntro: "Voici ce que vous avez découvert de CreDo.",
  recapJuryIntro: "Merci ! Voici les points forts présentés.",
  recapTasks: (done: number, total: number) => (total === 0 ? "Aucune tâche à réussir." : `Tâches réussies : ${done} sur ${total}`),
  recapChaptersTitle: "Chapitres parcourus",
  recapPassed: "Passé",
  recapRestart: "Revoir la visite",
  recapClose: "Retour à l’accueil",
  recapStrengths: [
    "Un portefeuille familial pensé pour la Tunisie, sans argent réel.",
    "Des paiements par QR à usage unique, avec confirmation.",
    "Des limites et des validations pour protéger les adolescents.",
    "Un assistant qui comprend le français et la derja.",
    "Une sécurité par appareil et des accords que vous contrôlez.",
  ],
} as const;

/** Étapes visibles pour un profil. */
export const stepsFor = (role: Role): Step[] => STEPS.filter((s) => !s.roles || s.roles.includes(role));

/** Chapitres qui ont au moins une étape pour ce profil. */
export const chaptersFor = (role: Role): Chapter[] => {
  const used = new Set(stepsFor(role).map((s) => s.chapter));
  return CHAPTERS.filter((c) => used.has(c.id));
};

export const clock = (seconds: number): string => {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
