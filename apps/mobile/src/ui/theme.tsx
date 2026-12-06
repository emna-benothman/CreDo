/**
 * CreDo design tokens. The structure (radii, pill buttons, soft cards, light and dark)
 * continues the team's HTML mockup; the colours are CreDo's navy, teal and saffron.
 */
import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useColorScheme } from "react-native";

import { storage } from "@/security/storage";

const light = {
  dark: false,
  bg: "#F4F7FA", card: "#FFFFFF", soft: "#EBF1F7", border: "#DEE7F0", text: "#0B2A4A", mute: "#52647A",
  accent: "#0F6E6A", tint: "#DEF5F2", primary: "#0B2A4A", onPrimary: "#FFFFFF",
  ok: "#08775C", okBg: "#DCF7EF", warn: "#8F5300", warnBg: "#FFEFD8", err: "#B42335", errBg: "#FDE8EA",
};
const dark: typeof light = {
  dark: true,
  bg: "#07182B", card: "#0F2540", soft: "#17314F", border: "#244162", text: "#F2F6FA", mute: "#A9BBD0",
  accent: "#4FD1C5", tint: "#123C45", primary: "#4FD1C5", onPrimary: "#07182B",
  ok: "#5EEAC4", okBg: "#11393A", warn: "#FFCB7A", warnBg: "#42311C", err: "#FF8A93", errBg: "#43202A",
};

/** Identical in both themes. */
export const brand = { navy: "#0B2A4A", navy2: "#14487A", teal: "#4FD1C5", saffron: "#F2A93B", white: "#FFFFFF" };
export const radius = { card: 26, item: 22, field: 17, pill: 99 };
export const fonts = {
  regular: "PlusJakartaSans_400Regular", semi: "PlusJakartaSans_600SemiBold",
  bold: "PlusJakartaSans_700Bold", heavy: "PlusJakartaSans_800ExtraBold",
};

export type Theme = typeof light;
export type ThemeChoice = "system" | "light" | "dark";

const Context = createContext<{ theme: Theme; choice: ThemeChoice; setChoice(c: ThemeChoice): void }>({
  theme: light, choice: "system", setChoice: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  const [choice, set] = useState<ThemeChoice>("system");
  useEffect(() => {
    void storage.get("credo.theme").then((v) => v && set(v as ThemeChoice));
  }, []);
  const value = useMemo(() => {
    const isDark = choice === "dark" || (choice === "system" && system === "dark");
    return {
      theme: isDark ? dark : light,
      choice,
      setChoice(next: ThemeChoice) {
        set(next);
        void storage.set("credo.theme", next);
      },
    };
  }, [choice, system]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useTheme = () => useContext(Context).theme;
export const useThemeChoice = () => useContext(Context);
