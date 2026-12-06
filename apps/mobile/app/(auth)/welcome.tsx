import { router } from "expo-router";
import React, { useState } from "react";
import { View } from "react-native";

import { useSession } from "@/session/SessionContext";
import { Button, Card, ErrorText, Field, Mute, Screen, Txt } from "@/ui/components";
import { Hero } from "@/ui/Hero";
import { Logo } from "@/ui/Logo";
import { brand } from "@/ui/theme";

export default function Welcome() {
  const { teenOnThisPhone, pinLogin } = useSession();
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function enter() {
    setBusy(true);
    setError(null);
    try {
      await pinLogin(pin);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <Screen bare>
      <Hero>
        <View style={{ paddingVertical: 26, gap: 14 }}>
          <Logo size={42} />
          <Txt size={28} weight="heavy" color={brand.white} style={{ letterSpacing: -0.8 }}>L’argent de la famille, clair et sous contrôle.</Txt>
          <Txt color="rgba(255,255,255,0.82)">Argent de poche, paiements par QR et validations du parent. Tout est fictif dans cette démonstration.</Txt>
        </View>
      </Hero>
      <View style={{ paddingHorizontal: 18, width: "100%", maxWidth: 520, alignSelf: "center" }}>
        {teenOnThisPhone && (
          <Card>
            <Txt size={17} weight="bold" style={{ marginBottom: 8 }}>Content de te revoir</Txt>
            <Field label="Ton code PIN" value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={6} />
            <ErrorText error={error} />
            <Button label="Entrer" onPress={() => void enter()} loading={busy} disabled={pin.length !== 6} />
          </Card>
        )}
        <Button label="Créer un compte parent" icon="plus" onPress={() => router.push("/register")} style={{ marginBottom: 10 }} />
        <Button label="J’ai déjà un compte parent" variant="outline" onPress={() => router.push("/login")} style={{ marginBottom: 10 }} />
        <Button label="Je suis ado : j’ai un code" icon="qr" variant="soft" onPress={() => router.push("/pair")} style={{ marginBottom: 18 }} />
        <Button label="Adresse du serveur" icon="gear" variant="outline" small onPress={() => router.push("/server")} />
        <Mute center style={{ marginTop: 14 }}>CreDo est un prototype. Aucune banque, aucun argent réel.</Mute>
      </View>
    </Screen>
  );
}
