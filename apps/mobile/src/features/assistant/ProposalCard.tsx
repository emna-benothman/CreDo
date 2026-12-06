import * as Crypto from "expo-crypto";
import React, { useRef, useState } from "react";
import QRCode from "react-native-qrcode-svg";

import { api, ApiError } from "@/api/client";
import type { ConfirmResult, Proposal } from "@/api/types";
import { formatAmount, formatDT, parseAmount } from "@/lib/format";
import { stepUp } from "@/security/stepup";
import { Banner, Button, Card, ErrorText, Field, Mute, Row, SummaryRows, Txt } from "@/ui/components";
import { brand, radius } from "@/ui/theme";

const WARNING: Record<Proposal["warnings"][number], string> = {
  needs_approval: "Dépasse les règles : la demande ira au parent, rien n’est débité maintenant.",
  outside_family: "Ce destinataire est hors de la famille.",
  large_amount: "Montant élevé : relisez-le attentivement.",
  dictated: "Commande dictée : vérifiez le montant et le destinataire.",
};

/**
 * What the assistant prepared. Nothing happens without the button below; parents also sign
 * with their device, exactly as with the ordinary screens.
 */
export function ProposalCard({ proposal: initial, onDone, onCancelled }: {
  proposal: Proposal; onDone: (result: ConfirmResult) => void; onCancelled: () => void;
}) {
  const [proposal, setProposal] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(initial.amount_millimes === null ? "" : formatAmount(initial.amount_millimes));
  const [retyped, setRetyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<ConfirmResult | null>(null);
  const [closed, setClosed] = useState(false);
  const key = useRef(Crypto.randomUUID());

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const confirm = () => run(async () => {
    if (proposal.requires_retype && parseAmount(retyped) !== proposal.amount_millimes) {
      throw new ApiError(0, "amount_mismatch", "Le montant retapé ne correspond pas. Corrigez-le ou modifiez la proposition.");
    }
    const stepup = proposal.stepup ? await stepUp(proposal.stepup.action, proposal.stepup.params) : undefined;
    const done = await api.post<ConfirmResult>(`/assistant/actions/${proposal.id}/confirm`,
      { stepup, retyped_millimes: proposal.requires_retype ? parseAmount(retyped) : undefined }, { idempotencyKey: key.current });
    setResult(done);
    onDone(done);
  });

  const revise = () => run(async () => {
    const value = parseAmount(amount);
    if (value === null) throw new ApiError(0, "validation_error", "Saisissez un montant valide, par exemple 12,500.");
    const next = await api.post<Proposal>(`/assistant/actions/${proposal.id}/revise`, { amount_millimes: value });
    key.current = Crypto.randomUUID();
    setProposal(next);
    setRetyped("");
    setEditing(false);
  });

  const cancel = () => run(async () => {
    await api.post(`/assistant/actions/${proposal.id}/cancel`);
    setClosed(true);
    onCancelled();
  });

  if (result) {
    return (
      <Card style={{ alignItems: "center", gap: 8 }}>
        <Txt weight="bold" center>{result.message.text}</Txt>
        {result.qr && (
          <>
            <QRCode value={result.qr.code} size={170} color={brand.navy} backgroundColor={brand.white} quietZone={10} />
            <Mute center>Demande de {formatDT(result.qr.amount_millimes)}, utilisable une fois.</Mute>
          </>
        )}
      </Card>
    );
  }
  if (closed) return <Card><Mute center>Proposition annulée. Rien n’a été fait.</Mute></Card>;

  return (
    <Card style={{ borderRadius: radius.card }}>
      <Txt size={16} weight="bold" style={{ marginBottom: 4 }}>À confirmer</Txt>
      <SummaryRows rows={proposal.rows} />
      {proposal.warnings.map((w) => <Banner key={w} tone="warn">{WARNING[w]}</Banner>)}
      {editing ? (
        <>
          <Field label="Nouveau montant (DT)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
          <Button label="Mettre à jour la proposition" variant="soft" onPress={() => void revise()} loading={busy} style={{ marginBottom: 8 }} />
        </>
      ) : (
        <>
          {proposal.requires_retype && (
            <Field label="Retapez le montant en dinars" value={retyped} onChangeText={setRetyped} keyboardType="decimal-pad"
              hint="Demandé quand une commande dictée n’a pas été corrigée." />
          )}
          <Button label={proposal.stepup ? "Confirmer sur cet appareil" : "Confirmer"} icon="check" onPress={() => void confirm()} loading={busy}
            disabled={proposal.requires_retype && !retyped} style={{ marginTop: 6, marginBottom: 8 }} />
        </>
      )}
      <ErrorText error={error} />
      <Row gap={8}>
        {proposal.editable_amount && <Button label={editing ? "Garder" : "Modifier"} variant="outline" small style={{ flex: 1 }} onPress={() => setEditing(!editing)} />}
        <Button label="Annuler" variant="danger" small style={{ flex: 1 }} onPress={() => void cancel()} />
      </Row>
    </Card>
  );
}
