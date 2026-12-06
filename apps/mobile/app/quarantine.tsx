import React, { useEffect, useState } from "react";

import { api } from "@/api/client";
import { useMe, useSession } from "@/session/SessionContext";
import { Banner, Button, Card, ErrorText, Field, Mute, Screen, Txt } from "@/ui/components";

/** A password was accepted on an unknown phone. Nothing is shown until the phone is trusted. */
export default function Quarantine() {
  const me = useMe();
  const { logout, upgrade, reload } = useSession();
  const [match, setMatch] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!match) return;
    const timer = setInterval(async () => {
      const state = await api.get<{ status: string; device_trusted: boolean }>("/devices/enrollment-requests/mine").catch(() => null);
      if (state?.device_trusted) await upgrade();
      else if (state && state.status !== "pending") { setMatch(null); setRefused(true); }
    }, 3_000);
    return () => clearInterval(timer);
  }, [match, upgrade]);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try { await task(); } catch (e) { setError(e); } finally { setBusy(false); }
  }

  return (
    <Screen title="Appareil non reconnu">
      <Banner tone="warn">{me.display_name}, votre mot de passe est correct, mais ce téléphone n’est pas encore reconnu. Aucun solde ni historique n’est visible.</Banner>
      <Card>
        <Txt size={17} weight="bold">Valider avec mon appareil habituel</Txt>
        {match ? (
          <>
            <Mute>Sur votre appareil reconnu, ouvrez Sécurité et tapez ce code :</Mute>
            <Txt size={46} weight="heavy" center style={{ marginVertical: 10, letterSpacing: 8 }}>{match}</Txt>
            <Mute center>En attente… (le code expire après 5 minutes)</Mute>
          </>
        ) : (
          <>
            <Mute style={{ marginBottom: 10 }}>Une demande sera envoyée à vos appareils reconnus.</Mute>
            {refused && <Banner tone="err">La demande a été refusée ou a expiré.</Banner>}
            <Button label="Envoyer une demande" loading={busy} onPress={() => void run(async () => {
              setRefused(false);
              const result = await api.post<{ match_code: string }>("/devices/enrollment-requests");
              setMatch(result.match_code);
            })} />
          </>
        )}
      </Card>
      <Card>
        <Txt size={17} weight="bold" style={{ marginBottom: 6 }}>Utiliser un code de récupération</Txt>
        <Field label="Code (une seule utilisation)" value={code} onChangeText={setCode} autoCapitalize="none" autoCorrect={false} placeholder="a1b2c3-d4e5f6" />
        <Button label="Récupérer l’accès" variant="soft" loading={busy} disabled={code.trim().length < 13} onPress={() => void run(async () => {
          await api.post("/auth/recovery", { recovery_code: code });
          await reload();
        })} />
      </Card>
      <ErrorText error={error} />
      <Button label="Me déconnecter" variant="outline" onPress={() => void logout().catch(() => {})} />
    </Screen>
  );
}
