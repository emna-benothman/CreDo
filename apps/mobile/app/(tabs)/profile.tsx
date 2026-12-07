import { router } from "expo-router";
import React, { useState } from "react";
import { View } from "react-native";

import { AvatarDot } from "@/features/avatar/AvatarDot";
import { UI } from "@/features/tour/content";
import { useMe, useSession } from "@/session/SessionContext";
import { Badge, Button, Card, Chips, ErrorText, ListItem, Mute, Row, Screen, Txt } from "@/ui/components";
import { ThemeChoice, useThemeChoice } from "@/ui/theme";

export default function Profile() {
  const me = useMe();
  const { logout } = useSession();
  const { choice, setChoice } = useThemeChoice();
  const [error, setError] = useState<unknown>(null);
  const parent = me.role === "parent";
  const steps = [me.avatar?.saved, !!me.governorate, true];
  const done = Math.round((steps.filter(Boolean).length / steps.length) * 100);

  return (
    <Screen title="Mon compte">
      <Card style={{ alignItems: "center", gap: 6 }}>
        <AvatarDot name={me.display_name} appearance={me.avatar} size={92} />
        <Txt size={20} weight="bold">{me.display_name}</Txt>
        <Mute>{me.login ?? `${me.age} ans`}{me.family ? ` · ${me.family.name}` : ""}</Mute>
        <Row gap={8}><Badge label={parent ? "Parent" : "Adolescent"} /><Badge label="Compte de démonstration" tone="warn" /></Row>
      </Card>
      {done < 100 && (
        <Card>
          <Row spread><Txt size={17} weight="bold">Votre profil</Txt><Txt size={18} weight="heavy">{done} %</Txt></Row>
          <Mute>{!me.avatar?.saved ? "Créez votre avatar." : "Ajoutez votre gouvernorat."}</Mute>
          <Button label="Compléter" variant="soft" small style={{ marginTop: 8 }} onPress={() => router.push(me.avatar?.saved ? "/edit-profile" : "/avatar")} />
        </Card>
      )}
      <ListItem icon="help" title={UI.entry} subtitle={UI.entrySubtitle} onPress={() => router.push("/discover")} />
      <ListItem icon="user" title="Mes informations" subtitle="Prénom, langue, gouvernorat" onPress={() => router.push("/edit-profile")} />
      <ListItem icon="face" title="Mon avatar" subtitle="Apparence et voix" onPress={() => router.push("/avatar")} />
      <ListItem icon="shield" title="Sécurité" subtitle={parent ? "Appareils, sessions, demandes d’accès" : "Mes appareils et sessions"} onPress={() => router.push("/security")} />
      {parent && <ListItem icon="eye" title="Vérification du visage" subtitle="Expérimental · avec votre consentement" onPress={() => router.push("/face")} />}
      <ListItem icon="mic" title="Ma voix" subtitle="L’assistant ne répond qu’à votre voix" onPress={() => router.push("/voice-id")} />
      <ListItem icon="doc" title="Consentements" subtitle="Caméra et analyse du visage" onPress={() => router.push("/consents")} />
      <ListItem icon="bell" title="Notifications" onPress={() => router.push("/notifications")} />
      <ListItem icon="gear" title="Serveur" subtitle="Adresse du backend" onPress={() => router.push("/server")} />
      <View style={{ marginTop: 8, marginBottom: 12 }}>
        <Txt size={13} weight="semi">Apparence</Txt>
        <Chips<ThemeChoice> value={choice} onChange={setChoice} options={[{ value: "system", label: "Système" }, { value: "light", label: "Clair" }, { value: "dark", label: "Sombre" }]} />
      </View>
      <ErrorText error={error} />
      <Button label="Me déconnecter" icon="out" variant="outline" onPress={() => void logout().catch(setError)} />
      <Mute center style={{ marginTop: 12 }}>CreDo – prototype éducatif. Aucune opération réelle.</Mute>
    </Screen>
  );
}
