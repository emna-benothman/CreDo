import React from "react";

import { AvatarEditor } from "@/features/avatar/AvatarEditor";
import { useAdvance } from "@/features/onboarding/flow";
import { Button, Mute, Screen } from "@/ui/components";

export default function OnboardingAvatar() {
  const advance = useAdvance();
  return (
    <Screen title="Votre avatar">
      <Mute style={{ marginBottom: 10 }}>Il vous représente dans CreDo. Il ne sert jamais à prouver votre identité.</Mute>
      <AvatarEditor saveLabel="Enregistrer et entrer" onSaved={() => advance("avatar")} />
      <Button label="Plus tard" variant="outline" onPress={() => advance("avatar")} style={{ marginTop: 10 }} />
    </Screen>
  );
}
