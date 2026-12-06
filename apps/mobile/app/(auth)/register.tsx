import React, { useState } from "react";

import { ApiError } from "@/api/client";
import { useSession } from "@/session/SessionContext";
import { Button, Card, ErrorText, Field, Screen, Toggle } from "@/ui/components";

const THIS_YEAR = new Date().getFullYear();

export default function Register() {
  const { register } = useSession();
  const [form, setForm] = useState({ display_name: "", login: "", password: "", birth_year: "", family_name: "" });
  const [accepted, setAccepted] = useState(false);
  const [local, setLocal] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (value: string) => setForm({ ...form, [key]: value });
  const fieldError = (key: string) => local[key] ?? (error instanceof ApiError && error.field === key ? error.message : null);

  async function submit() {
    const problems: Record<string, string> = {};
    if (form.display_name.trim().length < 2) problems.display_name = "Saisissez votre prénom.";
    if (!form.login.includes("@") && !/^(\+216)?\s?[2-9]\d\s?\d{3}\s?\d{3}$/.test(form.login.trim())) problems.login = "Numéro tunisien à 8 chiffres ou e-mail.";
    if (form.password.length < 10) problems.password = "10 caractères au minimum.";
    const year = Number(form.birth_year);
    if (!/^\d{4}$/.test(form.birth_year) || year > THIS_YEAR - 18 || year < THIS_YEAR - 100) problems.birth_year = "Année de naissance d’un adulte, ex. 1984.";
    setLocal(problems);
    setError(null);
    if (Object.keys(problems).length) return;
    setBusy(true);
    try {
      await register({ ...form, birth_year: year });
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <Screen title="Compte parent" back>
      <Card>
        <Field label="Prénom" value={form.display_name} onChangeText={set("display_name")} error={fieldError("display_name")} autoComplete="given-name" />
        <Field label="Téléphone ou e-mail" value={form.login} onChangeText={set("login")} error={fieldError("login")} autoCapitalize="none" placeholder="22 123 456" hint="Utilisez des coordonnées fictives." />
        <Field label="Mot de passe" value={form.password} onChangeText={set("password")} error={fieldError("password")} secureTextEntry autoComplete="new-password" />
        <Field label="Année de naissance" value={form.birth_year} onChangeText={set("birth_year")} error={fieldError("birth_year")} keyboardType="number-pad" maxLength={4} placeholder="1984" />
        <Field label="Nom de la famille (facultatif)" value={form.family_name} onChangeText={set("family_name")} placeholder="Famille Ben Salah" />
        <Toggle label="J’ai compris : démonstration" detail="Aucun argent réel. Je n’entre aucune donnée bancaire." value={accepted} onChange={setAccepted} />
      </Card>
      {!(error instanceof ApiError && error.field) && <ErrorText error={error} />}
      <Button label="Créer mon compte" onPress={() => void submit()} loading={busy} disabled={!accepted} />
    </Screen>
  );
}
