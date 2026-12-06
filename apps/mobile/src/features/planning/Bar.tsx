import React from "react";
import { View } from "react-native";

import { useTheme } from "@/ui/theme";

export function Bar({ percent, tone, label }: { percent: number; tone?: "ok" | "warn" | "err"; label: string }) {
  const theme = useTheme();
  const colour = tone === "err" ? theme.err : tone === "warn" ? theme.warn : theme.accent;
  return (
    <View accessible accessibilityLabel={`${label} : ${percent} %`} style={{ height: 9, borderRadius: 9, backgroundColor: theme.soft, marginVertical: 8, overflow: "hidden" }}>
      <View style={{ height: 9, width: `${Math.max(0, Math.min(100, percent))}%`, backgroundColor: colour }} />
    </View>
  );
}
