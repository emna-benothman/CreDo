import { useLocalSearchParams } from "expo-router";
import React, { useState } from "react";

import { api } from "@/api/client";
import { useAccounts, useAction, useBillers, useRefreshAll, useUpcomingBills } from "@/api/queries";
import type { PaymentResult, UpcomingBill } from "@/api/types";
import { Outcome } from "@/features/wallet/Outcome";
import { amountError, formatDate, formatDT, parseAmount } from "@/lib/format";
import { stepUp } from "@/security/stepup";
import { useMe } from "@/session/SessionContext";
import { Banner, Button, Card, Chips, Empty, ErrorText, Field, Mute, Query, Row, Screen, SectionHeader, Toggle, Txt } from "@/ui/components";
import { ConfirmSheet } from "@/ui/ConfirmSheet";

const inDays = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Bills the user entered to be reminded of. CreDo cannot fetch them from billers. */
function Upcoming() {
  const me = useMe();
  const refresh = useRefreshAll();
  const query = useUpcomingBills();
  const [paying, setPaying] = useState<UpcomingBill | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const cancel = useAction((id: string) => api.post(`/upcoming-bills/${id}/cancel`));
  return (
    <>
      <SectionHeader title="À venir" />
      {outcome && <Banner tone="ok">{outcome}</Banner>}
      <ErrorText error={cancel.error} />
      <Query query={query}>
        {(list) => (
          <>
            {list.map((b) => (
              <Card key={b.id}>
                <Row spread><Txt weight="bold">{b.biller}</Txt><Txt weight="heavy">{formatDT(b.amount_millimes)}</Txt></Row>
                <Mute>Échéance {formatDate(b.due_date)}{b.monthly ? " · chaque mois" : ""}{b.overdue ? " · EN RETARD" : ""}</Mute>
                <Row gap={8} style={{ marginTop: 8 }}>
                  <Button label="Payer" small style={{ flex: 1 }} onPress={() => { setOutcome(null); setPaying(b); }} />
                  <Button label="Retirer" variant="outline" small onPress={() => cancel.mutate(b.id)} />
                </Row>
              </Card>
            ))}
            {list.length === 0 && <Empty text="Aucune facture à venir enregistrée." />}
          </>
        )}
      </Query>
      {paying && (
        <ConfirmSheet visible rows={[["Service", `${paying.biller} (simulation)`], ["Référence", paying.reference], ["Montant", formatDT(paying.amount_millimes)]]} confirmLabel="Payer" onClose={() => setPaying(null)}
          onConfirm={async (key) => {
            const operation = { biller_id: paying.biller_id, reference: paying.reference, amount_millimes: paying.amount_millimes };
            const stepup = me.role === "parent" ? await stepUp("bill.parent", operation) : undefined;
            const response = await api.post<PaymentResult>(`/upcoming-bills/${paying.id}/pay`, { stepup }, { idempotencyKey: key });
            setPaying(null);
            setOutcome(response.status === "paid" ? "Paiement simulé en cours de traitement." : "Envoyé à votre parent pour accord.");
            void refresh();
          }} />
      )}
    </>
  );
}

export default function Bills() {
  const me = useMe();
  const refresh = useRefreshAll();
  const params = useLocalSearchParams<{ biller?: string }>();
  const billers = useBillers();
  const balance = useAccounts().data?.find((a) => a.own)?.balance_millimes;
  const [selected, setSelected] = useState(params.biller ?? "");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState("");
  const [problems, setProblems] = useState<{ reference?: string; amount?: string }>({});
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<PaymentResult | null>(null);
  const biller = billers.data?.find((b) => String(b.id) === selected) ?? billers.data?.[0];
  const topup = biller?.kind === "topup";

  const [due, setDue] = useState("7");
  const [monthly, setMonthly] = useState(false);
  const remind = useAction(async () => {
    await api.post("/upcoming-bills", { biller_id: biller!.id, reference, amount_millimes: parseAmount(amount), due_date: inDays(Number(due)), monthly });
    setReference("");
    setAmount("");
  });

  function valid() {
    if (!biller) return false;
    const next = {
      reference: new RegExp(`^(?:${biller.reference_regex})$`).test(reference) ? undefined : topup ? "Numéro à 8 chiffres." : "Entre 6 et 13 chiffres.",
      amount: amountError(amount) ?? ((parseAmount(amount) ?? 0) > 1_000_000 ? "Maximum 1 000 DT." : undefined),
    };
    setProblems(next);
    return !next.reference && !next.amount;
  }

  function review() {
    if (!biller) return;
    const next = {
      reference: new RegExp(`^(?:${biller.reference_regex})$`).test(reference) ? undefined : topup ? "Numéro à 8 chiffres." : "Entre 6 et 13 chiffres.",
      amount: amountError(amount, balance) ?? ((parseAmount(amount) ?? 0) > 1_000_000 ? "Maximum 1 000 DT." : undefined),
    };
    setProblems(next);
    if (!next.reference && !next.amount) setConfirming(true);
  }

  if (result) {
    return (
      <Screen title="Facture">
        {result.status === "paid" && <Banner tone="warn">Traitement simulé en cours : le statut passera à « Terminé » dans quelques secondes. Aucun fournisseur n’est contacté.</Banner>}
        <Outcome result={result} amount={parseAmount(amount)!} to={biller!.name} />
      </Screen>
    );
  }

  return (
    <Screen title="Factures et recharges" back>
      <Banner tone="warn">Simulation : CreDo n’a aucun lien avec ces entreprises.</Banner>
      <Upcoming />
      <SectionHeader title="Payer une facture" />
      <Query query={billers}>
        {(list) => (
          <>
            <Chips value={String(biller?.id)} onChange={(v) => { setSelected(v); setReference(""); setProblems({}); }} options={list.map((b) => ({ value: String(b.id), label: b.name }))} />
            <Card>
              <Field label={biller!.reference_label} value={reference} onChangeText={setReference} keyboardType="number-pad" error={problems.reference} hint="Astuce démo : une référence finissant par 0000 échoue et est remboursée." />
              <Field label="Montant (DT)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0,000" error={problems.amount} />
              {balance !== undefined && <Mute>Solde disponible : {formatDT(balance)}</Mute>}
            </Card>
            <Button label="Continuer" onPress={review} />
            <Card style={{ marginTop: 14 }}>
              <Txt weight="semi">Me la rappeler plutôt que la payer maintenant</Txt>
              <Mute style={{ marginBottom: 6 }}>Mêmes service, référence et montant. Rappel dans l’application et, si autorisé, sur le téléphone.</Mute>
              <Chips value={due} onChange={setDue} options={[{ value: "3", label: "Dans 3 jours" }, { value: "7", label: "Dans 7 jours" }, { value: "30", label: "Dans 30 jours" }]} />
              <Toggle label="Chaque mois" value={monthly} onChange={setMonthly} />
              <ErrorText error={remind.error} />
              <Button label="Enregistrer le rappel" variant="soft" loading={remind.isPending} onPress={() => { if (valid()) remind.mutate(); }} />
            </Card>
          </>
        )}
      </Query>
      {biller && (
        <ConfirmSheet visible={confirming} rows={[["Service", `${biller.name} (simulation)`], [biller.reference_label, reference], ["Montant", formatDT(parseAmount(amount) ?? 0)]]} confirmLabel="Payer" onClose={() => setConfirming(false)}
          onConfirm={async (key) => {
            const operation = { biller_id: biller.id, reference, amount_millimes: parseAmount(amount)! };
            const stepup = me.role === "parent" ? await stepUp("bill.parent", operation) : undefined;
            const response = await api.post<PaymentResult>("/bills", { ...operation, stepup }, { idempotencyKey: key });
            setConfirming(false);
            setResult(response);
            void refresh();
          }} />
      )}
    </Screen>
  );
}
