import { router } from "expo-router";
import React, { useCallback, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { api } from "@/api/client";
import { useCatalog, useRefreshAll } from "@/api/queries";
import type { Appearance, FaceStatus } from "@/api/types";
import { useAvatarSpeech } from "@/features/assistant/useAvatarSpeech";
import { FaceCamera } from "@/features/face/FaceCamera";
import { useMe, useSession } from "@/session/SessionContext";
import { Banner, Button, Card, Chips, ErrorText, Mute, Query, Row, Sheet, Txt } from "@/ui/components";
import { useTheme } from "@/ui/theme";

import { AvatarStage } from "./AvatarStage";
import { stageAppearance, StageEvent, StageHandle } from "./stageTypes";
import { useSnapshot } from "./useSnapshot";

const ROWS = [["skin", "Peau"], ["hair", "Cheveux"], ["eyes", "Yeux"], ["outfit", "Tenue"]] as const;
const GLASSES: Record<string, string> = { none: "Sans lunettes", round: "Rondes", square: "Carrées" };

/** Manual customisation. This is "your avatar", never presented as your likeness. */
/** The preview speaks with the phone's own voice: the CreDo voice service is for the assistant. */
const GREETING = {
  fr: "Bonjour {name} ! Voici mon apparence.", en: "Hello {name}! This is how I look.",
  ar: "مرحبا {name}! هذا هو مظهري.", aeb: "عسلامة {name}! هذا شكلي.",
} as const;

export function AvatarEditor({ saveLabel, onSaved, allowMirror = false }: { saveLabel: string; onSaved: () => void; allowMirror?: boolean }) {
  const me = useMe();
  const theme = useTheme();
  const { reload } = useSession();
  const refresh = useRefreshAll();
  const catalog = useCatalog();
  const stage = useRef<StageHandle>(null);
  const leaving = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function leave() {
    if (!leaving.current) return;
    leaving.current = false;
    if (timer.current) clearTimeout(timer.current);
    setTimeout(() => { void reload().then(() => { void refresh(); onSaved(); }); }, 400);
  }
  const [look, setLook] = useState<Appearance>(me.avatar!);
  const [saving, setSaving] = useState(false);
  const [mirroring, setMirroring] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const voice = useAvatarSpeech(stage);
  const snapshot = useSnapshot(stage, me.avatar, () => { void reload(); void refresh(); });
  const [pending, setPending] = useState(false);
  const onStageEvent = useCallback((event: StageEvent) => {
    voice.onStageEvent(event);
    snapshot.onEvent(event);
    // After saving, leave only once the picture has been taken.
    if (event.type === "snapshot" && leaving.current) leave();
  }, [voice.onStageEvent, snapshot.onEvent]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const appearance = stageAppearance(look);
      await api.put("/avatar", appearance);
      voice.stop();
      leaving.current = true;
      setPending(true);
      snapshot.take();
      // The picture is a bonus: never hold the user if the 3D view cannot make one.
      timer.current = setTimeout(leave, 3500);
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  }

  async function openMirror() {
    setError(null);
    setNote(null);
    try {
      const status = await api.get<FaceStatus>("/face");
      if (!status.consent) return router.push("/face");
      setMirroring(true);
    } catch (e) {
      setError(e);
    }
  }

  async function mirror(image: string) {
    const result = await api.post<{ face_found: boolean; blendshapes?: Record<string, number> }>("/face/expression", { image }, { timeoutMs: 60_000 });
    if (!result.face_found) return setNote("Aucun visage net détecté. Réessayez avec plus de lumière.");
    setMirroring(false);
    stage.current?.post({ type: "expression", blendshapes: result.blendshapes! });
  }

  return (
    <View>
      <AvatarStage ref={stage} appearance={look} height={300} onEvent={onStageEvent} />
      {voice.note && <Mute style={{ marginTop: 6 }}>{voice.note}</Mute>}
      <Row gap={8} style={{ marginVertical: 12 }}>
        {voice.phase === "idle"
          ? <Button label="Écoutez-moi" icon="help" variant="soft" small onPress={() => voice.speakWithSystemVoice(GREETING[me.language ?? "fr"].replace("{name}", me.display_name))} style={{ flex: 1 }} />
          : <Button label="Silence" icon="x" variant="outline" small onPress={voice.stop} style={{ flex: 1 }} />}
        {allowMirror && me.role === "parent" && <Button label="Imiter" icon="face" variant="soft" small onPress={() => void openMirror()} style={{ flex: 1 }} />}
      </Row>
      <Query query={catalog}>
        {(options) => (
          <Card>
            {ROWS.map(([key, label]) => (
              <View key={key} style={{ marginBottom: 12 }}>
                <Txt size={13} weight="semi" style={{ marginBottom: 7 }}>{label}</Txt>
                <Row gap={10} wrap>
                  {options[key].map((choice, index) => {
                    const on = look[key] === choice.id;
                    return (
                      <Pressable key={choice.id} onPress={() => setLook({ ...look, [key]: choice.id })} accessibilityRole="button"
                        accessibilityLabel={`${label} ${index + 1}`} accessibilityState={{ selected: on }}
                        style={{ width: 40, height: 40, borderRadius: 20, padding: 3, borderWidth: 2.5, borderColor: on ? theme.accent : "transparent" }}>
                        <View style={{ flex: 1, borderRadius: 20, backgroundColor: choice.color, borderWidth: 1, borderColor: theme.border }} />
                      </Pressable>
                    );
                  })}
                </Row>
              </View>
            ))}
            <Chips value={look.glasses} onChange={(glasses) => setLook({ ...look, glasses })} options={options.glasses.map((g) => ({ value: g, label: GLASSES[g] ?? g }))} />
            <Mute style={{ marginTop: 6 }}>Les teintes modifient le modèle de base. La création à partir d’un selfie n’est pas disponible dans cette version.</Mute>
          </Card>
        )}
      </Query>
      <ErrorText error={error} />
      <Button label={saveLabel} onPress={() => void save()} loading={saving || pending} />
      <Sheet visible={mirroring} title="Imiter mon expression" onClose={() => setMirroring(false)}>
        <Mute style={{ marginBottom: 10 }}>Une photo est analysée par le serveur pour mesurer les mouvements du visage, puis oubliée. Aucune émotion ni identité n’en est déduite.</Mute>
        {note && <Banner tone="warn">{note}</Banner>}
        <FaceCamera label="Prendre la photo" onPhoto={mirror} />
      </Sheet>
    </View>
  );
}
