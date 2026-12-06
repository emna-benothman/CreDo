import * as Crypto from "expo-crypto";
import { router } from "expo-router";
import React, { useRef, useState } from "react";

import { api } from "@/api/client";
import { useApprovals, useFamily, useRefreshAll } from "@/api/queries";
import { AvatarDot } from "@/features/avatar/AvatarDot";
import { ApprovalCard } from "@/features/family/ApprovalCard";
import { amountError, formatDT, parseAmount } from "@/lib/format";
import { useMe } from "@/session/SessionContext";
import { Badge, Banner, Button, Card, Empty, ErrorText, Field, ListItem, Mute, Query, Screen, SectionHeader, Txt } from "@/ui/components";

function MoneyRequest() {
  const refresh = useRefreshAll();
  const key = useRef(Crypto.randomUUID());
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function submit() {
    const invalid = amountError(amount) ?? ((parseAmount(amount) ?? 0) > 500_000 ? "Maximum 500 DT par demande." : null);
    setProblem(invalid);
    if (invalid) return;
    setBusy(true);
    setError(null);
    setSent(false);
    try {
      await api.post("/approvals", { amount_millimes: parseAmount(amount), note }, { idempotencyKey: key.current });
      key.current = Crypto.randomUUID();
      setAmount("");
      setNote("");
      setSent(true);
      void refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Txt size={17} weight="bold" style={{ marginBottom: 8 }}>Demander de l’argent</Txt>
      <Field label="Montant (DT)" value={amount} onChangeText={(v) => { setAmount(v); key.current = Crypto.randomUUID(); }} keyboardType="decimal-pad" placeholder="10,000" error={problem} />
      <Field label="Pour quoi ? (facultatif)" value={note} onChangeText={(v) => { setNote(v); key.current = Crypto.randomUUID(); }} maxLength={140} placeholder="Sortie scolaire" />
      <ErrorText error={error} />
      {sent && <Banner tone="ok">Demande envoyée à ton parent.</Banner>}
      <Button label="Envoyer la demande" icon="send" onPress={() => void submit()} loading={busy} />
    </Card>
  );
}

export default function FamilyTab() {
  const me = useMe();
  const parent = me.role === "parent";
  const family = useFamily();
  const approvals = useApprovals();
  const refresh = useRefreshAll();

  return (
    <Screen title={parent ? "Ma famille" : "Mes demandes"} onRefresh={() => void refresh()}>
      {!parent && <MoneyRequest />}
      {parent && (
        <Query query={family}>
          {(data) => (
            <>
              <Mute style={{ marginBottom: 10 }}>{data.name}</Mute>
              {data.members.filter((m) => m.role === "teen").map((teen) => (
                <ListItem key={teen.id} left={<AvatarDot name={teen.display_name} appearance={teen.avatar} />}
                  title={`${teen.display_name} · ${teen.age} ans`}
                  subtitle={`${formatDT(teen.balance_millimes ?? 0)} · ${teen.paired ? "téléphone associé" : "pas encore associé"}`}
                  right={teen.rules?.spending_frozen ? <Badge label="Gelé" tone="err" /> : undefined}
                  onPress={() => router.push(`/child/${teen.id}`)} />
              ))}
              <Button label="Ajouter un adolescent" icon="plus" variant="soft" onPress={() => router.push("/add-child")} style={{ marginBottom: 10 }} />
            </>
          )}
        </Query>
      )}
      <SectionHeader title={parent ? "Demandes" : "Historique des demandes"} />
      <Query query={approvals}>
        {(list) => (list.length ? <>{list.map((a) => <ApprovalCard key={a.id} item={a} />)}</> : <Empty text="Aucune demande." />)}
      </Query>
    </Screen>
  );
}
