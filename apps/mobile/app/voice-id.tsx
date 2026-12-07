import { useQuery } from "@tanstack/react-query";
import React, { useState } from "react";

import { api, errorText } from "@/api/client";
import { useRefreshAll } from "@/api/queries";
import type { VoiceIdStatus } from "@/api/types";
import { VoiceEnroll } from "@/features/voiceid/VoiceEnroll";
import { useSession } from "@/session/SessionContext";
import { Banner, Button, Card, ErrorText, Field, Mute, Query, Screen, Txt } from "@/ui/components";

/** Ma voix: enrol, replace (the password is asked first) or erase the voice the assistant answers to. */
export default function VoiceId() {
  const refresh = useRefreshAll();
  const { reload } = useSession();
  const status = useQuery({ queryKey: ["voiceid"], queryFn: () => api.get<VoiceIdStatus>("/voice/id") });
  const [mode, setMode] = useState<"idle" | "replace" | "erase">("idle");
  const [password, setPassword] = useState("");
  const [ready, setReady] = useState(false); // the password was typed: the server checks it when the enrolment starts
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);

  const finish = (text: string) => { setMode("idle"); setPassword(""); setReady(false); setMessage(text); void status.refetch(); void reload(); void refresh(); };

  return (
    <Screen title="Ma voix" back>
      <Banner tone="warn">Une voix peut être imitée ou rejouée depuis un enregistrement : elle ne remplace ni votre code ni la signature de votre téléphone, et chaque paiement reste à confirmer.</Banner>
      {message && <Banner tone="ok">{message}</Banner>}
      <Query query={status}>
        {(s) => (
          <>
            <Card>
              <Txt size={15} weight="bold">{s.enrolled ? "Votre voix est enregistrée" : "Votre voix n’est pas encore enregistrée"}</Txt>
              <Mute style={{ marginTop: 4 }}>
                {s.enrolled
                  ? `Depuis le ${new Date(s.enrolled_at ?? Date.now()).toLocaleDateString("fr-FR")}. Le serveur ne garde qu’une empreinte chiffrée, jamais vos enregistrements.`
                  : "Sans empreinte vocale, le micro de l’assistant reste fermé (vous pouvez écrire)."}
              </Mute>
            </Card>
            {mode === "idle" && !s.enrolled && <VoiceEnroll onDone={() => finish("Votre voix est enregistrée.")} />}
            {mode === "idle" && s.enrolled && (
              <>
                <Button label="Refaire mon empreinte vocale" variant="soft" onPress={() => setMode("replace")} style={{ marginBottom: 8 }} />
                <Button label="Effacer mon empreinte vocale" variant="danger" onPress={() => setMode("erase")} />
              </>
            )}
            {mode !== "idle" && !ready && (
              <Card>
                <Txt size={15} weight="bold">{mode === "replace" ? "Remplacer ma voix" : "Effacer ma voix"}</Txt>
                <Mute style={{ marginVertical: 6 }}>Un téléphone déverrouillé ne suffit pas : saisissez votre mot de passe.</Mute>
                <Field label="Mot de passe (ou PIN d’un adolescent)" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" />
                <ErrorText error={error} />
                <Button label={mode === "replace" ? "Continuer" : "Effacer"} variant={mode === "erase" ? "danger" : "primary"} disabled={!password} style={{ marginBottom: 8 }}
                  onPress={async () => {
                    setError(null);
                    try {
                      if (mode === "erase") { await api.delete("/voice/id", { password }); finish("Votre empreinte vocale est effacée."); }
                      else setReady(true);
                    } catch (e) { setError(new Error(errorText(e))); }
                  }} />
                <Button label="Annuler" variant="outline" onPress={() => { setMode("idle"); setPassword(""); setError(null); }} />
              </Card>
            )}
            {mode === "replace" && ready && (
              <>
                <VoiceEnroll password={password} onDone={() => finish("Votre nouvelle voix est enregistrée.")} />
                <Button label="Annuler" variant="outline" onPress={() => { setMode("idle"); setPassword(""); setReady(false); }} />
              </>
            )}
          </>
        )}
      </Query>
    </Screen>
  );
}
