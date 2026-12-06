import React from "react";
import { Image, View } from "react-native";

import { useCatalog } from "@/api/queries";
import type { Appearance } from "@/api/types";
import { initials } from "@/lib/format";
import { Txt } from "@/ui/components";
import { brand } from "@/ui/theme";

/**
 * The same avatar outside the 3D view: a stored picture of it, ringed with its outfit colour.
 * Initials only until that picture has been taken.
 */
export function AvatarDot({ name, appearance, size = 46 }: { name: string; appearance?: Appearance; size?: number }) {
  const catalog = useCatalog();
  const ring = catalog.data?.outfit.find((o) => o.id === appearance?.outfit)?.color ?? brand.teal;
  return (
    <View accessibilityLabel={`Avatar de ${name}`} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: brand.navy2, borderWidth: Math.max(2, size / 22), borderColor: ring, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
      {appearance?.snapshot ? (
        <Image source={{ uri: appearance.snapshot }} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
      ) : (
        <Txt size={size * 0.32} weight="bold" color={brand.white}>{initials(name)}</Txt>
      )}
    </View>
  );
}
