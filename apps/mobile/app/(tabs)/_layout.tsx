/** Five tabs with the raised central "Payer" button of the mockup. */
import { Tabs } from "expo-router";
import React, { useEffect, useState } from "react";
import { Keyboard, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AvatarDot } from "@/features/avatar/AvatarDot";
import { useMe } from "@/session/SessionContext";
import { Txt } from "@/ui/components";
import { Icon, IconName } from "@/ui/Icon";
import { brand, useTheme } from "@/ui/theme";

// Expo Router (SDK 58) hands the tab bar `navigateToTab`, not a navigation object.
type BarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>["tabBar"]>>[0];

function TabBar({ state, navigateToTab }: BarProps) {
  const theme = useTheme();
  const me = useMe();
  const insets = useSafeAreaInsets();
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => setTyping(true));
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setTyping(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const items: Record<string, { label: string; icon: IconName }> = {
    home: { label: "Accueil", icon: "home" },
    family: me.role === "parent" ? { label: "Famille", icon: "users" } : { label: "Demandes", icon: "clock" },
    pay: { label: "Payer", icon: "scan" },
    activity: { label: "Activité", icon: "doc" },
    assistant: { label: "CreDo", icon: "help" },
  };
  if (typing) return null;
  return (
    <View style={{ backgroundColor: theme.bg, paddingHorizontal: 12, paddingBottom: Math.max(insets.bottom, 10), paddingTop: 18 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border, borderRadius: 28, paddingVertical: 8, paddingHorizontal: 5, width: "100%", maxWidth: 480, alignSelf: "center" }}>
        {state.routes.map((route, index) => {
          const item = items[route.name];
          if (!item) return null;
          const on = state.index === index;
          const central = route.name === "pay";
          return (
            <Pressable key={route.key} onPress={() => navigateToTab(route.key)} accessibilityRole="tab" accessibilityLabel={item.label} accessibilityState={{ selected: on }}
              style={{ flex: 1, alignItems: "center", gap: 4, paddingVertical: 6, borderRadius: 18, backgroundColor: on && !central ? theme.tint : "transparent" }}>
              {route.name === "assistant" ? (
                // The assistant is the user's own avatar, not a generic icon.
                <AvatarDot name={me.display_name} appearance={me.avatar} size={24} />
              ) : central ? (
                <View style={{ width: 52, height: 52, borderRadius: 18, backgroundColor: theme.dark ? brand.navy2 : brand.navy, borderWidth: 3, borderColor: on || theme.dark ? brand.teal : theme.card, alignItems: "center", justifyContent: "center", marginTop: -30 }}>
                  <Icon name={item.icon} color={brand.teal} size={25} />
                </View>
              ) : (
                <Icon name={item.icon} color={on ? theme.accent : theme.mute} />
              )}
              <Txt size={11} weight="semi" color={on ? theme.accent : theme.mute} lines={1}>{item.label}</Txt>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function TabsLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false }} tabBar={(props) => <TabBar {...props} />}>
      <Tabs.Screen name="home" />
      <Tabs.Screen name="family" />
      <Tabs.Screen name="pay" />
      <Tabs.Screen name="activity" />
      <Tabs.Screen name="assistant" />
      {/* Reached from the home header: the bar keeps five places. */}
      <Tabs.Screen name="profile" />
    </Tabs>
  );
}
