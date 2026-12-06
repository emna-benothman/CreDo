import { router } from "expo-router";
import React, { useState } from "react";

import { api } from "@/api/client";
import { useRefreshAll } from "@/api/queries";
import { PairingCard } from "@/features/family/PairingCard";
import { Banner, Button, Card, Field, Screen } from "@/ui/components";
import { ConfirmSheet } from "@/ui/ConfirmSheet";
import { stepUp } from "@/security/stepup";

const YEAR = new Date().getFullYear();

export default function AddChild() {
  const refresh = useRefreshAll();
  const [name, setName] = useState("");
  const [year, setYear] = useState("");
  const [problems, setProblems] = useState<{ name?: string; year?: string }>({});
  const [confirming, setConfirming] = useState(false);
  const [created, setCreated] = useState<{ name: string; code: string } | null>(null);

  if (created) {
    return (
      <Screen title="C’est presque fini">
        <PairingCard name={created.name} code={created.code} />
        <Button label="Terminé" onPress={() => router.dismissTo("/home")} />
      </Screen>
    );
  }

  return (
    <Screen title="Ajouter un adolescent" back>
      <Banner>De 13 à 17 ans. Aucun numéro de téléphone ni e-mail n’est demandé, et son visage n’est jamais analysé.</Banner>
      <Card>
        <Field label="Prénom" value={name} onChangeText={setName} error={problems.name} />
        <Field label="Année de naissance" value={year} onChangeText={setYear} keyboardType="number-pad" maxLength={4} placeholder={String(YEAR - 15)} error={problems.year} />
      </Card>
      <Button label="Continuer" onPress={() => {
        const age = YEAR - Number(year);
        const next = { name: name.trim().length < 2 ? "Saisissez un prénom." : undefined, year: /^\d{4}$/.test(year) && age >= 13 && age <= 17 ? undefined : "L’âge doit être entre 13 et 17 ans." };
        setProblems(next);
        if (!next.name && !next.year) setConfirming(true);
      }} />
      <ConfirmSheet visible={confirming} rows={[["Prénom", name.trim()], ["Année de naissance", year]]} onClose={() => setConfirming(false)}
        onConfirm={async () => {
          const child = { display_name: name.trim(), birth_year: Number(year) };
          const result = await api.post<{ pairing_code: string }>("/family/children", { ...child, stepup: await stepUp("child.add", child) });
          setConfirming(false);
          setCreated({ name: child.display_name, code: result.pairing_code });
          void refresh();
        }} />
    </Screen>
  );
}
