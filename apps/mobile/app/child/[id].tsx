import { router, useLocalSearchParams } from "expo-router";
import React, { useState } from "react";

import { api } from "@/api/client";
import { useAction, useAllowance, useFamily, useRefreshAll } from "@/api/queries";
import type { Member } from "@/api/types";
import { AvatarDot } from "@/features/avatar/AvatarDot";
import { PairingCard } from "@/features/family/PairingCard";
import { CATEGORY, FREQUENCY, RESTRICTABLE } from "@/features/wallet/labels";
import { SpendingChart } from "@/features/wallet/SpendingChart";
import { amountError, formatAmount, formatDate, formatDT, parseAmount } from "@/lib/format";
import { stepUp } from "@/security/stepup";
import { Banner, Button, Card, Chips, ErrorText, Field, Mute, Query, Row, Screen, Toggle, Txt } from "@/ui/components";
import { ConfirmSheet } from "@/ui/ConfirmSheet";

function limit(text: string): number | null {
  return /^0([.,]0{0,3})?$/.test(text.trim()) ? 0 : parseAmount(text);
}

const today = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function Allowance({ teen }: { teen: Member }) {
  const refresh = useRefreshAll();
  const query = useAllowance(teen.id);
  const [amount, setAmount] = useState("");
  const [frequency, setFrequency] = useState<keyof typeof FREQUENCY>("weekly");
  const [start, setStart] = useState("0");
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const stop = useAction(() => api.delete(`/family/children/${teen.id}/allowance`));
  const first = today(Number(start));
  return (
    <Card>
      <Txt size={17} weight="bold" style={{ marginBottom: 6 }}>Argent de poche automatique</Txt>
      <Query query={query}>
        {(data) => (
          <>
            <Mute>{data.schedule ? `${formatDT(data.schedule.amount_millimes)} ${FREQUENCY[data.schedule.frequency]} · prochain : ${formatDate(data.schedule.next_date)}` : "Aucun versement programmé."}</Mute>
            {data.history.failed.slice(0, 2).map((f) => <Banner key={f.due_date} tone="warn">Non versé le {formatDate(f.due_date)} : solde insuffisant.</Banner>)}
            {data.schedule && <Button label="Arrêter les versements" variant="outline" small loading={stop.isPending} onPress={() => stop.mutate()} style={{ marginVertical: 8 }} />}
          </>
        )}
      </Query>
      <Field label="Montant (DT)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="10,000" error={problem} />
      <Chips value={frequency} onChange={setFrequency} options={[{ value: "daily", label: "Chaque jour" }, { value: "weekly", label: "Chaque semaine" }, { value: "monthly", label: "Chaque mois" }]} />
      <Chips value={start} onChange={setStart} options={[{ value: "0", label: "Dès aujourd’hui" }, { value: "1", label: "Dès demain" }, { value: "7", label: "Dans 7 jours" }]} />
      <ErrorText error={stop.error} />
      <Button label="Programmer" variant="soft" onPress={() => { const bad = amountError(amount); setProblem(bad); if (!bad) setConfirming(true); }} />
      <ConfirmSheet visible={confirming} title="Argent de poche" onClose={() => setConfirming(false)}
        rows={[["Adolescent", teen.display_name], ["Montant", formatDT(parseAmount(amount) ?? 0)], ["Fréquence", FREQUENCY[frequency]], ["Premier versement", formatDate(first)]]}
        onConfirm={async () => {
          const body = { amount_millimes: parseAmount(amount)!, frequency, first_date: first };
          await api.put(`/family/children/${teen.id}/allowance`, { ...body, stepup: await stepUp("allowance.set", { teen_id: teen.id, ...body }) });
          setAmount("");
          setConfirming(false);
          void refresh();
        }} />
    </Card>
  );
}

function Rename({ teen }: { teen: Member }) {
  const [name, setName] = useState(teen.display_name);
  const save = useAction(() => api.patch(`/family/children/${teen.id}`, { display_name: name.trim() }));
  return (
    <Card style={{ marginTop: 14 }}>
      <Field label="Prénom" value={name} onChangeText={setName} maxLength={60} />
      <ErrorText error={save.error} />
      <Button label="Renommer" variant="outline" small loading={save.isPending} disabled={name.trim().length < 2 || name.trim() === teen.display_name} onPress={() => save.mutate()} />
    </Card>
  );
}

function Detail({ teen }: { teen: Member }) {
  const refresh = useRefreshAll();
  const rules = teen.rules!;
  const [perPayment, setPerPayment] = useState(formatAmount(rules.per_payment_max_millimes));
  const [daily, setDaily] = useState(formatAmount(rules.daily_max_millimes));
  const [problem, setProblem] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"rules" | "unfreeze" | "remove" | null>(null);
  const [blocked, setBlocked] = useState<string[]>(rules.blocked_categories);
  const [pairing, setPairing] = useState<string | null>(null);
  const freeze = useAction(() => api.post(`/family/children/${teen.id}/freeze`));
  const newCode = useAction(async () => setPairing((await api.post<{ pairing_code: string }>(`/family/children/${teen.id}/pairing-code`)).pairing_code));

  return (
    <>
      <Card style={{ alignItems: "center", gap: 6 }}>
        <AvatarDot name={teen.display_name} appearance={teen.avatar} size={76} />
        <Txt size={20} weight="bold">{teen.display_name}</Txt>
        <Txt size={30} weight="heavy">{formatDT(teen.balance_millimes ?? 0)}</Txt>
        <Mute>Dépensé aujourd’hui : {formatDT(rules.spent_today_millimes)}</Mute>
      </Card>
      <Row gap={10} style={{ marginBottom: 14 }}>
        <Button label="Envoyer" icon="send" style={{ flex: 1 }} onPress={() => router.push({ pathname: "/send", params: { to: teen.id } })} />
        {rules.spending_frozen
          ? <Button label="Réactiver" icon="check" variant="soft" style={{ flex: 1 }} onPress={() => setConfirm("unfreeze")} />
          : <Button label="Geler" icon="snow" variant="danger" style={{ flex: 1 }} loading={freeze.isPending} onPress={() => freeze.mutate()} />}
      </Row>
      <ErrorText error={freeze.error ?? newCode.error} />
      {rules.spending_frozen && <Banner tone="err">Dépenses gelées : aucun paiement possible, même déjà demandé.</Banner>}
      <Card>
        <Txt size={17} weight="bold" style={{ marginBottom: 8 }}>Limites sans demander</Txt>
        <Field label="Maximum par paiement (DT)" value={perPayment} onChangeText={setPerPayment} keyboardType="decimal-pad" />
        <Field label="Maximum par jour (DT)" value={daily} onChangeText={setDaily} keyboardType="decimal-pad" error={problem} hint="Au-delà, le paiement attend votre validation." />
        <Txt size={13} weight="semi" style={{ marginBottom: 4 }}>Catégories bloquées</Txt>
        {RESTRICTABLE.map((c) => (
          <Toggle key={c} label={CATEGORY[c]} value={blocked.includes(c)} onChange={(on) => setBlocked(on ? [...blocked, c] : blocked.filter((x) => x !== c))} />
        ))}
        <Button label="Enregistrer les limites" variant="soft" onPress={() => {
          const bad = limit(perPayment) === null || limit(daily) === null;
          setProblem(bad ? "Montants invalides." : null);
          if (!bad) setConfirm("rules");
        }} />
      </Card>
      <Allowance teen={teen} />
      <Row gap={8} style={{ marginBottom: 14 }}>
        <Button label="Épargne" variant="soft" small style={{ flex: 1 }} onPress={() => router.push({ pathname: "/savings", params: { owner: teen.id } })} />
        <Button label="Analyses" variant="soft" small style={{ flex: 1 }} onPress={() => router.push({ pathname: "/insights", params: { subject: teen.id } })} />
        <Button label="Ses règles" variant="soft" small style={{ flex: 1 }} onPress={() => router.push({ pathname: "/rules", params: { teen: teen.id } })} />
      </Row>
      <SpendingChart subject={teen.id} title="Dépenses" />
      {pairing ? <PairingCard name={teen.display_name} code={pairing} /> : (
        <Button label={teen.paired ? "Associer un autre téléphone" : "Associer son téléphone"} icon="qr" variant="outline" loading={newCode.isPending} onPress={() => newCode.mutate()} />
      )}
      <Rename teen={teen} />
      <Button label="Fermer ce compte adolescent" variant="danger" onPress={() => setConfirm("remove")} />
      <ConfirmSheet visible={confirm === "remove"} title="Fermer le compte" confirmLabel="Fermer définitivement" onClose={() => setConfirm(null)}
        rows={[["Adolescent", teen.display_name], ["Solde et épargne", "reviennent sur votre compte"], ["Ses téléphones", "déconnectés"]]}
        onConfirm={async () => {
          await api.post(`/family/children/${teen.id}/remove`, { stepup: await stepUp("child.remove", { teen_id: teen.id }) });
          setConfirm(null);
          void refresh();
          router.dismissTo("/family");
        }} />
      <ConfirmSheet visible={confirm === "rules"} title="Nouvelles limites" rows={[["Adolescent", teen.display_name], ["Par paiement", formatDT(limit(perPayment) ?? 0)], ["Par jour", formatDT(limit(daily) ?? 0)], ["Bloqué", blocked.map((c) => CATEGORY[c]).join(", ") || "rien"]]} onClose={() => setConfirm(null)}
        onConfirm={async () => {
          const body = { per_payment_max_millimes: limit(perPayment)!, daily_max_millimes: limit(daily)!, version: rules.version, blocked_categories: [...blocked].sort() };
          const stepup = await stepUp("rules.update", { teen_id: teen.id, ...body });
          await api.put(`/family/children/${teen.id}/rules`, { ...body, stepup });
          setConfirm(null);
          void refresh();
        }} />
      <ConfirmSheet visible={confirm === "unfreeze"} title="Réactiver les dépenses" rows={[["Adolescent", teen.display_name]]} onClose={() => setConfirm(null)}
        onConfirm={async () => {
          await api.post(`/family/children/${teen.id}/unfreeze`, { stepup: await stepUp("rules.unfreeze", { teen_id: teen.id }) });
          setConfirm(null);
          void refresh();
        }} />
    </>
  );
}

export default function Child() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const family = useFamily();
  return (
    <Screen title="Adolescent" back>
      <Query query={family}>
        {(data) => {
          const teen = data.members.find((m) => m.id === id && m.rules);
          return teen ? <Detail key={`${teen.id}-${teen.rules!.version}`} teen={teen} /> : <Banner tone="err">Introuvable.</Banner>;
        }}
      </Query>
    </Screen>
  );
}
