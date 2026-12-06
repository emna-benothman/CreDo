import React, { useState } from "react";
import { View } from "react-native";

import { ApiError } from "@/api/client";
import type { Questionnaire } from "@/api/types";
import { ChoiceCard, PillGrid, Progress } from "@/features/onboarding/ChoiceCard";
import { Answers, complete, QUESTIONS } from "@/features/onboarding/questions";
import { GOVERNORATES } from "@/features/security/ProfileForm";
import { useSession } from "@/session/SessionContext";
import { Banner, Button, Card, ErrorText, Field, Mute, Row, Screen, SummaryRows, Toggle, Txt } from "@/ui/components";

const THIS_YEAR = new Date().getFullYear();
const TOTAL = 1 + QUESTIONS.length + 1; // the account, each question, then the review

/** Sign-up as a short questionnaire: the account first, then one multiple-choice question per screen. */
export default function Register() {
  const { register } = useSession();
  const [step, setStep] = useState(0);
  const [form, setForm] = useState({ display_name: "", login: "", password: "", birth_year: "", family_name: "" });
  const [answers, setAnswers] = useState<Answers>({});
  const [accepted, setAccepted] = useState(false);
  const [local, setLocal] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (value: string) => setForm({ ...form, [key]: value });
  const fieldError = (key: string) => local[key] ?? (error instanceof ApiError && error.field === key ? error.message : null);

  function checkAccount() {
    const problems: Record<string, string> = {};
    if (form.display_name.trim().length < 2) problems.display_name = "Saisissez votre prénom.";
    if (!form.login.includes("@") && !/^(\+216)?\s?[2-9]\d\s?\d{3}\s?\d{3}$/.test(form.login.trim())) problems.login = "Numéro tunisien à 8 chiffres ou e-mail.";
    if (form.password.length < 10) problems.password = "10 caractères au minimum.";
    const year = Number(form.birth_year);
    if (!/^\d{4}$/.test(form.birth_year) || year > THIS_YEAR - 18 || year < THIS_YEAR - 100) problems.birth_year = "Année de naissance d’un adulte, ex. 1984.";
    setLocal(problems);
    return Object.keys(problems).length === 0;
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await register({ ...form, birth_year: Number(form.birth_year), questionnaire: answers as Questionnaire });
    } catch (e) {
      setError(e);
      setBusy(false);
      // A refused account detail is fixed on the first screen.
      if (e instanceof ApiError && e.field && ["login", "password", "birth_year", "display_name"].includes(e.field)) setStep(0);
    }
  }

  const question = step >= 1 && step <= QUESTIONS.length ? QUESTIONS[step - 1] : null;
  const answered = !question ? true : question.id === "goals" ? (answers.goals?.length ?? 0) > 0 : !!answers[question.id];
  const next = () => {
    if (step === 0 && !checkAccount()) return;
    setStep(step + 1);
  };

  return (
    <Screen title={step === 0 ? "Créer mon compte" : question ? "Faisons connaissance" : "Presque fini"} back={step === 0}>
      <Progress step={step} total={TOTAL} />

      {step === 0 && (
        <Card>
          <Field label="Prénom" value={form.display_name} onChangeText={set("display_name")} error={fieldError("display_name")} autoComplete="given-name" />
          <Field label="Téléphone ou e-mail" value={form.login} onChangeText={set("login")} error={fieldError("login")} autoCapitalize="none" placeholder="22 123 456" hint="Utilisez des coordonnées fictives." />
          <Field label="Mot de passe" value={form.password} onChangeText={set("password")} error={fieldError("password")} secureTextEntry autoComplete="new-password" />
          <Field label="Année de naissance" value={form.birth_year} onChangeText={set("birth_year")} error={fieldError("birth_year")} keyboardType="number-pad" maxLength={4} placeholder="1984" />
          <Field label="Nom de la famille (facultatif)" value={form.family_name} onChangeText={set("family_name")} placeholder="Famille Ben Salah" />
        </Card>
      )}

      {question && (
        <View>
          <Txt size={21} weight="heavy" style={{ marginBottom: 6 }}>{question.title}</Txt>
          <Mute style={{ marginBottom: 14 }}>{question.help}</Mute>
          {question.kind === "region" ? (
            <Card>
              <PillGrid options={GOVERNORATES} value={answers.region ?? ""} onChange={(v) => setAnswers({ ...answers, region: v })} />
            </Card>
          ) : question.options.map((option) => {
            const selected = question.kind === "multi" ? !!answers.goals?.includes(option.value) : answers[question.id] === option.value;
            return (
              <ChoiceCard key={option.value} label={option.label} detail={option.detail} icon={option.icon} selected={selected} multiple={question.kind === "multi"}
                onPress={() => {
                  if (question.kind === "multi") {
                    const current = answers.goals ?? [];
                    setAnswers({ ...answers, goals: selected ? current.filter((v) => v !== option.value) : [...current, option.value] });
                  } else {
                    setAnswers({ ...answers, [question.id]: option.value });
                  }
                }} />
            );
          })}
        </View>
      )}

      {step === TOTAL - 1 && (
        <View>
          <SummaryRows rows={[
            ["Prénom", form.display_name], ["Identifiant", form.login],
            ["Langue", ({ fr: "Français", aeb: "Derja", en: "English" } as Record<string, string>)[answers.language ?? ""] ?? "—"],
            ["Région", answers.region ?? "—"],
            ["Protection", answers.protection === "strong" ? "Renforcée (visage)" : "Standard"],
          ]} />
          <Card><Toggle label="J’ai compris : démonstration" detail="Aucun argent réel. Je n’entre aucune donnée bancaire." value={accepted} onChange={setAccepted} /></Card>
          {answers.protection === "strong" && <Banner tone="info">Après votre compte, nous vous guiderons pour enregistrer votre visage : c’est ce qui protège votre argent si quelqu’un d’autre accède à votre compte.</Banner>}
        </View>
      )}

      {!(error instanceof ApiError && error.field) && <ErrorText error={error} />}
      <Row gap={10} style={{ marginTop: 6 }}>
        {step > 0 && <Button label="Retour" variant="outline" onPress={() => setStep(step - 1)} style={{ flex: 1 }} />}
        {step < TOTAL - 1
          ? <Button label="Continuer" onPress={next} disabled={!answered} style={{ flex: 2 }} />
          : <Button label="Créer mon compte" onPress={() => void submit()} loading={busy} disabled={!accepted || !complete(answers)} style={{ flex: 2 }} />}
      </Row>
    </Screen>
  );
}
