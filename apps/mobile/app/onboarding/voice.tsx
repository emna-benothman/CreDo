import React from "react";

import { useAdvance } from "@/features/onboarding/flow";
import { VoiceEnroll } from "@/features/voiceid/VoiceEnroll";
import { useSession } from "@/session/SessionContext";
import { Button, Mute, Screen } from "@/ui/components";

/** Part of sign-up: the assistant answers its owner's voice only, so the owner reads a few sentences first. */
export default function OnboardingVoice() {
  const advance = useAdvance();
  const { reload } = useSession();
  return (
    <Screen title="Votre voix">
      <Mute style={{ marginBottom: 10 }}>CreDo apprend à reconnaître votre voix pour ne répondre qu’à vous.</Mute>
      <VoiceEnroll onDone={() => { void reload(); advance("voice"); }}>
        {/* Only offered when this server cannot enrol voices at all: sign-up must never be blocked by that. */}
        <Button label="Continuer sans voix" variant="outline" onPress={() => advance("voice")} />
      </VoiceEnroll>
      <Mute center style={{ marginTop: 10 }}>Sans empreinte vocale, le micro de l’assistant reste fermé : vous pouvez toujours écrire. Vous pourrez la créer plus tard dans Mon compte → Ma voix.</Mute>
    </Screen>
  );
}
