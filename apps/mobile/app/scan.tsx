import { router } from "expo-router";
import React, { useEffect, useState } from "react";

import { api } from "@/api/client";
import type { QrTarget } from "@/api/types";
import { QrScanner } from "@/features/pay/QrScanner";
import { Button, Card, ErrorText, Field, Loading, Mute, Screen, Txt } from "@/ui/components";

type Consents = { results: { purpose: string; granted: boolean }[] };

export default function Scan() {
  const [consented, setConsented] = useState<boolean | null>(null);
  const [manual, setManual] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<Consents>("/consents")
      .then((c) => setConsented(c.results.some((r) => r.purpose === "camera_qr" && r.granted)))
      .catch((e) => { setError(e); setConsented(false); });
  }, []);

  async function resolve(code: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const target = await api.post<QrTarget>("/qr/resolve", { code: code.trim() });
      router.replace({ pathname: "/confirm-payment", params: { target: JSON.stringify(target) } });
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <Screen title="Scanner" back>
      {consented === null ? <Loading /> : consented ? (
        <QrScanner onCode={(code) => void resolve(code)} active={!busy} />
      ) : (
        <Card>
          <Txt size={17} weight="bold">Utiliser la caméra</Txt>
          <Mute style={{ marginVertical: 8 }}>La caméra lit le QR code directement sur votre téléphone. Aucune photo n’est enregistrée ni envoyée. Vous pouvez retirer ce consentement dans Profil → Consentements.</Mute>
          <Button label="J’accepte" onPress={() => void api.post("/consents", { purpose: "camera_qr" }).then(() => setConsented(true)).catch(setError)} />
        </Card>
      )}
      <ErrorText error={error} />
      <Card>
        <Field label="Ou coller le code" value={manual} onChangeText={setManual} autoCapitalize="none" autoCorrect={false} placeholder="credo://q/1/…" />
        <Button label="Continuer" variant="soft" loading={busy} disabled={!manual.trim()} onPress={() => void resolve(manual)} />
      </Card>
    </Screen>
  );
}
