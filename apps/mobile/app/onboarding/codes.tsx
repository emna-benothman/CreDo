import React, { useState } from "react";

import { useAdvance } from "@/features/onboarding/flow";
import { useSession } from "@/session/SessionContext";
import { Banner, Button, Card, Screen, Toggle, Txt } from "@/ui/components";

export default function Codes() {
  const { recoveryCodes } = useSession();
  const advance = useAdvance();
  const [noted, setNoted] = useState(false);
  return (
    <Screen title="Codes de récupération">
      <Banner tone="warn">Notez-les maintenant : ils ne seront plus jamais affichés. Chacun sert une fois si vous perdez ce téléphone.</Banner>
      <Card>
        {recoveryCodes.map((code) => <Txt key={code} size={18} weight="bold" center style={{ paddingVertical: 4, letterSpacing: 1 }}>{code}</Txt>)}
      </Card>
      <Card>
        <Toggle label="Je les ai notés en lieu sûr" value={noted} onChange={setNoted} />
      </Card>
      <Button label="Continuer" disabled={!noted} onPress={() => advance("codes")} />
    </Screen>
  );
}
