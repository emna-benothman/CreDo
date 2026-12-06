import React from "react";

import { useAdvance } from "@/features/onboarding/flow";
import { ProfileForm } from "@/features/security/ProfileForm";
import { Mute, Screen } from "@/ui/components";

export default function OnboardingProfile() {
  const advance = useAdvance();
  return (
    <Screen title="Votre profil">
      <ProfileForm saveLabel="Continuer vers l’avatar" onSaved={() => advance("profile")} />
      <Mute center style={{ marginTop: 10 }}>Les écrans sont en français. L’assistant répond aussi en derja, en arabe et en anglais.</Mute>
    </Screen>
  );
}
