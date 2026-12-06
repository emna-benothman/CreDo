import { router } from "expo-router";
import React from "react";
import { View } from "react-native";

import type { Transaction } from "@/api/types";
import { formatDate, formatDT } from "@/lib/format";
import { Badge, ListItem, Txt } from "@/ui/components";
import { useTheme } from "@/ui/theme";

import { STATUS, transactionIcon, TYPE } from "./labels";

export function TransactionRow({ item }: { item: Transaction }) {
  const theme = useTheme();
  const incoming = item.direction === "in";
  const status = STATUS[item.status];
  return (
    <ListItem
      icon={transactionIcon(item)}
      title={item.title}
      label={`${item.title}, ${incoming ? "reçu" : "payé"} ${formatDT(item.amount_millimes)}, ${status.label}, ${formatDate(item.occurred_at)}`}
      subtitle={`${TYPE[item.type]} · ${formatDate(item.occurred_at)}`}
      onPress={() => router.push(`/transaction/${item.id}`)}
      right={
        <View style={{ alignItems: "flex-end", gap: 3 }}>
          <Txt weight="bold" color={incoming ? theme.ok : theme.text}>{incoming ? "+" : "−"}{formatDT(item.amount_millimes)}</Txt>
          <View style={{ alignSelf: "flex-end" }}><Badge label={status.label} tone={status.tone} /></View>
        </View>
      }
    />
  );
}
