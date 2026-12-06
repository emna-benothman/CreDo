import { router } from "expo-router";
import React, { useCallback, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { api } from "@/api/client";
import { useCatalog, useRefreshAll } from "@/api/queries";
import type { Appearance, AvatarSuggestion, FaceStatus } from "@/api/types";
import { useAvatarSpeech } from "@/features/assistant/useAvatarSpeech";
import { FaceCamera } from "@/features/face/FaceCamera";
import { FaceConsent } from "@/features/face/FaceFlow";
import { ChoiceCard } from "@/features/onboarding/ChoiceCard";
import { useMe, useSession } from "@/session/SessionContext";
import { Banner, Button, Card, Chips, ErrorText, Mute, Query, Row, Sheet, Txt } from "@/ui/components";
import { useTheme } from "@/ui/theme";

import { AvatarStage } from "./AvatarStage";
import { stageAppearance, StageEvent, StageHandle } from "./stageTypes";
import { useSnapshot } from "./useSnapshot";

const ROWS = [["skin", "Peau"], ["hair", "Cheveux"], ["eyes", "Yeux"], ["outfit", "Tenue"]] as const;
const STYLE_ICON = { mpfb_f1: "user", mpfb_m1: "user", mpfb_n1: "user" } as const;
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
  // Nobody starts with an avatar chosen for them: a new account picks a style first, then how to build the look.
  const [phase, setPhase] = useState<"style" | "method" | "selfie" | "edit">(me.avatar?.saved ? "edit" : "style");
  const [method, setMethod] = useState<"manual" | "selfie">("manual");
  const [selfieConsent, setSelfieConsent] = useState<boolean | null>(null);
  const [suggested, setSuggested] = useState<AvatarSuggestion | null>(null);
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
      await api.put("/avatar", { ...appearance, method });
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

  const adult = me.role === "parent";

  function chooseStyle(base: string) {
    setLook({ ...look, base });
    setPhase(adult ? "method" : "edit");
  }

  async function chooseSelfie() {
    setError(null);
    try {
      const status = await api.get<FaceStatus>("/face");
      setSelfieConsent(status.consent);
      setPhase("selfie");
    } catch (e) {
      setError(e);
    }
  }

  async function readSelfie(image: string) {
    const result = await api.post<AvatarSuggestion>("/avatar/from-selfie", { image, base: look.base }, { timeoutMs: 60_000 });
    if (!result.face_found) return setNote("Aucun visage net détecté. Réessayez de face, avec plus de lumière.");
    if (!result.usable) return setNote(result.reason ?? "Photo inutilisable. Réessayez.");
    setNote(null);
    setSuggested(result);
    setMethod("selfie");
    setLook({ ...look, ...result.appearance! });
    setPhase("edit");
  }

  if (phase === "style") {
    return (
      <View>
        <Txt size={20} weight="heavy" style={{ marginBottom: 4 }}>Choisissez votre style</Txt>
        <Mute style={{ marginBottom: 14 }}>Aucun n’est choisi à votre place, et votre visage n’est jamais utilisé pour le deviner. Vous pourrez le changer plus tard.</Mute>
        {catalog.data?.bases.map((base) => (
          <ChoiceCard key={base.id} label={base.label} icon={STYLE_ICON[base.id as keyof typeof STYLE_ICON] ?? "user"} selected={false} onPress={() => chooseStyle(base.id)} />
        ))}
        {!catalog.data && <Mute>Chargement…</Mute>}
        <ErrorText error={error ?? catalog.error} />
      </View>
    );
  }

  if (phase === "method") {
    return (
      <View>
        <Txt size={20} weight="heavy" style={{ marginBottom: 4 }}>Comment créer votre avatar ?</Txt>
        <Mute style={{ marginBottom: 14 }}>Dans les deux cas, vous pouvez tout modifier ensuite.</Mute>
        <ChoiceCard label="À partir d’un selfie" detail="On propose la couleur de peau, des yeux et des cheveux d’après la photo. Elle n’est pas gardée." icon="face" selected={false} onPress={() => void chooseSelfie()} />
        <ChoiceCard label="Je le compose moi-même" detail="Aucune photo." icon="gear" selected={false} onPress={() => { setMethod("manual"); setPhase("edit"); }} />
        <Button label="Changer de style" variant="outline" small onPress={() => setPhase("style")} style={{ marginTop: 4 }} />
        <ErrorText error={error} />
      </View>
    );
  }

  if (phase === "selfie") {
    return (
      <View>
        <Txt size={20} weight="heavy" style={{ marginBottom: 4 }}>Un selfie pour démarrer</Txt>
        <Mute style={{ marginBottom: 10 }}>De face, visage dégagé, bien éclairé. L’image est analysée par le serveur CreDo, puis oubliée : seules des couleurs en ressortent.</Mute>
        {selfieConsent === false ? (
          <FaceConsent onAccept={async () => { await api.post("/consents", { purpose: "face_processing" }); setSelfieConsent(true); }} />
        ) : (
          <>
            {note && <Banner tone="warn">{note}</Banner>}
            <FaceCamera label="Prendre le selfie" onPhoto={readSelfie} />
          </>
        )}
        <Button label="Retour" variant="outline" small onPress={() => { setNote(null); setPhase("method"); }} style={{ marginTop: 8 }} />
      </View>
    );
  }

  return (
    <View>
      {suggested && (
        <Banner tone="ok">
          Avatar proposé d’après votre selfie ({["skin", "hair", "eyes"].filter((k) => suggested.detected?.[k]).map((k) => ({ skin: "peau", hair: "cheveux", eyes: "yeux" } as Record<string, string>)[k]).join(", ")}).
          {suggested.unreadable?.length ? ` Non lu : ${suggested.unreadable.map((k) => ({ skin: "peau", hair: "cheveux", eyes: "yeux" } as Record<string, string>)[k]).join(", ")}.` : ""} Lunettes et tenue sont à vous de choisir. Modifiez tout ce que vous voulez.
        </Banner>
      )}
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
            <Txt size={13} weight="semi" style={{ marginBottom: 7 }}>Style</Txt>
            <Chips value={look.base} onChange={(base) => setLook({ ...look, base })} options={options.bases.map((b) => ({ value: b.id, label: b.label }))} />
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
                        <View style={{ flex: 1, borderRadius: 20, backgroundColor: ("swatch" in choice && choice.swatch) || choice.color, borderWidth: 1, borderColor: theme.border }} />
                      </Pressable>
                    );
                  })}
                </Row>
              </View>
            ))}
            <Chips value={look.glasses} onChange={(glasses) => setLook({ ...look, glasses })} options={options.glasses.map((g) => ({ value: g, label: GLASSES[g] ?? g }))} />
            <Mute style={{ marginTop: 6 }}>Les teintes modifient le modèle de base. Le selfie propose peau, yeux et cheveux ; lunettes et tenue restent à choisir.</Mute>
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
