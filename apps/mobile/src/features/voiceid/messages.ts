/** What the app says when the voice service refuses a recording. The codes come from api/src/voice/speaker.ts. */
type Lang = "fr" | "aeb" | "en";

export const DIFFERENT_VOICE: Record<"fr" | "en", string> = {
  fr: "Voix différente détectée. Cet assistant est configuré uniquement pour votre voix.",
  en: "Different voice detected. This assistant is configured for your voice only.",
};

const TEXT: Record<string, Record<"fr" | "en", string>> = {
  voice_mismatch: DIFFERENT_VOICE,
  voice_uncertain: {
    fr: "Je n’ai pas pu confirmer que c’est bien votre voix. Rapprochez-vous du micro, dans un endroit calme, et réessayez.",
    en: "I could not confirm that this is your voice. Move closer to the microphone, somewhere quiet, and try again.",
  },
  voice_enrollment_required: {
    fr: "Enregistrez d’abord votre voix : l’assistant ne répond qu’à la voix de son propriétaire.",
    en: "Enrol your voice first: the assistant only answers its owner’s voice.",
  },
  voice_poor_audio: {
    fr: "Enregistrement trop court, trop faible ou trop bruyant. Parlez un peu plus longtemps, près du micro.",
    en: "The recording was too short, too quiet or too noisy. Speak a little longer, close to the microphone.",
  },
  voice_replay: {
    fr: "Cet enregistrement a déjà été reçu. Parlez à nouveau.",
    en: "This recording was already received. Please speak again.",
  },
  voice_locked: {
    fr: "Trop de voix refusées à la suite : la voix est en pause quelques minutes. Vous pouvez écrire votre demande.",
    en: "Too many refused voices in a row: voice is paused for a few minutes. You can type your request.",
  },
  voice_unavailable: {
    fr: "La vérification de la voix ne répond pas : rien n’a été fait. Réessayez, ou écrivez votre demande.",
    en: "Voice verification is not responding: nothing was done. Try again, or type your request.",
  },
};

export const isVoiceError = (code: string) => code in TEXT;
export const voiceErrorText = (code: string, language: Lang | undefined) => TEXT[code]?.[language === "en" ? "en" : "fr"];
