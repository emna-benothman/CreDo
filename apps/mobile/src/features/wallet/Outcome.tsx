/** What happened after a payment: done, or waiting for the parent. Never "paid" when it is not. */
import { router } from "expo-router";
import React from "react";

import type { PaymentResult } from "@/api/types";
import { formatDT } from "@/lib/format";
import { Button, Card, IconBox, Mute, SummaryRows, Txt } from "@/ui/components";
import { View } from "react-native";

import { reasonText } from "./labels";

export function Outcome({ result, amount, to }: { result: PaymentResult; amount: number; to: string }) {
  const paid = result.status === "paid";
  return (
    <Card style={{ alignItems: "stretch" }}>
      <View style={{ alignItems: "center", gap: 8, marginBottom: 12 }}>
        <IconBox name={paid ? "check" : "clock"} size={60} />
        <Txt size={20} weight="bold" center>{paid ? "Paiement simulé effectué" : "En attente de votre parent"}</Txt>
        <Mute center>{paid ? "Aucun argent réel n’a été déplacé." : `Rien n’a été débité. Raison : ${reasonText(result.reasons)}.`}</Mute>
      </View>
      <SummaryRows rows={[["Destinataire", to], ["Montant", formatDT(amount)],
        ...(paid ? ([["Référence", result.transaction.reference], ["Nouveau solde", formatDT(result.balance_after_millimes)]] as [string, string][]) : [])]} />
      {paid && <Button label="Voir le reçu" variant="soft" style={{ marginTop: 12 }} onPress={() => router.replace(`/transaction/${result.transaction.id}`)} />}
      <Button label="Retour à l’accueil" style={{ marginTop: 10 }} onPress={() => router.dismissTo("/home")} />
    </Card>
  );
}
