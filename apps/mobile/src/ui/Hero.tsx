/**
 * The dark hero header of the mockup, with CreDo's own backdrop: sheltering arcs
 * (the family) over a navy gradient, instead of the mockup's skyline.
 */
import React from "react";
import { View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { brand } from "./theme";

export function Hero({ children }: { children: React.ReactNode }) {
  return (
    <View style={{ backgroundColor: brand.navy, borderBottomLeftRadius: 34, borderBottomRightRadius: 34, overflow: "hidden", marginBottom: 16 }}>
      <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} pointerEvents="none">
        <Svg width="100%" height="100%" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice">
          <Defs>
            <LinearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={brand.navy} />
              <Stop offset="1" stopColor={brand.navy2} />
            </LinearGradient>
          </Defs>
          <Rect width="400" height="300" fill="url(#sky)" />
          <Path d="M430 40A190 190 0 1 0 430 330" stroke={brand.teal} strokeOpacity={0.16} strokeWidth={26} fill="none" />
          <Path d="M420 100A110 110 0 1 0 420 270" stroke={brand.teal} strokeOpacity={0.24} strokeWidth={16} fill="none" />
          <Circle cx="366" cy="150" r="9" fill={brand.saffron} fillOpacity={0.92} />
        </Svg>
      </View>
      <View style={{ padding: 18, paddingBottom: 24, width: "100%", maxWidth: 520, alignSelf: "center" }}>{children}</View>
    </View>
  );
}
