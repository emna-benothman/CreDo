import { useQuery } from "@tanstack/react-query";
import React, { useState } from "react";

import { api } from "@/api/client";
import { useRefreshAll } from "@/api/queries";
import type { FaceStatus } from "@/api/types";
import { FACE_EXPLAINED, FaceCapture, FaceConsent } from "@/features/face/FaceFlow";
import { stepUp } from "@/security/stepup";
import { useSession } from "@/session/SessionContext";
import { Banner, Button, Card, Field, Mute, Query, Screen, Toggle, Txt } from "@/ui/components";
import { ConfirmSheet } from "@/ui/ConfirmSheet";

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
          <FaceConsent onAccept={async () => { await api.post("/consents", { purpose: "face_processing" }); await refresh(); }} />
        ) : (
          <>
            <Card>
              <Txt size={15} weight="bold">{s.enrolled ? "Votre visage est enregistré" : "Votre visage n’est pas encore enregistré"}</Txt>
              <Mute style={{ marginTop: 4 }}>
                {s.enrolled
                  ? `Depuis le ${new Date(s.enrolled_at ?? Date.now()).toLocaleDateString("fr-FR")}. ${s.required_for_sensitive ? "Les actions sensibles et les gros montants demandent d’abord votre visage." : "Les gros montants demandent quand même votre visage."}`
                  : "Commencez par l’enregistrer : sans cela, il n’y a rien à vérifier."}
              </Mute>
            </Card>
            {!s.enrolled && (
              <>
                <Mute style={{ marginBottom: 8 }}>{FACE_EXPLAINED[0][1]}</Mute>
                <FaceCapture purpose="enroll" onDone={done} />
              </>
            )}
            {s.enrolled && (
              <>
                <Mute style={{ marginBottom: 8 }}>{FACE_EXPLAINED[1][1]}</Mute>
                <FaceCapture purpose="verify" onDone={done} />
                {!s.required_for_sensitive && <FaceCapture purpose="enroll" primary={false} label="Réenregistrer mon visage" onDone={done} />}
                <Card>
                  <Toggle label="Exiger mon visage pour les actions sensibles" detail="En plus de la signature de l’appareil. Vérifiez d’abord votre visage, puis activez. Pour le désactiver, il faut votre mot de passe." value={s.required_for_sensitive} onChange={setChange} />
                </Card>
              </>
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
