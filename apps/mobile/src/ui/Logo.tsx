import React from "react";
import { Text, View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { brand, fonts } from "./theme";

/** The CreDo mark: a large arc sheltering a smaller one (a family), with a saffron point. */
export function Mark({ size = 32 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Defs>
        <LinearGradient id="credo" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={brand.navy2} />
          <Stop offset="1" stopColor={brand.navy} />
        </LinearGradient>
      </Defs>
      <Rect width="24" height="24" rx="7.5" fill="url(#credo)" />
      <Path d="M17.2 7.2A7 7 0 1 0 17.2 16.8" stroke={brand.white} strokeWidth={2.2} fill="none" strokeLinecap="round" />
      <Path d="M14.6 9.9a3.2 3.2 0 1 0 0 4.2" stroke={brand.teal} strokeWidth={2.2} fill="none" strokeLinecap="round" />
      <Circle cx="18.4" cy="12" r="1.7" fill={brand.saffron} />
    </Svg>
  );
}

export function Logo({ size = 32, color = brand.white }: { size?: number; color?: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }} accessibilityLabel="CreDo">
      <Mark size={size} />
      <Text style={{ fontFamily: fonts.heavy, fontSize: size * 0.72, color, letterSpacing: -0.6 }}>
        Cre<Text style={{ color: brand.teal }}>Do</Text>
      </Text>
    </View>
  );
}
