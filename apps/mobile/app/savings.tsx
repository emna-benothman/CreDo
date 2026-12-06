import * as Crypto from "expo-crypto";
import { useLocalSearchParams } from "expo-router";
import React, { useRef, useState } from "react";

import { api } from "@/api/client";
import { useAccounts, useAction, useGoals, useRefreshAll } from "@/api/queries";
import type { Goal } from "@/api/types";
import { Bar } from "@/features/planning/Bar";
import { amountError, formatDate, formatDT, parseAmount } from "@/lib/format";
import { useMe } from "@/session/SessionContext";
import { Button, Card, Chips, Empty, ErrorText, Field, Mute, Query, Row, Screen, Txt } from "@/ui/components";

function GoalCard({ goal, own }: { goal: Goal; own: boolean }) {
  const refresh = useRefreshAll();
  const key = useRef(Crypto.randomUUID());
  const [amount, setAmount] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const move = useAction(async (direction: "in" | "out") => {
    await api.post(`/savings/goals/${goal.id}/${direction}`, { amount_millimes: parseAmount(amount) }, { idempotencyKey: key.current });
    key.current = Crypto.randomUUID();
    setAmount("");
  });
  const close = useAction(() => api.post(`/savings/goals/${goal.id}/close`).then(() => refresh()));
  const go = (direction: "in" | "out") => {
    const bad = amountError(amount);
    setProblem(bad);
    if (!bad) move.mutate(direction);
  };
  return (
    <Card>
      <Row spread><Txt size={17} weight="bold">{goal.name}</Txt><Txt weight="heavy">{goal.percent} %</Txt></Row>
      <Bar percent={goal.percent} label={goal.name} />
      <Mute>{formatDT(goal.saved_millimes)} sur {formatDT(goal.target_millimes)}{goal.target_date ? ` · pour le ${formatDate(goal.target_date)}` : ""}</Mute>
      {goal.weekly_needed_millimes !== null && <Mute>Pour tenir la date : {formatDT(goal.weekly_needed_millimes)} par semaine.</Mute>}
      {own && (
        <>
          <Field label="Montant (DT)" value={amount} onChangeText={(v) => { setAmount(v); key.current = Crypto.randomUUID(); }} keyboardType="decimal-pad" error={problem} />
          <Row gap={8}>
            <Button label="Mettre de côté" small style={{ flex: 1 }} loading={move.isPending} onPress={() => go("in")} />
            <Button label="Reprendre" variant="outline" small style={{ flex: 1 }} onPress={() => go("out")} />
            <Button label="Fermer" variant="danger" small loading={close.isPending} onPress={() => close.mutate()} />
          </Row>
        </>
      )}
      <ErrorText error={move.error ?? close.error} />
    </Card>
  );
}

export default function Savings() {
  const me = useMe();
  const accounts = useAccounts();
  const params = useLocalSearchParams<{ owner?: string }>();
  const [owner, setOwner] = useState(params.owner ?? me.id);
  const goals = useGoals(owner);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const create = useAction(async () => {
    await api.post("/savings/goals", { name: name.trim(), target_millimes: parseAmount(target) });
    setName("");
    setTarget("");
  });

  return (
    <Screen title="Épargne" back>
      <Mute style={{ marginBottom: 8 }}>L’argent mis de côté reste le vôtre : il quitte seulement le solde à dépenser. Mettre de côté n’est pas compté comme une dépense.</Mute>
      {(accounts.data?.length ?? 0) > 1 && <Chips value={owner} onChange={setOwner} options={accounts.data!.map((a) => ({ value: a.owner_id, label: a.own ? "Moi" : a.owner }))} />}
      <Query query={goals}>
        {(data) => (
          <>
            {data.results.map((g) => <GoalCard key={g.id} goal={g} own={data.own} />)}
            {data.results.length === 0 && <Empty text="Aucun objectif pour le moment." />}
            {data.own && (
              <Card>
                <Txt size={17} weight="bold" style={{ marginBottom: 8 }}>Nouvel objectif</Txt>
                <Field label="Pour quoi ?" value={name} onChangeText={setName} maxLength={60} placeholder="Vélo" />
                <Field label="Montant visé (DT)" value={target} onChangeText={setTarget} keyboardType="decimal-pad" error={problem} />
                <ErrorText error={create.error} />
                <Button label="Créer l’objectif" loading={create.isPending} disabled={name.trim().length < 2}
                  onPress={() => { const bad = amountError(target); setProblem(bad); if (!bad) create.mutate(); }} />
              </Card>
            )}
          </>
        )}
      </Query>
    </Screen>
  );
}
