import { router } from "expo-router";
import React, { useState } from "react";
import { Pressable, View } from "react-native";

import { useAccounts, useApprovals, useBillers, useFamily, useNotifications, useRefreshAll, useTransactions, useUpcomingBills } from "@/api/queries";
import { AvatarDot } from "@/features/avatar/AvatarDot";
import { ApprovalCard } from "@/features/family/ApprovalCard";
import { UI } from "@/features/tour/content";
import { SpendingChart } from "@/features/wallet/SpendingChart";
import { TransactionRow } from "@/features/wallet/TransactionRow";
import { billerIcon } from "@/features/wallet/labels";
import { formatAmount, formatDT } from "@/lib/format";
import { useMe } from "@/session/SessionContext";
import { Badge, Button, Card, Empty, IconBox, ListItem, Mute, Query, Row, Screen, SectionHeader, Txt } from "@/ui/components";
import { Hero } from "@/ui/Hero";
import { Icon } from "@/ui/Icon";
import { Logo } from "@/ui/Logo";
import { brand, useTheme } from "@/ui/theme";

export default function Home() {
  const me = useMe();
  const theme = useTheme();
  const parent = me.role === "parent";
  const [hidden, setHidden] = useState(false);
  const accounts = useAccounts();
  const family = useFamily();
  const approvals = useApprovals();
  const notifications = useNotifications();
  const billers = useBillers();
  const upcoming = useUpcomingBills();
  const recent = useTransactions("limit=4");
  const refresh = useRefreshAll();
  const own = accounts.data?.find((a) => a.own);
  const pending = approvals.data?.filter((a) => a.status === "pending") ?? [];
  const mine = family.data?.members.find((m) => m.id === me.id)?.rules;
  const unread = notifications.data?.unread ?? 0;

  return (
    <Screen bare onRefresh={() => void refresh()}>
      <Hero>
        <Row spread style={{ marginBottom: 16 }}>
          <Logo />
          <Row gap={8}>
          <Pressable onPress={() => router.push("/profile")} accessibilityRole="button" accessibilityLabel="Mon compte"
            style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(255,255,255,0.14)", alignItems: "center", justifyContent: "center" }}>
            <Icon name="gear" color={brand.white} />
          </Pressable>
          <Pressable onPress={() => router.push("/notifications")} accessibilityRole="button" accessibilityLabel={`Notifications, ${unread} non lues`}
            style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(255,255,255,0.14)", alignItems: "center", justifyContent: "center" }}>
            <Icon name="bell" color={brand.white} />
            {unread > 0 && (
              <View style={{ position: "absolute", top: -2, right: -2, minWidth: 19, height: 19, borderRadius: 10, backgroundColor: brand.saffron, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 }}>
                <Txt size={10} weight="bold" color={brand.navy}>{unread > 9 ? "9+" : unread}</Txt>
              </View>
            )}
          </Pressable>
          </Row>
        </Row>
        <Pressable onPress={() => router.push("/avatar")} accessibilityRole="button" accessibilityLabel="Mon avatar">
          <Row style={{ marginBottom: 16 }}>
            <AvatarDot name={me.display_name} appearance={me.avatar} />
            <View>
              <Txt size={12} color="rgba(255,255,255,0.85)">Bonjour</Txt>
              <Txt weight="semi" color={brand.white}>{me.display_name}</Txt>
            </View>
          </Row>
        </Pressable>
        <Txt size={13} color="rgba(255,255,255,0.85)">Mon solde fictif</Txt>
        <Row style={{ marginBottom: 18 }}>
          <Txt size={40} weight="heavy" color={brand.white} style={{ letterSpacing: -1.2 }}>{!own ? "—" : hidden ? "••••" : formatAmount(own.balance_millimes)}</Txt>
          <Txt size={19} weight="semi" color={brand.teal}>DT</Txt>
          <Pressable onPress={() => setHidden(!hidden)} accessibilityRole="button" accessibilityLabel={hidden ? "Afficher le solde" : "Masquer le solde"} hitSlop={10}>
            <Icon name={hidden ? "off" : "eye"} color={brand.white} />
          </Pressable>
        </Row>
        <Row gap={10}>
          {parent ? <Button label="Recharger" icon="plus" stacked variant="light" style={{ flex: 1 }} onPress={() => router.push("/topup")} />
            : <Button label="Demander" icon="plus" stacked variant="light" style={{ flex: 1 }} onPress={() => router.push("/family")} />}
          <Button label="Envoyer" icon="send" stacked variant="glass" style={{ flex: 1 }} onPress={() => router.push("/send")} />
          <Button label="Recevoir" icon="down" stacked variant="glass" style={{ flex: 1 }} onPress={() => router.push("/pay")} />
        </Row>
      </Hero>

      <View style={{ paddingHorizontal: 18, width: "100%", maxWidth: 520, alignSelf: "center" }}>
        <ListItem left={<AvatarDot name={me.display_name} appearance={me.avatar} size={52} />} title="Demande à ton CreDo"
          subtitle="Parle ou écris : solde, dépenses, factures, envois." onPress={() => router.push("/assistant")} />
        <ListItem icon="help" title={UI.entry} subtitle={UI.entrySubtitle} onPress={() => router.push("/discover")} />
        <Row gap={8} style={{ marginBottom: 14 }}>
          <Button label="Épargne" icon="wallet" variant="soft" small style={{ flex: 1 }} onPress={() => router.push("/savings")} />
          <Button label="Analyses" icon="eye" variant="soft" small style={{ flex: 1 }} onPress={() => router.push("/insights")} />
          {parent ? <Button label="Factures" icon="bolt" variant="soft" small style={{ flex: 1 }} onPress={() => router.push("/bills")} />
            : <Button label="Mes règles" icon="shield" variant="soft" small style={{ flex: 1 }} onPress={() => router.push("/rules")} />}
        </Row>
        {(upcoming.data?.length ?? 0) > 0 && (
          <ListItem icon="bolt" title={`${upcoming.data!.length} facture${upcoming.data!.length > 1 ? "s" : ""} à payer`}
            subtitle={`Prochaine : ${upcoming.data![0].biller}, ${formatDT(upcoming.data![0].amount_millimes)}${upcoming.data![0].overdue ? " · en retard" : ""}`}
            onPress={() => router.push("/bills")} />
        )}

        {pending.length > 0 && (
          <>
            <SectionHeader title={parent ? "À valider" : "En attente de ton parent"} action="Tout voir" onAction={() => router.push("/family")} />
            {pending.slice(0, 2).map((a) => <ApprovalCard key={a.id} item={a} />)}
          </>
        )}

        {!parent && mine && (
          <Card>
            <Row spread>
              <Txt size={17} weight="bold">Aujourd’hui</Txt>
              {mine.spending_frozen && <Badge label="Dépenses gelées" tone="err" />}
            </Row>
            <Mute>Il te reste {formatDT(mine.remaining_today_millimes)} sur {formatDT(mine.daily_max_millimes)} sans demander.</Mute>
            <View style={{ height: 9, borderRadius: 9, backgroundColor: theme.soft, marginTop: 10, overflow: "hidden" }}>
              <View style={{ height: 9, width: `${mine.daily_max_millimes ? Math.min(100, (mine.remaining_today_millimes / mine.daily_max_millimes) * 100) : 0}%`, backgroundColor: theme.accent }} />
            </View>
            <Mute style={{ marginTop: 8 }}>Maximum {formatDT(mine.per_payment_max_millimes)} par paiement.</Mute>
          </Card>
        )}

        <Card>
          <Txt size={17} weight="bold" style={{ marginBottom: 4 }}>Factures et recharges</Txt>
          <Mute style={{ marginBottom: 12 }}>Simulation : aucun fournisseur n’est contacté.</Mute>
          <Query query={billers}>
            {(list) => (
              <Row wrap top gap={0} style={{ rowGap: 14 }}>
                {list.map((b) => (
                  <Pressable key={b.id} onPress={() => router.push({ pathname: "/bills", params: { biller: String(b.id) } })} accessibilityRole="button" accessibilityLabel={b.name}
                    style={{ width: "25%", alignItems: "center", gap: 6, paddingHorizontal: 3 }}>
                    <IconBox name={billerIcon(b.icon)} size={50} />
                    <Txt size={11} weight="semi" center lines={2}>{b.name}</Txt>
                  </Pressable>
                ))}
              </Row>
            )}
          </Query>
        </Card>

        {parent && (
          <>
            <SectionHeader title="Ma famille" action="Gérer" onAction={() => router.push("/family")} />
            <Query query={family}>
              {(data) => {
                const teens = data.members.filter((m) => m.role === "teen");
                return teens.length === 0 ? (
                  <Card>
                    <Mute style={{ marginBottom: 10 }}>Ajoutez un adolescent pour lui envoyer de l’argent de poche et fixer ses limites.</Mute>
                    <Button label="Ajouter un adolescent" icon="plus" variant="soft" onPress={() => router.push("/add-child")} />
                  </Card>
                ) : (
                  <>
                    {teens.map((t) => (
                      <ListItem key={t.id} left={<AvatarDot name={t.display_name} appearance={t.avatar} />} title={t.display_name}
                        subtitle={t.rules?.spending_frozen ? "Dépenses gelées" : `Reste aujourd’hui : ${formatDT(t.rules?.remaining_today_millimes ?? 0)}`}
                        right={<Txt weight="bold">{formatDT(t.balance_millimes ?? 0)}</Txt>} onPress={() => router.push(`/child/${t.id}`)} />
                    ))}
                    <SpendingChart subject={teens[0].id} title={`Dépenses de ${teens[0].display_name}`} />
                  </>
                );
              }}
            </Query>
          </>
        )}
        {!parent && <SpendingChart subject={me.id} title="Mes dépenses" />}

        <SectionHeader title="Dernières opérations" action="Voir tout" onAction={() => router.push("/activity")} />
        <Query query={recent}>
          {(data) => (data.results.length ? <>{data.results.map((t) => <TransactionRow key={t.id} item={t} />)}</> : <Empty text="Aucune opération pour le moment." />)}
        </Query>
      </View>
    </Screen>
  );
}
