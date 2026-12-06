import { router, useLocalSearchParams } from "expo-router";
import React, { useState } from "react";
import { Pressable, View } from "react-native";

import { api } from "@/api/client";
import { useAccounts, useAction, useAlerts, useBudgets, useReport, useTips } from "@/api/queries";
import type { Report } from "@/api/types";
import { FeedbackSheet, FeedbackTarget } from "@/features/assistant/FeedbackSheet";
import { Bar } from "@/features/planning/Bar";
import { CATEGORY } from "@/features/wallet/labels";
import { amountError, formatDate, formatDT, monthRange, parseAmount } from "@/lib/format";
import { useMe } from "@/session/SessionContext";
import { Banner, Button, Card, Chips, ErrorText, Field, Mute, Query, Row, Screen, SectionHeader, Txt } from "@/ui/components";
import { useTheme } from "@/ui/theme";

const UNUSUAL: Record<string, string> = {
  possible_duplicate: "Possible doublon : même montant, même destinataire, à quelques minutes",
  much_larger_than_usual: "Bien plus élevé que d’habitude",
  large_new_recipient: "Montant élevé vers un nouveau destinataire",
};

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return <Row spread style={{ marginTop: 6 }}><Mute>{label}</Mute><Txt size={13} weight={strong ? "heavy" : "semi"}>{value}</Txt></Row>;
}

function Trend({ rows }: { rows: Report["trends"] }) {
  const theme = useTheme();
  const top = Math.max(1, ...rows.flatMap((r) => [r.income_millimes, r.expense_millimes]));
  return (
    <>
      <Row spread gap={10} style={{ height: 96, alignItems: "flex-end", marginTop: 10 }}>
        {rows.map((r) => (
          <View key={r.month} accessible accessibilityLabel={`${r.month} : revenus ${formatDT(r.income_millimes)}, dépenses ${formatDT(r.expense_millimes)}`} style={{ flex: 1, alignItems: "center", gap: 4 }}>
            <Row gap={3} style={{ alignItems: "flex-end", height: 70 }}>
              <View style={{ width: 9, height: Math.max(3, (r.income_millimes / top) * 70), borderRadius: 4, backgroundColor: theme.ok }} />
              <View style={{ width: 9, height: Math.max(3, (r.expense_millimes / top) * 70), borderRadius: 4, backgroundColor: theme.accent }} />
            </Row>
            <Mute size={10.5}>{r.month.slice(5)}{r.partial ? "*" : ""}</Mute>
          </View>
        ))}
      </Row>
      <Mute size={11}>Vert : revenus. Bleu : dépenses. * mois incomplet.</Mute>
    </>
  );
}

function Budgets({ owner, own }: { owner: string; own: boolean }) {
  const budgets = useBudgets(owner);
  const [category, setCategory] = useState("food");
  const [limit, setLimit] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const save = useAction(async (value: number) => { await api.put("/budgets", { category, monthly_limit_millimes: value }); setLimit(""); });
  return (
    <Card>
      <Txt size={17} weight="bold">Budgets du mois</Txt>
      <Query query={budgets}>
        {(list) => (
          <>
            {list.map((b) => (
              <View key={b.category} style={{ marginTop: 8 }}>
                <Line label={CATEGORY[b.category] ?? b.category} value={`${formatDT(b.spent_millimes)} / ${formatDT(b.limit_millimes)}`} />
                <Bar percent={b.percent} tone={b.remaining_millimes < 0 ? "err" : b.percent >= 80 ? "warn" : "ok"} label={CATEGORY[b.category] ?? b.category} />
              </View>
            ))}
            {list.length === 0 && <Mute>Aucun budget. Un budget prévient, il ne bloque pas.</Mute>}
          </>
        )}
      </Query>
      {own && (
        <>
          <Chips value={category} onChange={setCategory} options={["food", "education", "groceries", "bills", "transfer", "other"].map((value) => ({ value, label: CATEGORY[value] }))} />
          <Field label="Budget mensuel (DT, 0 pour retirer)" value={limit} onChangeText={setLimit} keyboardType="decimal-pad" error={problem} />
          <ErrorText error={save.error} />
          <Button label="Enregistrer le budget" variant="soft" loading={save.isPending} onPress={() => {
            const value = /^0([.,]0{0,3})?$/.test(limit.trim()) ? 0 : parseAmount(limit);
            setProblem(value === null ? amountError(limit) : null);
            if (value !== null) save.mutate(value);
          }} />
        </>
      )}
    </Card>
  );
}

export default function Insights() {
  const me = useMe();
  const accounts = useAccounts();
  const params = useLocalSearchParams<{ subject?: string }>();
  const [subject, setSubject] = useState(params.subject ?? me.id);
  const [back, setBack] = useState("0");
  const month = monthRange(Number(back)).from.slice(0, 7);
  const report = useReport(subject, month);
  const alerts = useAlerts(subject);
  const tips = useTips(subject);
  const [feedback, setFeedback] = useState<FeedbackTarget | null>(null);

  return (
    <Screen title="Analyses" back>
      {(accounts.data?.length ?? 0) > 1 && <Chips value={subject} onChange={setSubject} options={accounts.data!.map((a) => ({ value: a.owner_id, label: a.own ? "Moi" : a.owner }))} />}
      <Chips value={back} onChange={setBack} options={[0, 1, 2].map((b) => ({ value: String(b), label: monthRange(b).label }))} />
      <Query query={report}>
        {(r) => r.no_data ? <Banner>Aucune opération enregistrée pour ce mois. CreDo n’invente pas de chiffres.</Banner> : (
          <>
            <Card>
              <Txt size={17} weight="bold">Rapport du mois{r.partial ? " (en cours)" : ""}</Txt>
              <Line label="Revenus" value={formatDT(r.income_millimes)} />
              <Line label="Dépenses" value={formatDT(r.expense_millimes)} />
              {r.family_sent_millimes > 0 && <Line label="Envoyé aux adolescents" value={formatDT(r.family_sent_millimes)} />}
              {r.saved_millimes !== 0 && <Line label="Mis de côté (net)" value={formatDT(r.saved_millimes)} />}
              <Line label="Différence" value={formatDT(r.net_millimes)} strong />
              {r.previous && <Mute style={{ marginTop: 8 }}>Mois précédent{r.previous_complete ? "" : " (incomplet)"} : {formatDT(r.previous.expense_millimes)} de dépenses.</Mute>}
            </Card>
            <Card>
              <Txt size={17} weight="bold">Par catégorie</Txt>
              {r.by_category.map((c) => (
                <View key={c.category}>
                  <Line label={CATEGORY[c.category] ?? c.category} value={formatDT(c.total_millimes)} />
                  <Bar percent={Math.round((c.total_millimes / Math.max(1, r.expense_millimes)) * 100)} label={CATEGORY[c.category] ?? c.category} />
                </View>
              ))}
              {r.by_category.length === 0 && <Mute>Aucune dépense ce mois.</Mute>}
              {r.top_recipients.length > 0 && <Txt weight="semi" style={{ marginTop: 10 }}>Principaux destinataires</Txt>}
              {r.top_recipients.map((t) => <Line key={t.name} label={t.name} value={formatDT(t.total_millimes)} />)}
            </Card>
            {r.trends.length > 0 && <Card><Txt size={17} weight="bold">Tendance</Txt><Trend rows={r.trends} /></Card>}
          </>
        )}
      </Query>
      <Budgets owner={subject} own={subject === me.id} />
      <SectionHeader title="À surveiller" />
      <Query query={alerts}>
        {(a) => (
          <Card>
            {a.unusual.map((u) => (
              <Pressable key={u.transaction_id} onPress={() => router.push(`/transaction/${u.transaction_id}`)} accessibilityRole="button" style={{ marginBottom: 8 }}>
                <Txt weight="semi">{u.title} · {formatDT(u.amount_millimes)}</Txt>
                <Mute>{UNUSUAL[u.kind]}{u.typical_millimes ? ` (habituellement ${formatDT(u.typical_millimes)})` : ""} · {formatDate(u.occurred_at)}</Mute>
              </Pressable>
            ))}
            {a.unusual.length === 0 && <Mute>Rien d’inhabituel sur 30 jours, selon une règle simple qui demande au moins 5 opérations antérieures.</Mute>}
            {a.recurring.length > 0 && <Txt weight="semi" style={{ marginTop: 8 }}>Dépenses qui reviennent</Txt>}
            {a.recurring.map((x) => <Line key={x.title} label={`${x.title} · ${x.months} mois`} value={formatDT(x.typical_millimes)} />)}
          </Card>
        )}
      </Query>
      <SectionHeader title="Conseils tirés de vos opérations" />
      <Query query={tips}>
        {(list) => (
          <>
            {list.map((t) => (
              <Card key={t.kind}>
                <Txt weight="bold">{t.title}</Txt>
                <Mute>{t.text}</Mute>
                <Pressable onPress={() => setFeedback({ kind: "recommendation", said: `${t.kind} : ${t.title}` })} accessibilityRole="button" hitSlop={8} style={{ marginTop: 6 }}>
                  <Mute size={11}>Pas utile ? Signaler</Mute>
                </Pressable>
              </Card>
            ))}
            {list.length === 0 && <Card><Mute>Pas encore de conseil.</Mute></Card>}
          </>
        )}
      </Query>
      <FeedbackSheet target={feedback} onClose={() => setFeedback(null)} />
    </Screen>
  );
}
