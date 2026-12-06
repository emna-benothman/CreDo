import { router } from "expo-router";
import React from "react";

import { useAdvance } from "@/features/onboarding/flow";
import { useMe, useSession } from "@/session/SessionContext";
import { Banner, Button, Mute, Screen } from "@/ui/components";

const COUNT: Record<string, string> = { one_child: "un enfant", two_children: "deux enfants", three_plus: "trois enfants ou plus" };

/** Asked for by the questionnaire's household answer. Adding a child is a signed action, done in its own screen. */
export default function OnboardingChild() {
  const me = useMe();
  const { setOnboarding } = useSession();
  const advance = useAdvance();
  return (
    <Screen title="Vos enfants">
      <Banner>Vous avez indiqué utiliser CreDo avec {COUNT[me.onboarding?.household ?? ""] ?? "vos enfants"}. Chacun a son propre téléphone, associé au vôtre avec un code.</Banner>
      <Mute style={{ marginBottom: 14 }}>Vous fixerez ensuite l’argent de poche, les limites et ce qu’il faut valider. De 13 à 17 ans ; le visage d’un mineur n’est jamais analysé.</Mute>
      <Button label="Ajouter un enfant maintenant" onPress={() => { setOnboarding(null); setTimeout(() => router.push("/add-child"), 150); }} />
      <Button label="Plus tard" variant="outline" onPress={() => advance("child")} style={{ marginTop: 10 }} />
    </Screen>
  );
}
