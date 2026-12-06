import type { IconName } from "@/ui/Icon";

/**
 * What the sign-up asks. The server owns the allowed answers (server/accounts/questionnaire.py, also served at
 * GET /reference); the wording is here so that it can be French first. Every answer says what it changes.
 */
export type Option = { value: string; label: string; detail?: string; icon?: IconName };

export type Question =
  | { id: "goals"; kind: "multi"; title: string; help: string; options: Option[] }
  | { id: "household" | "language" | "protection" | "assistant" | "avatar"; kind: "single"; title: string; help: string; options: Option[] }
  | { id: "region"; kind: "region"; title: string; help: string };

export const QUESTIONS: Question[] = [
  {
    id: "goals", kind: "multi", title: "Qu’est-ce que vous voulez faire avec CreDo ?",
    help: "Choisissez tout ce qui vous parle. Cela décide de ce que l’écran d’accueil met en avant.",
    options: [
      { value: "pocket_money", label: "Gérer l’argent de poche", detail: "Versements, limites, validations", icon: "users" },
      { value: "pay_shops", label: "Payer chez les commerçants", detail: "Un QR code, le prix est déjà dedans", icon: "qr" },
      { value: "send_family", label: "Envoyer à ma famille", detail: "Transferts entre proches", icon: "send" },
      { value: "budget", label: "Suivre mon budget et épargner", detail: "Catégories, objectifs", icon: "wallet" },
      { value: "bills", label: "Payer mes factures", detail: "Eau, électricité, recharges", icon: "bolt" },
    ],
  },
  {
    id: "household", kind: "single", title: "Qui utilisera CreDo avec vous ?",
    help: "Les enfants ont leur propre téléphone, associé au vôtre. Vous pourrez en ajouter à tout moment.",
    options: [
      { value: "alone", label: "Moi seul(e)", icon: "user" },
      { value: "one_child", label: "Moi et un enfant", icon: "users" },
      { value: "two_children", label: "Moi et deux enfants", icon: "users" },
      { value: "three_plus", label: "Moi et trois enfants ou plus", icon: "users" },
    ],
  },
  {
    id: "language", kind: "single", title: "Dans quelle langue voulez-vous parler à l’assistant ?",
    help: "Les écrans sont en français. L’assistant comprend aussi le derja et l’anglais.",
    options: [
      { value: "fr", label: "Français" },
      { value: "aeb", label: "Derja", detail: "Bêta : l’écrit est plus fiable que l’oral" },
      { value: "en", label: "English" },
    ],
  },
  { id: "region", kind: "region", title: "Dans quel gouvernorat habitez-vous ?", help: "Pour adapter les exemples. Rien n’est partagé." },
  {
    id: "protection", kind: "single", title: "Quel niveau de protection voulez-vous ?",
    help: "Dans les deux cas, chaque action sensible est signée par votre téléphone.",
    options: [
      { value: "strong", label: "Renforcée (recommandée)", detail: "En plus, votre visage est vérifié avant les actions sensibles : un voleur qui connaît votre mot de passe ou déverrouille votre téléphone est arrêté", icon: "shield" },
      { value: "standard", label: "Standard", detail: "Signature du téléphone et code de verrouillage", icon: "phone" },
    ],
  },
  {
    id: "assistant", kind: "single", title: "Comment voulez-vous utiliser l’assistant ?",
    help: "Vous pourrez toujours changer d’avis : le texte marche partout.",
    options: [
      { value: "both", label: "À la voix et au clavier", icon: "mic" },
      { value: "voice", label: "Surtout à la voix", icon: "mic" },
      { value: "text", label: "Surtout au clavier", icon: "doc" },
    ],
  },
  {
    id: "avatar", kind: "single", title: "Comment voulez-vous créer votre avatar ?",
    help: "L’avatar vous représente dans CreDo : il ne prouve jamais votre identité.",
    options: [
      { value: "selfie", label: "À partir d’un selfie", detail: "Couleur de peau, des yeux et des cheveux proposées ; vous modifiez tout. La photo n’est pas gardée", icon: "face" },
      { value: "manual", label: "Je le compose moi-même", detail: "Aucune photo", icon: "gear" },
    ],
  },
];

export type Answers = Partial<{
  goals: string[]; household: string; language: string; region: string; protection: string; assistant: string; avatar: string;
}>;

export const complete = (answers: Answers) =>
  QUESTIONS.every((q) => (q.id === "goals" ? (answers.goals?.length ?? 0) > 0 : !!answers[q.id]));
