import React, { useState } from "react";

import { QrScanner } from "@/features/pay/QrScanner";
import { useSession } from "@/session/SessionContext";
import { Banner, Button, Card, ErrorText, Field, Screen } from "@/ui/components";

export default function Pair() {
  const { pair } = useSession();
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const mismatch = again.length === 6 && again !== pin;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await pair(code.trim(), pin);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <Screen title="Rejoindre ma famille" back>
      <Banner>Demande à ton parent d’ouvrir « Famille » : il te montre un code valable 10 minutes.</Banner>
      {scanning ? (
        <Card>
          <QrScanner onCode={(value) => { setCode(value.replace(/^credo:\/\/pair\/1\//, "")); setScanning(false); }} />
          <Button label="Saisir le code à la main" variant="outline" small onPress={() => setScanning(false)} />
        </Card>
      ) : (
        <Card>
          <Field label="Code d’association" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} placeholder="ABCD-2345" />
          <Button label="Scanner le QR du parent" icon="scan" variant="soft" small onPress={() => setScanning(true)} />
        </Card>
      )}
      <Card>
        <Field label="Choisis un code PIN (6 chiffres)" value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={6} />
        <Field label="Répète le code PIN" value={again} onChangeText={setAgain} keyboardType="number-pad" secureTextEntry maxLength={6} error={mismatch ? "Les deux codes sont différents." : null} />
        <ErrorText error={error} />
        <Button label="Associer ce téléphone" onPress={() => void submit()} loading={busy} disabled={code.trim().length < 8 || pin.length !== 6 || pin !== again} />
      </Card>
    </Screen>
  );
}
