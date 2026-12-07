import React, { useState } from "react";
import { View } from "react-native";

import { UI, stepsFor } from "@/features/tour/content";
import { useTour } from "@/features/tour/TourContext";
import { useMe } from "@/session/SessionContext";
import { Badge, Button, Card, Mute, Row, Screen, Sheet, Txt } from "@/ui/components";
import { Icon } from "@/ui/Icon";
import { useTheme } from "@/ui/theme";

/** « Découvrir CreDo » : le point d'entrée de la visite guidée et de la présentation jury. */
export default function Discover() {
  const tour = useTour();
  const me = useMe();
  const theme = useTheme();
  const [confirmRestart, setConfirmRestart] = useState(false);
  const { state } = tour;
  const steps = stepsFor(me.role === "teen" ? "teen" : "parent");
  const resume = tour.hasProgress && !state.finished && state.guidedIndex > 0;

  return (
    <Screen title={UI.screenTitle} back>
      <Mute style={{ marginBottom: 14 }}>{UI.intro}</Mute>

      <Card>
        <Row spread style={{ marginBottom: 4 }}>
          <Txt size={18} weight="bold">{UI.guidedTitle}</Txt>
          {state.finished && <Badge label={UI.chapterDone} tone="ok" />}
        </Row>
        <Mute style={{ marginBottom: 12 }}>{UI.guidedSubtitle}</Mute>
        <View style={{ gap: 10, marginBottom: 14 }}>
          {tour.chapters.map((c) => {
            const count = steps.filter((s) => s.chapter === c.id).length;
            const seen = state.visited.includes(c.id);
            return (
              <Row key={c.id} top gap={10}>
                <Icon name={seen ? "check" : "chev"} size={18} color={seen ? theme.ok : theme.mute} />
                <View style={{ flex: 1 }}>
                  <Txt weight="semi">{c.title}</Txt>
                  <Mute>{c.description} · {UI.chapterCount(count)}</Mute>
                </View>
              </Row>
            );
          })}
        </View>
        {resume && <Mute style={{ marginBottom: 8 }}>{UI.resumeAt(state.guidedIndex + 1, steps.length)}</Mute>}
        <Button label={resume ? UI.guidedResume : UI.guidedStart} icon="chev" onPress={() => tour.start("guided", !resume)} style={{ marginBottom: 8 }} />
        {tour.hasProgress && <Button label={UI.guidedRestart} variant="outline" onPress={() => setConfirmRestart(true)} />}
      </Card>

      <Card>
        <Txt size={18} weight="bold" style={{ marginBottom: 4 }}>{UI.juryTitle}</Txt>
        <Mute style={{ marginBottom: 12 }}>{UI.jurySubtitle}</Mute>
        <Button label={UI.juryStart} icon="clock" variant="soft" onPress={() => tour.start("jury")} />
      </Card>

      <Sheet visible={confirmRestart} title={UI.restartTitle} onClose={() => setConfirmRestart(false)}>
        <Mute style={{ marginBottom: 14 }}>{UI.restartBody}</Mute>
        <Button label={UI.restartConfirm} onPress={() => { setConfirmRestart(false); tour.start("guided", true); }} style={{ marginBottom: 8 }} />
        <Button label={UI.restartCancel} variant="outline" onPress={() => setConfirmRestart(false)} />
      </Sheet>
    </Screen>
  );
}
