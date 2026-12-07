/**
 * Qui parle ? La reconnaissance vocale (Whisper, Gemini) dit CE QUI a été dit ; elle ne prouve pas QUI l'a dit.
 *
 * Avant que le moindre octet d'un enregistrement n'atteigne un service de transcription ou le modèle de
 * langage, il passe par `SpeakerGate.verify` : le backend (qui seul détient l'empreinte vocale chiffrée du
 * compte) compare la voix à celle de l'utilisateur authentifié sur CETTE connexion. Seule la réponse
 * « match » laisse passer. Tout le reste (autre voix, doute, pas d'empreinte, audio inutilisable, rejeu,
 * service en panne, réponse illisible, délai dépassé) arrête la requête : ce portail échoue toujours fermé.
 *
 * Limite assumée : un modèle de voix n'a pas de détection de vivacité. Un enregistrement de l'utilisateur
 * rejoué devant le micro, ou un bon clone vocal, peut passer. Les paiements gardent leur confirmation,
 * leur montant retapé et la signature de l'appareil.
 */

export type RefusedReason =
  | "mismatch"      // une autre voix
  | "uncertain"     // trop proche du seuil : on refuse et on demande de réessayer
  | "no_profile"    // le compte n'a pas encore enregistré sa voix
  | "poor_audio"    // trop court, trop bas, trop bruyant, illisible
  | "replay"        // exactement le même envoi déjà reçu
  | "locked"        // trop de refus récents : pause
  | "unavailable";  // le service de vérification ne répond pas, ou répond n'importe quoi

export type SpeakerVerdict =
  | { ok: true; score: number }
  | { ok: false; reason: RefusedReason; detail?: string; retryAfterSeconds?: number };

export interface Recording { data: Buffer; mime: string }

export interface SpeakerGate {
  /** `userId` vient de l'authentification de la connexion, jamais d'un message du client. */
  verify(userId: string, audio: Recording): Promise<SpeakerVerdict>;
}

const REFUSALS: ReadonlySet<string> = new Set(["mismatch", "uncertain", "no_profile", "poor_audio", "replay", "locked"]);

export class DjangoSpeakerGate implements SpeakerGate {
  constructor(private baseUrl: string, private secret: string, private fetchImpl: typeof fetch = fetch, private timeoutMs = 30_000) {
    if (secret.length < 32) throw new Error("VOICE_SERVICE_SECRET : 32 caractères minimum");
  }

  async verify(userId: string, audio: Recording): Promise<SpeakerVerdict> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (typeof userId !== "string" || userId.length === 0 || audio.data.length === 0)
        return { ok: false, reason: "poor_audio" };
      // Délai garanti même si `fetch` ne réagit pas à l'annulation : un backend muet est un refus, jamais une attente infinie.
      const expired = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), this.timeoutMs); });
      const res = await Promise.race([expired, this.fetchImpl(`${this.baseUrl.replace(/\/$/, "")}/api/v1/internal/voice/id/verify`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-voice-secret": this.secret },
        body: JSON.stringify({ user_id: userId, audio: audio.data.toString("base64") }),
        signal: AbortSignal.timeout(this.timeoutMs),
      })]);
      if (!res.ok) return { ok: false, reason: "unavailable", detail: `HTTP ${res.status}` };
      const j: any = await Promise.race([expired, res.json()]);
      // Une seule forme de réponse laisse passer, et elle doit être cohérente avec elle-même.
      if (j && j.decision === "match" && j.match === true && typeof j.score === "number" && Number.isFinite(j.score))
        return { ok: true, score: j.score };
      if (j && typeof j.decision === "string" && REFUSALS.has(j.decision))
        return { ok: false, reason: j.decision as RefusedReason,
          ...(typeof j.reason === "string" ? { detail: j.reason } : {}),
          ...(typeof j.retry_after_seconds === "number" ? { retryAfterSeconds: j.retry_after_seconds } : {}) };
      return { ok: false, reason: "unavailable", detail: "unexpected answer" };
    } catch (e) {
      return { ok: false, reason: "unavailable", detail: (e as Error)?.name ?? "error" };
    } finally { clearTimeout(timer); }
  }
}

/** Sans backend, personne n'a d'empreinte vocale : tout enregistrement est refusé, sauf si l'opérateur a coupé
 *  la vérification en connaissance de cause (SPEAKER_CHECK=off, démo autonome seulement : voir index.ts). */
export class NoSpeakerService implements SpeakerGate {
  async verify(): Promise<SpeakerVerdict> { return { ok: false, reason: "unavailable", detail: "no backend" }; }
}

/** Code d'erreur envoyé à l'application pour un refus. */
export const REFUSAL_CODE: Record<RefusedReason, string> = {
  mismatch: "voice_mismatch",
  uncertain: "voice_uncertain",
  no_profile: "voice_enrollment_required",
  poor_audio: "voice_poor_audio",
  replay: "voice_replay",
  locked: "voice_locked",
  unavailable: "voice_unavailable",
};
