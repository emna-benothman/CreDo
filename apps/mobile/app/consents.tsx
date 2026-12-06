import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import React from "react";

import { api } from "@/api/client";
import { useAction } from "@/api/queries";
import { useMe } from "@/session/SessionContext";
import { Card, ErrorText, Mute, Query, Screen, Toggle } from "@/ui/components";

type Consents = { policy_version: string; results: { purpose: string; label: string; granted: boolean }[] };

export default function ConsentsScreen() {
  const me = useMe();
  const query = useQuery({ queryKey: ["consents"], queryFn: () => api.get<Consents>("/consents") });
  const change = useAction(({ purpose, grant }: { purpose: string; grant: boolean }) =>
    grant ? api.post("/consents", { purpose }) : api.delete(`/consents/${purpose}`));
  return (
    <Screen title="Consentements" back>
      <ErrorText error={change.error} />
      <Query query={query}>
        {(data) => (
          <Card>
            {data.results.filter((c) => me.role === "parent" || c.purpose !== "face_processing").map((c) => (
              <Toggle key={c.purpose} label={c.label} value={c.granted} disabled={change.isPending}
                detail={({
                  face_processing: "Retirer ce consentement efface vos données de visage.",
                  camera_qr: "La lecture se fait sur le téléphone.",
                  voice_processing: "L’audio est transcrit par le serveur puis effacé. Aucun entraînement.",
                  feedback: "Phrases sans noms ni numéros, gardées 90 jours. Retirer efface vos retours.",
                  assistant_cloud: "Utile seulement si le serveur utilise un modèle de langue externe.",
                } as Record<string, string>)[c.purpose]}
                onChange={(grant) => {
                  // Face processing needs the full explanation before it can be accepted.
                  if (c.purpose === "face_processing" && (grant || me.face_required_for_sensitive)) return router.push("/face");
                  change.mutate({ purpose: c.purpose, grant });
                }} />
            ))}
            <Mute style={{ marginTop: 8 }}>Version du texte : {data.policy_version}. L’autorisation système de la caméra se gère dans les réglages du téléphone.</Mute>
          </Card>
        )}
      </Query>
    </Screen>
  );
}
