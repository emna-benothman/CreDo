import React from "react";

import { ServerForm } from "@/features/security/ServerForm";
import { Mute, Screen } from "@/ui/components";

export default function Server() {
  return (
    <Screen title="Serveur" back>
      <ServerForm />
      <Mute>Sur le même Wi-Fi : l’adresse de l’ordinateur, port 8000. Ailleurs : l’URL HTTPS du tunnel.</Mute>
    </Screen>
  );
}
