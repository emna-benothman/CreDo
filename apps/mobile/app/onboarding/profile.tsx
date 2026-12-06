import { router } from "expo-router";
import React from "react";

import { ProfileForm } from "@/features/security/ProfileForm";
import { useSession } from "@/session/SessionContext";
import { Mute, Screen } from "@/ui/components";

export default function OnboardingProfile() {
  const { setOnboarding } = useSession();
  return (
    <Screen title="Votre profil">
      <ProfileForm saveLabel="Continuer vers l’avatar" onSaved={() => { setOnboarding("avatar"); router.replace("/onboarding/avatar"); }} />
      <Mute center style={{ marginTop: 10 }}>Les écrans sont en français. L’assistant répond aussi en derja, en arabe et en anglais.</Mute>
    </Screen>
  );
}
