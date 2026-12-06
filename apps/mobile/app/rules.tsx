import { router, useLocalSearchParams } from "expo-router";
import React from "react";

import { useAllowance, useFamily } from "@/api/queries";
import type { Member } from "@/api/types";
import { Bar } from "@/features/planning/Bar";
import { CATEGORY, FREQUENCY } from "@/features/wallet/labels";
import { formatDate, formatDT } from "@/lib/format";
import { useMe } from "@/session/SessionContext";
import { Banner, Button, Card, Mute, Query, Row, Screen, SectionHeader, Txt } from "@/ui/components";

/** A teenager's rules in plain words, with what each one changes today. */
function Explained({ teen, mine }: { teen: Member; mine: boolean }) {
  const rules = teen.rules!;
  const allowance = useAllowance(teen.id);
  const used = rules.daily_max_millimes ? Math.round((rules.spent_today_millimes / rules.daily_max_millimes) * 100) : 100;
  const you = mine ? "Tu peux" : `${teen.display_name} peut`;
  return (
    <>
      {rules.spending_frozen && <Banner tone="err">Dépenses gelées : aucun paiement n’est possible pour le moment. Recevoir de l’argent et le mettre de côté reste possible.</Banner>}
      <Card>
        <Txt size={17} weight="bold">Sans demander</Txt>
        <Mute>{you} payer jusqu’à {formatDT(rules.per_payment_max_millimes)} à la fois, et {formatDT(rules.daily_max_millimes)} dans la journée.</Mute>
        <Bar percent={used} tone={used >= 80 ? "warn" : "ok"} label="Limite du jour utilisée" />
        <Row spread><Mute>Dépensé aujourd’hui : {formatDT(rules.spent_today_millimes)}</Mute><Txt size={13} weight="bold">Reste {formatDT(rules.remaining_today_millimes)}</Txt></Row>
      </Card>
      <Card>
        <Txt size={17} weight="bold">Au-delà</Txt>
        <Mute>Le paiement n’est pas refusé : il attend l’accord du parent, et rien n’est débité en attendant. Il en va de même pour un envoi hors de la famille.</Mute>
        <Mute style={{ marginTop: 8 }}>Pourquoi ? Une limite laisse le choix pour les petits achats et ouvre la discussion pour les grands.</Mute>
      </Card>
      <Card>
        <Txt size={17} weight="bold">Catégories bloquées</Txt>
        <Mute>{rules.blocked_categories.length ? `${rules.blocked_categories.map((c) => CATEGORY[c] ?? c).join(", ")} : ces paiements sont refusés, sans demande possible.` : "Aucune."}</Mute>
      </Card>
      <SectionHeader title="Argent de poche" />
      <Query query={allowance}>
        {(data) => (
          <Card>
            <Mute>{data.schedule ? `${formatDT(data.schedule.amount_millimes)} ${FREQUENCY[data.schedule.frequency]}. Prochain versement le ${formatDate(data.schedule.next_date)}.` : "Aucun versement automatique."}</Mute>
            {data.history.received.slice(0, 8).map((r) => (
              <Row key={r.transaction_id} spread style={{ marginTop: 8 }}>
                <Mute>{formatDate(r.occurred_at)} · {r.type === "allowance" ? "Argent de poche" : "Demande acceptée"}</Mute>
                <Txt size={13} weight="semi">+{formatDT(r.amount_millimes)}</Txt>
              </Row>
            ))}
            {data.history.received.length === 0 && <Mute style={{ marginTop: 8 }}>Rien reçu pour le moment.</Mute>}
          </Card>
        )}
      </Query>
    </>
  );
}

export default function Rules() {
  const me = useMe();
  const family = useFamily();
  const params = useLocalSearchParams<{ teen?: string }>();
  return (
    <Screen title={me.role === "teen" ? "Mes règles" : "Règles"} back>
      <Query query={family}>
        {(data) => {
          const teen = data.members.find((m) => m.rules && (m.id === (params.teen ?? me.id)));
          const first = teen ?? data.members.find((m) => m.rules);
          return first ? <Explained teen={first} mine={first.id === me.id} /> : <Banner>Aucun adolescent dans la famille.</Banner>;
        }}
      </Query>
      <Button label="Demander à mon CreDo" variant="soft" onPress={() => router.push("/assistant")} />
    </Screen>
  );
}
