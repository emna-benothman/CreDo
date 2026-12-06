import { router } from "expo-router";
import React from "react";

import { ProfileForm } from "@/features/security/ProfileForm";
import { Screen } from "@/ui/components";

export default function EditProfile() {
  return (
    <Screen title="Mes informations" back>
      <ProfileForm saveLabel="Enregistrer" onSaved={() => router.back()} />
    </Screen>
  );
}
