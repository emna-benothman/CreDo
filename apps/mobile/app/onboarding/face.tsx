import { useQuery } from "@tanstack/react-query";
import React, { useState } from "react";

import { api } from "@/api/client";
import type { FaceStatus } from "@/api/types";
import { FACE_EXPLAINED, FaceCapture, FaceConsent } from "@/features/face/FaceFlow";
import { useAdvance } from "@/features/onboarding/flow";
import { useSession } from "@/session/SessionContext";
import { Banner, Button, Mute, Query, Screen } from "@/ui/components";

/** Asked for by the questionnaire's "renforcée" protection: register the face once, right after sign-up. */
export default function OnboardingFace() {
  const advance = useAdvance();
  const { reload } = useSession();
  const status = useQuery({ queryKey: ["face"], queryFn: () => api.get<FaceStatus>("/face") });
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <Screen title="Protégez votre argent">
      <Mute style={{ marginBottom: 10 }}>{FACE_EXPLAINED[0][1]}</Mute>
      <Banner tone="warn">Expérimental : une correspondance de visage ne garantit pas une identité. Elle s’ajoute à la signature du téléphone, elle ne la remplace pas.</Banner>
      {message && <Banner tone={message.ok ? "ok" : "err"}>{message.text}</Banner>}
      <Query query={status}>
        {(s) => {
          if (!s.consent) return <FaceConsent onAccept={async () => { await api.post("/consents", { purpose: "face_processing" }); await status.refetch(); }} />;
          if (s.enrolled || message?.ok) return <Button label="Continuer" onPress={() => { void reload(); advance("face"); }} />;
          return <FaceCapture purpose="enroll" onDone={(m) => { setMessage(m); void status.refetch(); void reload(); }} />;
        }}
      </Query>
      <Button label="Plus tard" variant="outline" onPress={() => advance("face")} style={{ marginTop: 10 }} />
      <Mute center style={{ marginTop: 10 }}>Vous pourrez le faire dans Sécurité → Vérification du visage.</Mute>
    </Screen>
  );
}
