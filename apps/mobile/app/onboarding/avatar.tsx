import React from "react";

import { AvatarEditor } from "@/features/avatar/AvatarEditor";
import { useSession } from "@/session/SessionContext";
import { Button, Mute, Screen } from "@/ui/components";

export default function OnboardingAvatar() {
  const { setOnboarding } = useSession();
  return (
    <Screen title="Votre avatar">
      <Mute style={{ marginBottom: 10 }}>Il vous représente dans CreDo. Il ne sert jamais à prouver votre identité.</Mute>
      <AvatarEditor saveLabel="Enregistrer et entrer" onSaved={() => setOnboarding(null)} />
      <Button label="Plus tard" variant="outline" onPress={() => setOnboarding(null)} style={{ marginTop: 10 }} />
    </Screen>
  );
}
