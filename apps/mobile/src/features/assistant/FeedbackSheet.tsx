import React, { useEffect, useState } from "react";

import { api, ApiError } from "@/api/client";
import type { Language } from "@/api/types";
import { Banner, Button, Chips, ErrorText, Field, Mute, Sheet } from "@/ui/components";

export type FeedbackKind = "transcription" | "answer" | "categorization" | "recommendation";
const KINDS: { value: FeedbackKind; label: string }[] = [
  { value: "answer", label: "Réponse fausse" },
  { value: "transcription", label: "Mal transcrit" },
  { value: "categorization", label: "Catégorie fausse" },
  { value: "recommendation", label: "Conseil inutile" },
];

export type FeedbackTarget = { kind: FeedbackKind; messageId?: string; said?: string; language?: Language };

/** A report read by people to improve tests and rules. Nothing learns from it by itself. */
export function FeedbackSheet({ target, onClose }: { target: FeedbackTarget | null; onClose: () => void }) {
  const [kind, setKind] = useState<FeedbackKind>("answer");
  const [expected, setExpected] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (target) {
      setKind(target.kind);
      setExpected("");
      setError(null);
      setSent(false);
    }
  }, [target]);

  const needsConsent = error instanceof ApiError && error.code === "consent_required";

  async function send(grant = false) {
    setBusy(true);
    setError(null);
    try {
      if (grant) await api.post("/consents", { purpose: "feedback" });
      await api.post("/feedback", { kind, message_id: target?.messageId ?? null, said: target?.said ?? "", expected, language: target?.language ?? "fr" });
      setSent(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={!!target} title="Signaler un problème" onClose={onClose}>
      {sent ? (
        <>
          <Banner tone="ok">Merci. Le retour est enregistré 90 jours, sans votre nom.</Banner>
          <Button label="Fermer" onPress={onClose} />
        </>
      ) : (
        <>
          <Chips value={kind} onChange={setKind} options={KINDS} />
          <Field label="Qu’attendiez-vous ?" value={expected} onChangeText={setExpected} maxLength={500} multiline />
          <Mute style={{ marginBottom: 10 }}>Envoyé : votre phrase et votre commentaire, noms et numéros retirés. Ni son, ni solde, ni transaction. CreDo n’apprend pas automatiquement de ces retours.</Mute>
          <ErrorText error={error} />
          {needsConsent
            ? <Button label="J’accepte et j’envoie" onPress={() => void send(true)} loading={busy} />
            : <Button label="Envoyer" onPress={() => void send()} loading={busy} />}
        </>
      )}
    </Sheet>
  );
}
