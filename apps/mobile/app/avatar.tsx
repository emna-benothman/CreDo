import { router } from "expo-router";
import React from "react";

import { AvatarEditor } from "@/features/avatar/AvatarEditor";
import { Screen } from "@/ui/components";

export default function Avatar() {
  return (
    <Screen title="Mon avatar" back>
      <AvatarEditor allowMirror saveLabel="Enregistrer" onSaved={() => router.dismissTo("/home")} />
    </Screen>
  );
}
