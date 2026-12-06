import { useLocalSearchParams } from "expo-router";
import React, { useState } from "react";

import { api } from "@/api/client";
import { useAccounts, useFamily, useRefreshAll } from "@/api/queries";
import type { PaymentResult } from "@/api/types";
import { AvatarDot } from "@/features/avatar/AvatarDot";
import { Outcome } from "@/features/wallet/Outcome";
import { amountError, formatDT, parseAmount } from "@/lib/format";
import { stepUp } from "@/security/stepup";
import { useMe } from "@/session/SessionContext";
import { Badge, Button, Card, ErrorText, Field, ListItem, Mute, Query, Screen, Txt } from "@/ui/components";
import { ConfirmSheet } from "@/ui/ConfirmSheet";

type Recipient = { id: string; name: string };

export default function Send() {
  const me = useMe();
  const refresh = useRefreshAll();
  const params = useLocalSearchParams<{ to?: string }>();
  const family = useFamily();
  const balance = useAccounts().data?.find((a) => a.own)?.balance_millimes;
  const [chosen, setChosen] = useState<Recipient | null>(null);
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<unknown>(null);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<PaymentResult | null>(null);
  const preset = family.data?.members.find((m) => m.id === params.to);
  const recipient = chosen ?? (preset ? { id: preset.id, name: preset.display_name } : null);

  async function lookup() {
    setLookupError(null);
    try {
      const found = await api.post<{ user_id: string; display_name: string }>("/recipients/lookup", { phone });
      setChosen({ id: found.user_id, name: found.display_name });
    } catch (e) {
      setLookupError(e);
    }
  }

  function review() {
    const invalid = amountError(amount, balance);
    setProblem(invalid);
    if (!invalid && recipient) setConfirming(true);
  }

  if (result) return <Screen title="Envoyer"><Outcome result={result} amount={parseAmount(amount)!} to={recipient!.name} /></Screen>;

  return (
    <Screen title="Envoyer" back>
      <Txt size={13} weight="semi" style={{ marginBottom: 8 }}>Destinataire</Txt>
      <Query query={family}>
        {(data) => (
          <>
            {data.members.filter((m) => m.id !== me.id).map((m) => (
              <ListItem key={m.id} left={<AvatarDot name={m.display_name} appearance={m.avatar} />} title={m.display_name} subtitle={m.role === "parent" ? "Parent" : "Adolescent"}
                right={recipient?.id === m.id ? <Badge label="Choisi" tone="ok" /> : undefined} onPress={() => setChosen({ id: m.id, name: m.display_name })} />
            ))}
          </>
        )}
      </Query>
      <Card>
        <Field label="Ou un numéro CreDo (adulte)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="22 123 456" />
        <ErrorText error={lookupError} />
        <Button label="Chercher" variant="soft" small onPress={() => void lookup()} disabled={phone.trim().length < 8} />
        {recipient && !family.data?.members.some((m) => m.id === recipient.id) && <Txt weight="semi" style={{ marginTop: 10 }}>Choisi : {recipient.name} (hors famille)</Txt>}
      </Card>
      <Card>
        <Field label="Montant à envoyer (DT)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0,000" error={problem} />
        <Field label="Description (facultatif)" value={note} onChangeText={setNote} maxLength={140} placeholder="Ex : cadeau" />
        {balance !== undefined && <Mute>Solde disponible : {formatDT(balance)}</Mute>}
      </Card>
      <Button label="Continuer" onPress={review} disabled={!recipient} />
      {recipient && (
        <ConfirmSheet visible={confirming} rows={[["Opération", "Envoi (simulation)"], ["Destinataire", recipient.name], ["Montant", formatDT(parseAmount(amount) ?? 0)], ...(note ? ([["Description", note]] as [string, string][]) : [])]}
          onClose={() => setConfirming(false)}
          onConfirm={async (key) => {
            const operation = { to_user_id: recipient.id, amount_millimes: parseAmount(amount)! };
            const stepup = me.role === "parent" ? await stepUp("transfer.send", operation) : undefined;
            const response = await api.post<PaymentResult>("/transfers", { ...operation, note, stepup }, { idempotencyKey: key });
            setConfirming(false);
            setResult(response);
            void refresh();
          }} />
      )}
    </Screen>
  );
}
