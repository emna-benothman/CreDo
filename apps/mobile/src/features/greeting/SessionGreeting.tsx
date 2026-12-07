import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import * as Speech from "expo-speech";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/api/client";
import { Icon } from "@/ui/Icon";
import { Txt } from "@/ui/components";
import { brand, radius, useTheme } from "@/ui/theme";

import { type Greeting, runGreeting } from "./flow";
import { playAudio } from "./playAudio";

const SHOW_MS = 11_000;

/** The phone's own voice, for when the server voice is down or unavailable. Resolves when it has finished reading. */
const speakOnPhone = (text: string) => new Promise<void>((resolve, reject) => {
  Speech.speak(text, { language: "ar-TN", onDone: () => resolve(), onStopped: () => resolve(), onError: (e) => reject(e) });
});

/**
 * The login greeting of a parent: a toast and, at the same moment, a spoken Derja reminder about a simulated
 * STEG or SONEDE bill. The notification itself is written by the server at sign-in; this component only asks once
 * per session (the server answers once, then nothing), shows the toast and plays the voice without blocking anything.
 * Mounted only for a signed-in parent whose onboarding is done; the server refuses everyone else anyway.
 */
export function SessionGreeting() {
  const queries = useQueryClient();
  const asked = useRef(false);
  const [toast, setToast] = useState<Greeting | null>(null);

  useEffect(() => {
    if (asked.current) return; // a re-render or a strict-mode remount must not ask twice
    asked.current = true;
    void runGreeting({
      claim: async () => (await api.post<{ greeting: Greeting | null }>("/session-greeting/claim")).greeting,
      audio: async () => (await api.post<{ audio: { mime: string; data: string } | null }>("/session-greeting/audio", {}, { timeoutMs: 40_000 })).audio,
      play: playAudio,
      speak: speakOnPhone,
      announce: (greeting) => {
        setToast(greeting);
        void queries.invalidateQueries({ queryKey: ["notifications"] });
      },
    });
    return () => { void Speech.stop(); };
  }, [queries]);

  const close = useCallback(() => setToast(null), []);
  if (!toast) return null;
  return <Toast greeting={toast} onClose={close} />;
}

function Toast({ greeting, onClose }: { greeting: Greeting; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const slide = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(slide, { toValue: 1, duration: 260, useNativeDriver: true }).start();
    const timer = setTimeout(onClose, SHOW_MS);
    return () => clearTimeout(timer);
  }, [slide, onClose]);
  return (
    <Animated.View pointerEvents="box-none" accessibilityLiveRegion="polite"
      style={{ position: "absolute", left: 12, right: 12, top: insets.top + 8, zIndex: 50, alignItems: "center",
        opacity: slide, transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [-24, 0] }) }] }}>
      <Pressable testID="session-greeting-toast" accessibilityRole="button" accessibilityLabel={`${greeting.title}. ${greeting.body}`}
        onPress={() => { onClose(); router.push("/notifications"); }}
        style={{ width: "100%", maxWidth: 520, flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: radius.item,
          backgroundColor: theme.card, borderWidth: 2, borderColor: brand.teal, shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 8 }}>
        <View style={{ width: 44, height: 44, borderRadius: 15, backgroundColor: brand.teal, alignItems: "center", justifyContent: "center" }}>
          <Icon name={greeting.icon} color={brand.navy} />
        </View>
        <View style={{ flex: 1 }}>
          <Txt size={14.5} weight="bold">{greeting.title}</Txt>
          <Txt size={12.5} color={theme.mute}>{greeting.body}</Txt>
        </View>
        <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Fermer">
          <Icon name="x" size={18} color={theme.mute} />
        </Pressable>
      </Pressable>
    </Animated.View>
  );
}
