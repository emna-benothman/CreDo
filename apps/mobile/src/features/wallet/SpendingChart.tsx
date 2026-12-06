import React from "react";
import { View } from "react-native";

import { useSpending } from "@/api/queries";
import { dayLetter, formatDT } from "@/lib/format";
import { Card, Mute, Query, Row, Txt } from "@/ui/components";
import { useTheme } from "@/ui/theme";

import { CATEGORY } from "./labels";

/** Seven days of spending, computed by the server from the ledger. */
export function SpendingChart({ subject, title }: { subject: string; title: string }) {
  const theme = useTheme();
  const query = useSpending(subject);
  return (
    <Card>
      <Txt size={17} weight="bold">{title}</Txt>
      <Query query={query}>
        {(data) => {
          const top = Math.max(1, ...data.by_day.map((d) => d.total_millimes));
          return (
            <>
              <Mute>7 derniers jours · {formatDT(data.total_millimes)} en {data.count} opération{data.count > 1 ? "s" : ""}</Mute>
              <Row spread gap={8} style={{ height: 92, alignItems: "flex-end", marginTop: 12 }}>
                {data.by_day.map((d) => (
                  <View key={d.date} style={{ flex: 1, alignItems: "center", justifyContent: "flex-end", gap: 5 }}
                    accessible accessibilityLabel={`${dayLetter(d.date)} ${formatDT(d.total_millimes)}`}>
                    <View style={{ width: "100%", maxWidth: 26, height: Math.max(4, (d.total_millimes / top) * 62), borderRadius: 7, backgroundColor: d.total_millimes ? theme.accent : theme.soft }} />
                    <Mute size={10.5}>{dayLetter(d.date)}</Mute>
                  </View>
                ))}
              </Row>
              {data.by_category.slice(0, 3).map((c) => (
                <Row key={c.category} spread style={{ marginTop: 6 }}>
                  <Mute>{CATEGORY[c.category] ?? c.category}</Mute>
                  <Txt size={13} weight="semi">{formatDT(c.total_millimes)}</Txt>
                </Row>
              ))}
            </>
          );
        }}
      </Query>
    </Card>
  );
}
