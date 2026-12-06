import React from "react";
import { Pressable, View } from "react-native";

import { Icon, type IconName } from "@/ui/Icon";
import { Txt } from "@/ui/components";
import { radius, useTheme } from "@/ui/theme";

/** One answer of a multiple-choice question: a large tap target, with a mark for single or multiple choice. */
export function ChoiceCard({ label, detail, icon, selected, multiple, onPress }: {
  label: string; detail?: string; icon?: IconName; selected: boolean; multiple?: boolean; onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole={multiple ? "checkbox" : "radio"} accessibilityState={{ selected, checked: selected }} accessibilityLabel={label}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, padding: 16, borderRadius: radius.item, backgroundColor: selected ? theme.tint : theme.card, borderWidth: 2, borderColor: selected ? theme.accent : theme.border, marginBottom: 10, opacity: pressed ? 0.9 : 1 })}>
      {icon && (
        <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: selected ? theme.accent : theme.soft, alignItems: "center", justifyContent: "center" }}>
          <Icon name={icon} size={21} color={selected ? theme.card : theme.text} />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Txt size={15.5} weight="bold">{label}</Txt>
        {detail ? <Txt size={12.5} color={theme.mute} style={{ marginTop: 2 }}>{detail}</Txt> : null}
      </View>
      <View style={{ width: 24, height: 24, borderRadius: multiple ? 7 : 12, borderWidth: 2, borderColor: selected ? theme.accent : theme.border, backgroundColor: selected ? theme.accent : "transparent", alignItems: "center", justifyContent: "center" }}>
        {selected && <Icon name="check" size={15} color={theme.card} />}
      </View>
    </Pressable>
  );
}

/** "Question 3 sur 8". */
export function Progress({ step, total }: { step: number; total: number }) {
  const theme = useTheme();
  return (
    <View style={{ marginBottom: 16 }} accessible accessibilityLabel={`Étape ${step + 1} sur ${total}`}>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: theme.soft, overflow: "hidden" }}>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: theme.accent, width: `${((step + 1) / total) * 100}%` }} />
      </View>
      <Txt size={12} color={theme.mute} style={{ marginTop: 6 }}>Étape {step + 1} sur {total}</Txt>
    </View>
  );
}

/** Many short answers (the 24 governorates) as pills that wrap, one of them selected. */
export function PillGrid({ options, value, onChange }: { options: string[]; value: string; onChange: (v: string) => void }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {options.map((option) => {
        const on = option === value;
        return (
          <Pressable key={option} onPress={() => onChange(option)} accessibilityRole="radio" accessibilityState={{ selected: on, checked: on }}
            style={{ paddingHorizontal: 15, paddingVertical: 10, borderRadius: radius.pill, backgroundColor: on ? theme.primary : theme.card, borderWidth: 1.5, borderColor: on ? theme.primary : theme.border }}>
            <Txt size={13.5} weight="semi" color={on ? theme.onPrimary : theme.text}>{option}</Txt>
          </Pressable>
        );
      })}
    </View>
  );
}
