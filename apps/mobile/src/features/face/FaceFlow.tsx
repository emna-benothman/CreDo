import React, { useState } from "react";

import { api } from "@/api/client";
import type { FaceFrameResult, FaceSessionInfo } from "@/api/types";
import { FaceCamera } from "@/features/face/FaceCamera";
import { Banner, Button, Card, ErrorText, Mute, Toggle, Txt } from "@/ui/components";

/** Why a face is asked for, in the user's words. Shown before the consent, and next to the two actions. */
export const FACE_EXPLAINED = [
  ["Enregistrer mon visage", "Une seule fois : vous créez l’empreinte qui représente le propriétaire du compte. À partir de là, un voleur qui connaît votre mot de passe ou déverrouille votre téléphone ne peut plus déplacer d’argent."],
  ["Vérifier mon visage", "Avant une action sensible : on compare le visage devant la caméra à l’empreinte enregistrée. La vérification est valable 2 minutes."],
] as const;

export function FaceConsent({ onAccept }: { onAccept: () => Promise<void> }) {
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Card>
      <Txt size={17} weight="bold">Votre consentement</Txt>
      <Mute style={{ marginVertical: 8 }}>
        • Ce qui est envoyé : quelques photos prises par la caméra frontale, au serveur CreDo de votre équipe.{"\n"}
        • Ce qui est gardé : une empreinte chiffrée de 128 nombres. Les photos ne sont pas enregistrées.{"\n"}
        • Pour quoi : vérifier que c’est vous (1:1), en plus de la signature de l’appareil ; proposer un avatar à partir de votre selfie ; imiter une expression si vous le demandez.{"\n"}
        • Jamais : identifier d’autres personnes, déduire des émotions, entraîner un modèle.{"\n"}
        • Vous pouvez tout effacer à tout moment. L’application fonctionne sans cela.
      </Mute>
      <Toggle label="J’accepte l’analyse de mon visage" value={agreed} onChange={setAgreed} />
      <ErrorText error={error} />
      <Button label="Enregistrer mon consentement" disabled={!agreed} onPress={() => void onAccept().catch(setError)} />
    </Card>
  );
}

/**
 * The guided photos for one purpose. "enroll" creates the reference once; "verify" compares to it.
 * They run the same random poses (turn, smile…), so a photo of a photo is harder to pass.
 */
export function FaceCapture({ purpose, onDone, primary, label }: { purpose: "enroll" | "verify"; primary?: boolean; label?: string; onDone: (message: { ok: boolean; text: string }) => void }) {
  const [session, setSession] = useState<FaceSessionInfo | null>(null);
  const [step, setStep] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  async function begin() {
    setError(null);
    setNote(null);
    setStep(0);
    try {
      setSession(await api.post<FaceSessionInfo>("/face/sessions", { purpose }));
    } catch (e) {
      setError(e);
    }
  }

  async function photo(image: string) {
    const result = await api.post<FaceFrameResult>(`/face/sessions/${session!.id}/frames`, { step, image }, { timeoutMs: 60_000 });
    if (!result.passed) {
      setNote(result.reason);
      if (result.session_status === "failed") {
        setSession(null);
        onDone({ ok: false, text: result.reason ?? "Échec." });
      }
      return;
    }
    setNote(null);
    if (!result.done) return setStep(step + 1);
    const outcome = await api.post<{ passed: boolean; reason?: string }>(`/face/sessions/${session!.id}/complete`, {}, { timeoutMs: 60_000 });
    setSession(null);
    onDone(outcome.passed
      ? { ok: true, text: purpose === "enroll" ? "Visage enregistré. Vos actions sensibles demandent désormais votre visage." : "C’est bien vous : vérification réussie, valable 2 minutes." }
      : { ok: false, text: outcome.reason ?? "La vérification n’a pas abouti." });
  }

  if (!session) {
    return (
      <>
        <ErrorText error={error} />
        <Button label={label ?? (purpose === "enroll" ? "Enregistrer mon visage" : "Vérifier mon visage")} icon="face" variant={primary === false ? "soft" : "primary"} onPress={() => void begin()} style={{ marginBottom: 10 }} />
      </>
    );
  }
  return (
    <Card>
      <Mute>{purpose === "enroll" ? "Enregistrement" : "Vérification"} · photo {step + 1} sur {session.steps.length}</Mute>
      <Txt size={18} weight="bold" style={{ marginBottom: 10 }}>{session.steps[step].instruction}</Txt>
      {note && <Banner tone="warn">{note}</Banner>}
      <FaceCamera label="Prendre la photo" onPhoto={photo} />
      <Button label="Abandonner" variant="outline" small onPress={() => setSession(null)} style={{ marginTop: 8 }} />
    </Card>
  );
}
