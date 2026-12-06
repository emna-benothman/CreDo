import { useQuery } from "@tanstack/react-query";
import React, { useState } from "react";

import { api } from "@/api/client";
import { useRefreshAll } from "@/api/queries";
import type { FaceFrameResult, FaceSessionInfo, FaceStatus } from "@/api/types";
import { FaceCamera } from "@/features/face/FaceCamera";
import { stepUp } from "@/security/stepup";
import { useSession } from "@/session/SessionContext";
import { Banner, Button, Card, ErrorText, Field, Mute, Query, Screen, Toggle, Txt } from "@/ui/components";
import { ConfirmSheet } from "@/ui/ConfirmSheet";

function Consent({ onAccept }: { onAccept: () => Promise<void> }) {
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Card>
      <Txt size={17} weight="bold">Votre consentement</Txt>
      <Mute style={{ marginVertical: 8 }}>
        • Ce qui est envoyé : quelques photos prises par la caméra frontale, au serveur CreDo de votre équipe.{"\n"}
        • Ce qui est gardé : une empreinte chiffrée de 128 nombres. Les photos ne sont pas enregistrées.{"\n"}
        • Pour quoi : vérifier que c’est vous (1:1), en plus de la signature de l’appareil. Et, si vous le demandez, imiter une expression sur votre avatar.{"\n"}
        • Jamais : identifier d’autres personnes, déduire des émotions, entraîner un modèle.{"\n"}
        • Vous pouvez tout effacer à tout moment. L’application fonctionne sans cela.
      </Mute>
      <Toggle label="J’accepte l’analyse de mon visage" value={agreed} onChange={setAgreed} />
      <ErrorText error={error} />
      <Button label="Enregistrer mon consentement" disabled={!agreed} onPress={() => void onAccept().catch(setError)} />
    </Card>
  );
}

function Capture({ purpose, onDone }: { purpose: "enroll" | "verify"; onDone: (message: { ok: boolean; text: string }) => void }) {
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
      ? { ok: true, text: purpose === "enroll" ? "Visage enregistré." : "Vérification réussie (valable 2 minutes)." }
      : { ok: false, text: outcome.reason ?? "La vérification n’a pas abouti." });
  }

  if (!session) {
    return (
      <>
        <ErrorText error={error} />
        <Button label={purpose === "enroll" ? "Enregistrer mon visage" : "Vérifier mon visage"} icon="face" variant={purpose === "enroll" ? "soft" : "primary"} onPress={() => void begin()} style={{ marginBottom: 10 }} />
      </>
    );
  }
  return (
    <Card>
      <Mute>Photo {step + 1} sur {session.steps.length}</Mute>
      <Txt size={18} weight="bold" style={{ marginBottom: 10 }}>{session.steps[step].instruction}</Txt>
      {note && <Banner tone="warn">{note}</Banner>}
      <FaceCamera label="Prendre la photo" onPhoto={photo} />
      <Button label="Abandonner" variant="outline" small onPress={() => setSession(null)} style={{ marginTop: 8 }} />
    </Card>
  );
}

export default function Face() {
  const refresh = useRefreshAll();
  const { reload } = useSession();
  const status = useQuery({ queryKey: ["face"], queryFn: () => api.get<FaceStatus>("/face") });
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [change, setChange] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [erasing, setErasing] = useState(false);

  const done = (m: { ok: boolean; text: string }) => { setMessage(m); void refresh(); };

  return (
    <Screen title="Vérification du visage" back>
      <Banner tone="warn">Expérimental. Une correspondance de visage ne garantit pas une identité, et une vidéo ou un trucage peut la tromper. Elle ne déplace jamais d’argent à elle seule.</Banner>
      {message && <Banner tone={message.ok ? "ok" : "err"}>{message.text}</Banner>}
      <Query query={status}>
        {(s) => !s.consent ? (
          <Consent onAccept={async () => { await api.post("/consents", { purpose: "face_processing" }); await refresh(); }} />
        ) : (
          <>
            {s.enrolled && <Capture purpose="verify" onDone={done} />}
            {!s.required_for_sensitive && <Capture purpose="enroll" onDone={done} />}
            {s.enrolled && (
              <Card>
                <Toggle label="Exiger mon visage pour les actions sensibles" detail="En plus de la signature de l’appareil. Vérifiez d’abord votre visage, puis activez." value={s.required_for_sensitive} onChange={setChange} />
              </Card>
            )}
            <Button label="Effacer mes données de visage" variant="danger" onPress={() => setErasing(true)} />
          </>
        )}
      </Query>
      <ConfirmSheet visible={change !== null} title={change ? "Activer l’exigence" : "Désactiver l’exigence"} rows={[["Actions sensibles", change ? "signature + visage" : "signature seule"]]} onClose={() => { setChange(null); setPassword(""); }}
        onConfirm={async () => {
          const stepup = await stepUp("face.settings", { required: change });
          await api.post("/face/settings", { required: change, password: change ? undefined : password, stepup });
          setChange(null);
          setPassword("");
          await reload();
          void refresh();
        }}>
        {change === false && <Field label="Mot de passe" value={password} onChangeText={setPassword} secureTextEntry />}
      </ConfirmSheet>
      <ConfirmSheet visible={erasing} title="Effacer" rows={[["Empreinte du visage", "supprimée"], ["Consentement", "retiré"]]} confirmLabel="Effacer définitivement" onClose={() => { setErasing(false); setPassword(""); }}
        onConfirm={async () => {
          await api.post("/face/template/erase", { password: password || undefined });
          setErasing(false);
          setPassword("");
          setMessage({ ok: true, text: "Données de visage effacées." });
          await reload();
          void refresh();
        }}>
        {status.data?.required_for_sensitive && <Field label="Mot de passe" value={password} onChangeText={setPassword} secureTextEntry />}
      </ConfirmSheet>
    </Screen>
  );
}
