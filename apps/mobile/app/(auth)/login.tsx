import React, { useState } from "react";

import { useSession } from "@/session/SessionContext";
import { Button, Card, ErrorText, Field, Mute, Screen } from "@/ui/components";

export default function Login() {
  const { login } = useSession();
  const [id, setId] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await login(id, password);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <Screen title="Connexion" back>
      <Card>
        <Field label="Téléphone ou e-mail" value={id} onChangeText={setId} autoCapitalize="none" placeholder="20 000 001" />
        <Field label="Mot de passe" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" onSubmitEditing={() => void submit()} />
        <ErrorText error={error} />
        <Button label="Me connecter" onPress={() => void submit()} loading={busy} disabled={!id || !password} />
      </Card>
      <Mute center>Sur un appareil inconnu, le mot de passe seul ne donne accès à rien.</Mute>
    </Screen>
  );
}
