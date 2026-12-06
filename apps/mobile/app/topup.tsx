import { router } from "expo-router";
import React, { useState } from "react";

import { api } from "@/api/client";
import { useRefreshAll } from "@/api/queries";
import { amountError, formatDT, parseAmount } from "@/lib/format";
import { stepUp } from "@/security/stepup";
import { Banner, Button, Card, Chips, Field, Screen } from "@/ui/components";
import { ConfirmSheet } from "@/ui/ConfirmSheet";

export default function Topup() {
  const refresh = useRefreshAll();
  const [amount, setAmount] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const value = parseAmount(amount) ?? 0;

  return (
    <Screen title="Recharger" back>
      <Banner tone="warn">Argent fictif : aucune carte ni aucun compte n’est utilisé.</Banner>
      <Card>
        <Chips value={amount} onChange={setAmount} options={["20", "50", "100", "200"].map((v) => ({ value: v, label: `${v} DT` }))} />
        <Field label="Montant à charger (DT)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0,000" error={problem} />
      </Card>
      <Button label="Continuer" onPress={() => {
        const invalid = amountError(amount) ?? (value > 1_000_000 ? "Recharge limitée à 1 000 DT." : null);
        setProblem(invalid);
        if (!invalid) setConfirming(true);
      }} />
      <ConfirmSheet visible={confirming} rows={[["Opération", "Recharge simulée"], ["Montant", formatDT(value)]]} onClose={() => setConfirming(false)}
        onConfirm={async (key) => {
          const operation = { amount_millimes: value };
          await api.post("/demo/topups", { ...operation, stepup: await stepUp("topup.demo", operation) }, { idempotencyKey: key });
          setConfirming(false);
          void refresh();
          router.dismissTo("/home");
        }} />
    </Screen>
  );
}
