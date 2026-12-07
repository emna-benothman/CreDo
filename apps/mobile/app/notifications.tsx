import { router } from "expo-router";
import React from "react";

import { api } from "@/api/client";
import { useAction, useNotifications, useRefreshAll } from "@/api/queries";
import type { NotificationItem } from "@/api/types";
import { notificationText } from "@/features/wallet/labels";
import { formatDateTime } from "@/lib/format";
import { Badge, Button, Empty, ListItem, Mute, Query, Screen } from "@/ui/components";

function destination(n: NotificationItem): (() => void) | undefined {
  if (n.kind === "bill.demo_reminder") return () => router.push("/bills");
  if (n.ref_type === "transaction") return () => router.push(`/transaction/${n.ref_id}`);
  if (n.ref_type === "approval") return () => router.push("/family");
  if (n.kind.startsWith("security.")) return () => router.push("/security");
  if (n.ref_type === "bill") return () => router.push("/bills");
  if (n.ref_type === "goal") return () => router.push("/savings");
  if (n.ref_type === "teen") return () => router.push(n.kind.startsWith("allowance") || n.kind.startsWith("rules") ? "/rules" : "/family");
  if (n.ref_type === "enrollment" || n.ref_type === "device") return () => router.push("/security");
  return undefined;
}

export default function Notifications() {
  const query = useNotifications();
  const refresh = useRefreshAll();
  const readAll = useAction(() => api.post("/notifications/read-all"));
  return (
    <Screen title="Notifications" back onRefresh={() => void refresh()}>
      <Mute style={{ marginBottom: 10 }}>Mises à jour toutes les 5 secondes tant que l’application est ouverte, avec une alerte du téléphone. Rien n’arrive quand l’application est fermée : il n’y a pas de notifications push.</Mute>
      <Query query={query}>
        {(data) => (
          <>
            {data.unread > 0 && <Button label="Tout marquer comme lu" variant="soft" small onPress={() => readAll.mutate()} loading={readAll.isPending} style={{ marginBottom: 10 }} />}
            {data.results.map((n) => {
              const text = notificationText(n);
              return <ListItem key={n.id} icon={text.icon} title={text.title} subtitle={`${text.body}\n${formatDateTime(n.at)}`}
                right={n.read ? undefined : <Badge label="Nouveau" tone="warn" />} onPress={destination(n)} />;
            })}
            {data.results.length === 0 && <Empty text="Aucune notification." />}
          </>
        )}
      </Query>
    </Screen>
  );
}
