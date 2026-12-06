import React from "react";
import { View } from "react-native";
import QRCode from "react-native-qrcode-svg";

import { Card, Mute, Txt } from "@/ui/components";
import { brand, radius } from "@/ui/theme";

export function PairingCard({ name, code }: { name: string; code: string }) {
  return (
    <Card style={{ alignItems: "center", gap: 8 }}>
      <Txt size={17} weight="bold">Associer le téléphone de {name}</Txt>
      <Mute center>Sur son téléphone : « Je suis ado », puis scanner ou saisir ce code. Valable 10 minutes, une seule fois.</Mute>
      <View style={{ backgroundColor: brand.white, padding: 14, borderRadius: radius.item }}>
        <QRCode value={`credo://pair/1/${code}`} size={170} color={brand.navy} backgroundColor={brand.white} />
      </View>
      <Txt size={30} weight="heavy" style={{ letterSpacing: 3 }}>{code}</Txt>
    </Card>
  );
}
