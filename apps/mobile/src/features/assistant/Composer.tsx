import React, { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { Row, Txt } from "@/ui/components";
import { Icon } from "@/ui/Icon";
import { brand, fonts, radius, useTheme } from "@/ui/theme";

export type ComposerHandle = { setText(value: string): void };

type Props = {
  onSend: (text: string) => void;
  onMic: () => void;
  recording: boolean;
  busy: boolean;
  voiceAvailable: boolean;
  checking: boolean;
  rightToLeft: boolean;
};

function Elapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return <Txt weight="semi">Je vous écoute… 0:{String(seconds).padStart(2, "0")}</Txt>;
}

/** The input line. It keeps its own text, so that typing does not redraw the avatar or the conversation. */
export const Composer = React.memo(forwardRef<ComposerHandle, Props>(function Composer(
  { onSend, onMic, recording, busy, voiceAvailable, checking, rightToLeft }, ref,
) {
  const theme = useTheme();
  const [text, setText] = useState("");
  useImperativeHandle(ref, () => ({ setText }), []);
  const ready = !!text.trim() && !busy;
  const submit = () => {
    if (!ready) return;
    onSend(text);
    setText("");
  };
  return (
    <Row gap={8} style={{ paddingVertical: 8 }}>
      <Pressable onPress={onMic} disabled={busy || !voiceAvailable} accessibilityRole="button"
        accessibilityLabel={recording ? "Arrêter l’enregistrement" : "Parler"}
        style={{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: recording ? theme.err : theme.tint, opacity: !voiceAvailable ? 0.4 : 1 }}>
        <Icon name={recording ? "x" : "mic"} color={recording ? brand.white : theme.accent} />
      </Pressable>
      {recording ? (
        <View style={{ flex: 1, height: 48, justifyContent: "center", paddingHorizontal: 16, borderRadius: radius.pill, backgroundColor: theme.errBg }}>
          <Elapsed />
        </View>
      ) : (
        <TextInput value={text} onChangeText={setText} accessibilityLabel="Votre demande" placeholder="Écrivez votre demande" placeholderTextColor={theme.mute}
          maxLength={500} returnKeyType="send" submitBehavior="submit" onSubmitEditing={submit}
          style={{ flex: 1, height: 48, borderWidth: 1.5, borderColor: checking ? theme.warn : theme.border, backgroundColor: theme.card, color: theme.text, borderRadius: radius.pill, paddingHorizontal: 16, fontFamily: fonts.regular, fontSize: 15, textAlign: rightToLeft ? "right" : "left" }} />
      )}
      <Pressable onPress={submit} disabled={!ready} accessibilityRole="button" accessibilityLabel="Envoyer la demande"
        style={{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: theme.primary, opacity: ready ? 1 : 0.35 }}>
        <Icon name="send" color={theme.onPrimary} />
      </Pressable>
    </Row>
  );
}));
