import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import React from "react";
import { View } from "react-native";

import { api } from "@/api/client";
import { useAction, useRefreshAll } from "@/api/queries";
import type { TransactionDetail } from "@/api/types";
import { CATEGORY, STATUS, transactionIcon, TYPE } from "@/features/wallet/labels";
import { FeedbackSheet, FeedbackTarget } from "@/features/assistant/FeedbackSheet";
import { formatDateTime, formatDT } from "@/lib/format";
import { useMe } from "@/session/SessionContext";
import { Badge, Button, Card, Chips, ErrorText, IconBox, Mute, Query, Screen, SummaryRows, Txt } from "@/ui/components";

function Correct({ transaction }: { transaction: TransactionDetail }) {
  const refresh = useRefreshAll();
  const [report, setReport] = React.useState<FeedbackTarget | null>(null);
  const change = useAction((category: string) => api.put(`/transactions/${transaction.id}/category`, { category }));
  return (
    <Card>
      <Txt weight="semi">Catégorie mal choisie ?</Txt>
      <Mute>Corrige vos statistiques seulement. Le reçu et les règles de dépense ne changent pas.</Mute>
      <Chips value={transaction.category} onChange={(v) => change.mutate(v)} options={["food", "education", "groceries", "bills", "transfer", "family", "other"].map((value) => ({ value, label: CATEGORY[value] }))} />
      <ErrorText error={change.error} />
      <Button label="Signaler cette catégorie" variant="outline" small onPress={() => { void refresh(); setReport({ kind: "categorization", said: `${transaction.title} : ${transaction.recorded_category}` }); }} />
      <FeedbackSheet target={report} onClose={() => setReport(null)} />
    </Card>
  );
}

export default function Detail() {
  const me = useMe();
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useQuery({ queryKey: ["transaction", id], queryFn: () => api.get<TransactionDetail>(`/transactions/${id}`), refetchInterval: 5_000 });
  return (
    <Screen title="Reçu" back>
      <Query query={query}>
        {(t) => (
          <>
          <Card>
            <View style={{ alignItems: "center", gap: 8, marginBottom: 10 }}>
              <IconBox name={transactionIcon(t)} size={60} />
              <Txt size={32} weight="heavy">{t.direction === "in" ? "+" : "−"}{formatDT(t.amount_millimes)}</Txt>
              <View style={{ flexDirection: "row" }}><Badge label={STATUS[t.status].label} tone={STATUS[t.status].tone} /></View>
            </View>
            <SummaryRows rows={[
              ["Opération", TYPE[t.type]], ["De", t.from], ["À", t.to], ["Compte", t.account_owner],
              ["Date", formatDateTime(t.occurred_at)], ["Catégorie", CATEGORY[t.category] ?? t.category],
              ...(t.memo ? ([["Motif", t.memo]] as [string, string][]) : []),
              ["Solde après", formatDT(t.balance_after_millimes)], ["Référence", t.reference],
            ]} />
            <Mute center style={{ marginTop: 12 }}>Reçu d’une transaction simulée. Il ne prouve aucun paiement réel.</Mute>
          </Card>
          {t.account_owner === me.display_name && t.direction === "out" && !t.type.startsWith("savings") && <Correct transaction={t} />}
          </>
        )}
      </Query>
    </Screen>
  );
}
