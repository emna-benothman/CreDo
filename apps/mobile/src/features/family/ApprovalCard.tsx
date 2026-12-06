import React, { useState } from "react";

import { api } from "@/api/client";
import { useAction, useRefreshAll } from "@/api/queries";
import type { Approval } from "@/api/types";
import { APPROVAL_STATUS, reasonText } from "@/features/wallet/labels";
import { formatDateTime, formatDT } from "@/lib/format";
import { stepUp } from "@/security/stepup";
import { useMe } from "@/session/SessionContext";
import { Badge, Button, Card, ErrorText, Mute, Row, Txt } from "@/ui/components";
import { ConfirmSheet } from "@/ui/ConfirmSheet";

const KIND = { payment: "Paiement", transfer: "Transfert", bill: "Facture", money_request: "Demande d’argent" };

export function ApprovalCard({ item }: { item: Approval }) {
  const me = useMe();
  const refresh = useRefreshAll();
  const [open, setOpen] = useState(false);
  const reject = useAction(() => api.post(`/approvals/${item.id}/reject`));
  const cancel = useAction(() => api.post(`/approvals/${item.id}/cancel`));
  const status = APPROVAL_STATUS[item.status];
  const pending = item.status === "pending";
  const rows: [string, string][] = [["Adolescent", item.teen], ["Type", KIND[item.kind]], ["Pour", item.label], ["Montant", formatDT(item.amount_millimes)]];
  if (item.note) rows.push(["Note", item.note]);
  if (item.reasons.length) rows.push(["Raison", reasonText(item.reasons)]);

  return (
    <Card>
      <Row spread>
        <Txt weight="bold" style={{ flex: 1 }}>{me.role === "parent" ? `${item.teen} · ` : ""}{item.label}</Txt>
        <Txt weight="heavy">{formatDT(item.amount_millimes)}</Txt>
      </Row>
      <Mute>{KIND[item.kind]} · {formatDateTime(item.created_at)}{item.note ? ` · « ${item.note} »` : ""}</Mute>
      {item.reasons.length > 0 && <Mute>Motif : {reasonText(item.reasons)}</Mute>}
      <Row spread style={{ marginTop: 10 }}>
        <Badge label={status.label} tone={status.tone} />
        {pending && me.role === "parent" && (
          <Row gap={8}>
            <Button label="Refuser" variant="danger" small loading={reject.isPending} onPress={() => reject.mutate()} />
            <Button label="Valider" small onPress={() => setOpen(true)} />
          </Row>
        )}
        {pending && me.role === "teen" && <Button label="Annuler" variant="outline" small loading={cancel.isPending} onPress={() => cancel.mutate()} />}
      </Row>
      <ErrorText error={reject.error ?? cancel.error} />
      <ConfirmSheet visible={open} title="Valider la demande" rows={rows} confirmLabel="Valider sur cet appareil" onClose={() => setOpen(false)}
        onConfirm={async (key) => {
          const stepup = await stepUp("approval.approve", { approval_id: item.id });
          await api.post(`/approvals/${item.id}/approve`, { stepup }, { idempotencyKey: key });
          setOpen(false);
          void refresh();
        }} />
    </Card>
  );
}
