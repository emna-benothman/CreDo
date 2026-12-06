import React, { useState } from "react";

import { api } from "@/api/client";
import { useMe, useSession } from "@/session/SessionContext";
import { Button, Card, Chips, ErrorText, Field, Txt } from "@/ui/components";

export const GOVERNORATES = ["Tunis", "Ariana", "Ben Arous", "Manouba", "Nabeul", "Zaghouan", "Bizerte", "Béja", "Jendouba", "Le Kef", "Siliana", "Sousse", "Monastir", "Mahdia", "Sfax", "Kairouan", "Kasserine", "Sidi Bouzid", "Gabès", "Médenine", "Tataouine", "Gafsa", "Tozeur", "Kébili"];

export function ProfileForm({ saveLabel, onSaved }: { saveLabel: string; onSaved: () => void }) {
  const me = useMe();
  const { reload } = useSession();
  const [name, setName] = useState(me.display_name);
  const [language, setLanguage] = useState(me.language ?? "fr");
  const [governorate, setGovernorate] = useState(me.governorate ?? "");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.patch("/me", { display_name: name.trim(), language, governorate });
      await reload();
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card>
        <Field label="Prénom" value={name} onChangeText={setName} />
        <Txt size={13} weight="semi" style={{ marginBottom: 4 }}>Langue préférée</Txt>
        <Chips value={language} onChange={setLanguage} options={[{ value: "fr", label: "Français" }, { value: "aeb", label: "Derja (assistant, bêta)" }, { value: "en", label: "English (assistant)" }]} />
        <Txt size={13} weight="semi" style={{ marginTop: 8, marginBottom: 4 }}>Gouvernorat (facultatif)</Txt>
        <Chips value={governorate} onChange={setGovernorate} options={[{ value: "", label: "—" }, ...GOVERNORATES.map((g) => ({ value: g, label: g }))]} />
      </Card>
      <ErrorText error={error} />
      <Button label={saveLabel} onPress={() => void save()} loading={busy} disabled={name.trim().length < 2} />
    </>
  );
}
