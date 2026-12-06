import React, { useState } from "react";

import { api } from "@/api/client";
import { apiOrigin, defaultApiOrigin, saveApiOrigin } from "@/api/config";
import { Banner, Button, Card, ErrorText, Field } from "@/ui/components";

/** Where the backend runs: the laptop's address, or the tunnel URL on the day. */
export function ServerForm({ onSaved }: { onSaved?: () => void }) {
  const [url, setUrl] = useState(apiOrigin());
  const [ok, setOk] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    setOk(false);
    try {
      await saveApiOrigin(url);
      await api.get("/health");
      setOk(true);
      onSaved?.();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Field label="Adresse du serveur CreDo" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" hint={`Par défaut : ${defaultApiOrigin()}`} />
      <ErrorText error={error} />
      {ok && <Banner tone="ok">Serveur joignable.</Banner>}
      <Button label="Enregistrer et tester" variant="soft" onPress={() => void save()} loading={busy} />
    </Card>
  );
}
