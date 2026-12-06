import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import React, { useEffect, useState } from "react";
import { Platform, Share, View } from "react-native";
import QRCode from "react-native-qrcode-svg";

import { api } from "@/api/client";
import type { QrIssued, QrState } from "@/api/types";
import { amountError, formatDT, parseAmount } from "@/lib/format";
import { Banner, Button, Card, ErrorText, Field, Mute, Query, Row, Screen, Sheet, Txt } from "@/ui/components";
import { Mark } from "@/ui/Logo";
import { brand, radius } from "@/ui/theme";

export function QrCard({ code, size = 220 }: { code: string; size?: number }) {
  return (
    <View style={{ backgroundColor: brand.white, borderRadius: radius.card, padding: 18, alignSelf: "center", marginVertical: 14 }} accessible accessibilityLabel="QR code CreDo">
      <QRCode value={code} size={size} color={brand.navy} backgroundColor={brand.white} ecl="Q" />
      <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}>
        <View style={{ backgroundColor: brand.white, padding: 5, borderRadius: 14 }}><Mark size={size * 0.17} /></View>
      </View>
    </View>
  );
}

function share(text: string) {
  if (Platform.OS === "web") return void navigator.clipboard?.writeText(text);
  void Share.share({ message: `Code CreDo (démonstration) : ${text}` });
}

export default function Pay() {
  // A receive code is valid ten minutes; ask for a new one a little before that.
  const mine = useQuery({ queryKey: ["qr-me"], queryFn: () => api.get<QrIssued>("/qr/me"), refetchInterval: 9 * 60_000, staleTime: 8 * 60_000 });
  // A code works once: watch it, and show a new one as soon as it was scanned, paid or expired.
  const watched = useQuery({
    queryKey: ["qr-state", mine.data?.qr_id], enabled: !!mine.data, refetchInterval: 3000,
    queryFn: () => api.get<{ state: QrState }>(`/qr/${mine.data!.qr_id}/state`),
  });
  const state = watched.data?.state;
  useEffect(() => { if (state && state !== "waiting" && state !== "scanned") void mine.refetch(); }, [state]);
  const [asking, setAsking] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [request, setRequest] = useState<QrIssued | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    const invalid = amountError(amount);
    setProblem(invalid);
    if (invalid) return;
    setBusy(true);
    setError(null);
    try {
      setRequest(await api.post<QrIssued>("/qr/requests", { amount_millimes: parseAmount(amount), note }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const close = () => { setAsking(false); setRequest(null); setAmount(""); setNote(""); setError(null); setProblem(null); };

  return (
    <Screen title="Payer">
      <Card>
        <Txt size={19} weight="bold">Scanner pour payer ou transférer</Txt>
        <Mute style={{ marginTop: 6, marginBottom: 14 }}>Scannez le QR Code d’un commerçant de démonstration ou d’un proche.</Mute>
        <Button label="Scanner" icon="scan" onPress={() => router.push("/scan")} />
      </Card>
      <Card style={{ alignItems: "stretch" }}>
        <Txt size={19} weight="bold" center>Mon QR Code</Txt>
        <Mute center>Montrez-le à la personne qui vous envoie de l’argent. Il ne sert qu’une fois : dès qu’il est scanné et payé, un nouveau code apparaît.</Mute>
        <Query query={mine}>
          {(code) => (
            <>
              <QrCard code={code.code} />
              {state === "scanned" && <Banner tone="info">Scanné : la personne confirme le paiement…</Banner>}
              <Row gap={10} style={{ justifyContent: "center" }}>
                <Button label={Platform.OS === "web" ? "Copier" : "Partager"} icon="share" variant="soft" small style={{ flex: 1 }} onPress={() => share(code.code)} />
                <Button label="Demander" icon="plus" variant="soft" small style={{ flex: 1 }} onPress={() => setAsking(true)} />
              </Row>
            </>
          )}
        </Query>
      </Card>
      <Sheet visible={asking} title="Demande de paiement" onClose={close}>
        {request ? (
          <>
            <Txt size={30} weight="heavy" center>{formatDT(request.amount_millimes!)}</Txt>
            <Mute center>{request.note || "Demande de paiement"} · utilisable une seule fois pendant 24 h</Mute>
            <QrCard code={request.code} size={200} />
            <Txt size={11} center style={{ marginBottom: 10 }}>{request.code}</Txt>
            <Button label={Platform.OS === "web" ? "Copier le code" : "Partager"} icon="share" onPress={() => share(request.code)} />
          </>
        ) : (
          <>
            <Field label="Montant demandé (DT)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="12,500" error={problem} />
            <Field label="Motif (facultatif)" value={note} onChangeText={setNote} maxLength={140} />
            <ErrorText error={error} />
            <Button label="Créer le QR code" icon="qr" onPress={() => void create()} loading={busy} />
          </>
        )}
      </Sheet>
    </Screen>
  );
}
