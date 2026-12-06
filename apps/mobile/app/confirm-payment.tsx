import { useLocalSearchParams } from "expo-router";
import React, { useState } from "react";

import { api } from "@/api/client";
import { useAccounts, useRefreshAll } from "@/api/queries";
import type { PaymentResult, QrTarget } from "@/api/types";
import { CATEGORY } from "@/features/wallet/labels";
import { Outcome } from "@/features/wallet/Outcome";
import { amountError, formatDT, parseAmount } from "@/lib/format";
import { stepUp } from "@/security/stepup";
import { useMe } from "@/session/SessionContext";
import { Banner, Button, Card, Field, Mute, Screen, SummaryRows, Txt } from "@/ui/components";
import { ConfirmSheet } from "@/ui/ConfirmSheet";

export default function ConfirmPayment() {
  const me = useMe();
  const refresh = useRefreshAll();
  const params = useLocalSearchParams<{ target: string }>();
  const target = JSON.parse(params.target) as QrTarget;
  const balance = useAccounts().data?.find((a) => a.own)?.balance_millimes;
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<PaymentResult | null>(null);
  const amount = target.amount_millimes ?? parseAmount(text) ?? 0;

  function review() {
    const invalid = target.amount_millimes === null ? amountError(text, balance) : balance !== undefined && target.amount_millimes > balance ? "Solde insuffisant." : null;
    setProblem(invalid);
    if (!invalid) setConfirming(true);
  }

  if (result) return <Screen title="Paiement"><Outcome result={result} amount={amount} to={target.to} /></Screen>;

  const rows: [string, string][] = [["Destinataire", target.to], ["Type", target.category ? CATEGORY[target.category] ?? target.category : target.in_family ? "Membre de la famille" : "Particulier"]];
  if (target.note) rows.push(["Motif", target.note]);

  return (
    <Screen title="Payer" back>
      {target.kind !== "merchant" && !target.in_family && <Banner tone="warn">Cette personne ne fait pas partie de votre famille. Vérifiez son nom avant de payer.</Banner>}
      <Card>
        <SummaryRows rows={rows} />
        {target.amount_millimes === null ? (
          <Field label="Montant (DT)" value={text} onChangeText={setText} keyboardType="decimal-pad" placeholder="0,000" error={problem} autoFocus />
        ) : (
          <>
            <Txt size={34} weight="heavy" center style={{ marginTop: 12 }}>{formatDT(target.amount_millimes)}</Txt>
            {problem && <Banner tone="err">{problem}</Banner>}
          </>
        )}
        {target.kind === "merchant" && <Mute center>Le prix est fixé par la caisse du commerçant : rien à saisir.</Mute>}
        {target.pay_before && <Mute center>Ce code est maintenant à vous seul. Payez avant {new Date(target.pay_before).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}, sinon il expire.</Mute>}
        {balance !== undefined && <Mute>Solde disponible : {formatDT(balance)}</Mute>}
      </Card>
      <Button label="Vérifier" onPress={review} />
      <ConfirmSheet visible={confirming} rows={[["Destinataire", target.to], ["Montant", formatDT(amount)]]} confirmLabel="Payer" onClose={() => setConfirming(false)}
        onConfirm={async (key) => {
          const body: Record<string, unknown> = { qr_id: target.qr_id, amount_millimes: target.amount_millimes === null ? amount : null };
          if (me.role === "parent") body.stepup = await stepUp("payment.parent", { ...body });
          const response = await api.post<PaymentResult>("/payments", body, { idempotencyKey: key });
          setConfirming(false);
          setResult(response);
          void refresh();
        }} />
    </Screen>
  );
}
