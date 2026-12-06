import { router } from "expo-router";
import React from "react";
import {
  ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView,
  StyleProp, Switch, Text, TextInput, TextInputProps, TextStyle, View, ViewStyle,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { errorText } from "@/api/client";

import { Icon, IconName } from "./Icon";
import { brand, fonts, radius, useTheme } from "./theme";

export function Txt({ children, size = 14, weight = "regular", color, style, center, lines }: {
  children: React.ReactNode; size?: number; weight?: keyof typeof fonts; color?: string;
  style?: StyleProp<TextStyle>; center?: boolean; lines?: number;
}) {
  const theme = useTheme();
  return (
    <Text numberOfLines={lines} style={[{ fontFamily: fonts[weight], fontSize: size, color: color ?? theme.text, lineHeight: size * 1.42 }, center && { textAlign: "center" }, style]}>
      {children}
    </Text>
  );
}

export const Mute = (props: React.ComponentProps<typeof Txt>) => {
  const theme = useTheme();
  return <Txt size={12.5} color={theme.mute} {...props} />;
};

export function DemoBanner() {
  return (
    <View style={{ backgroundColor: brand.saffron, paddingVertical: 4, alignItems: "center" }}>
      <Txt size={11} weight="bold" color={brand.navy}>Démonstration – aucun argent réel</Txt>
    </View>
  );
}

export function Screen({ title, children, back, scroll = true, bare, onRefresh, refreshing, right }: {
  title?: string; children: React.ReactNode; back?: boolean; scroll?: boolean; bare?: boolean;
  onRefresh?: () => void; refreshing?: boolean; right?: React.ReactNode;
}) {
  const theme = useTheme();
  const content = (
    <View style={{ width: "100%", maxWidth: 520, alignSelf: "center", flex: scroll ? undefined : 1 }}>
      {(back || title) && (
        <View style={{ paddingHorizontal: bare ? 18 : 0, marginBottom: 14, gap: 10 }}>
          {back && (
            <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} accessibilityRole="button" accessibilityLabel="Retour"
              style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: theme.soft, alignItems: "center", justifyContent: "center" }}>
              <Icon name="back" />
            </Pressable>
          )}
          {title && (
            <Row spread>
              <Txt size={28} weight="heavy" style={{ letterSpacing: -0.8, flex: 1 }}>{title}</Txt>
              {right}
            </Row>
          )}
        </View>
      )}
      {children}
    </View>
  );
  const padding = { paddingHorizontal: bare ? 0 : 18, paddingTop: bare ? 0 : 16, paddingBottom: 40 };
  return (
    <SafeAreaView edges={["top", "left", "right"]} style={{ flex: 1, backgroundColor: theme.bg }}>
      <DemoBanner />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {scroll ? (
          <ScrollView contentContainerStyle={padding} keyboardShouldPersistTaps="handled"
            refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={theme.accent} /> : undefined}>
            {content}
          </ScrollView>
        ) : (
          <View style={[padding, { flex: 1 }]}>{content}</View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Row({ children, spread, gap = 12, style, wrap, top }: { children: React.ReactNode; spread?: boolean; gap?: number; style?: StyleProp<ViewStyle>; wrap?: boolean; top?: boolean }) {
  return <View style={[{ flexDirection: "row", alignItems: top ? "flex-start" : "center", gap, justifyContent: spread ? "space-between" : "flex-start", flexWrap: wrap ? "wrap" : "nowrap" }, style]}>{children}</View>;
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  return (
    <View style={[{ backgroundColor: theme.card, borderRadius: radius.card, borderWidth: 1, borderColor: theme.border, padding: 18, marginBottom: 14 }, style]}>
      {children}
    </View>
  );
}

export function SectionHeader({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  const theme = useTheme();
  return (
    <Row spread style={{ marginHorizontal: 4, marginTop: 6, marginBottom: 10 }}>
      <Txt size={17} weight="bold">{title}</Txt>
      {action && (
        <Pressable onPress={onAction} accessibilityRole="button" hitSlop={10}>
          <Txt size={13} weight="semi" color={theme.accent}>{action}</Txt>
        </Pressable>
      )}
    </Row>
  );
}

type Variant = "primary" | "soft" | "outline" | "danger" | "light" | "glass";

export function Button({ label, onPress, icon, variant = "primary", loading, disabled, style, small, stacked }: {
  label: string; onPress: () => void; icon?: IconName; variant?: Variant; loading?: boolean; disabled?: boolean;
  style?: StyleProp<ViewStyle>; small?: boolean; stacked?: boolean;
}) {
  const theme = useTheme();
  const look: Record<Variant, { bg: string; fg: string; border?: string }> = {
    primary: { bg: theme.primary, fg: theme.onPrimary },
    soft: { bg: theme.tint, fg: theme.accent },
    outline: { bg: theme.card, fg: theme.text, border: theme.border },
    danger: { bg: theme.errBg, fg: theme.err },
    light: { bg: brand.white, fg: brand.navy },
    glass: { bg: "rgba(255,255,255,0.12)", fg: brand.white, border: "rgba(255,255,255,0.4)" },
  };
  const { bg, fg, border } = look[variant];
  const inactive = disabled || loading;
  return (
    <Pressable onPress={onPress} disabled={inactive} accessibilityRole="button" accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      style={({ pressed }) => [{ backgroundColor: bg, borderRadius: stacked ? 20 : radius.pill, borderWidth: border ? 1 : 0, borderColor: border, paddingVertical: small ? 9 : stacked ? 11 : 14, paddingHorizontal: stacked ? 4 : small ? 14 : 16, flexDirection: stacked ? "column" : "row", alignItems: "center", justifyContent: "center", gap: stacked ? 3 : 8, opacity: disabled ? 0.5 : pressed ? 0.85 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] }, style]}>
      {loading ? <ActivityIndicator color={fg} /> : icon && <Icon name={icon} size={small ? 17 : 20} color={fg} />}
      <Txt weight="semi" size={small ? 13 : 14.5} color={fg} lines={1}>{label}</Txt>
    </Pressable>
  );
}

export function Field({ label, error, hint, ...input }: TextInputProps & { label: string; error?: string | null; hint?: string }) {
  const theme = useTheme();
  const [focus, setFocus] = React.useState(false);
  return (
    <View style={{ marginBottom: 12 }}>
      <Txt size={13} weight="semi" style={{ marginBottom: 7 }}>{label}</Txt>
      <TextInput {...input} accessibilityLabel={label} placeholderTextColor={theme.mute}
        onFocus={(e) => { setFocus(true); input.onFocus?.(e); }} onBlur={(e) => { setFocus(false); input.onBlur?.(e); }}
        style={[{ borderWidth: 1.5, borderColor: error ? theme.err : focus ? theme.accent : theme.border, backgroundColor: theme.card, color: theme.text, borderRadius: radius.field, paddingHorizontal: 18, paddingVertical: 13, fontFamily: fonts.regular, fontSize: 15 }, input.style]} />
      {error ? <Txt size={12} color={theme.err} style={{ marginTop: 5 }}>{error}</Txt> : hint ? <Mute style={{ marginTop: 5 }}>{hint}</Mute> : null}
    </View>
  );
}

export function Chips<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const theme = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }} style={{ marginBottom: 6, flexGrow: 0 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} onPress={() => onChange(o.value)} accessibilityRole="button" accessibilityState={{ selected: on }}
            style={{ paddingHorizontal: 16, paddingVertical: 9, borderRadius: radius.pill, backgroundColor: on ? theme.primary : theme.card, borderWidth: 1, borderColor: on ? theme.primary : theme.border }}>
            <Txt size={13} weight="semi" color={on ? theme.onPrimary : theme.text}>{o.label}</Txt>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function IconBox({ name, size = 46 }: { name: IconName; size?: number }) {
  const theme = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.33, backgroundColor: theme.tint, alignItems: "center", justifyContent: "center" }}>
      <Icon name={name} color={theme.accent} />
    </View>
  );
}

export function ListItem({ icon, left, title, subtitle, right, onPress, label }: {
  icon?: IconName; left?: React.ReactNode; title: string; subtitle?: string; right?: React.ReactNode; onPress?: () => void; label?: string;
}) {
  const theme = useTheme();
  const body = (
    <>
      {left ?? (icon && <IconBox name={icon} />)}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt weight="semi" lines={2}>{title}</Txt>
        {subtitle ? <Mute lines={3}>{subtitle}</Mute> : null}
      </View>
      {right ?? (onPress && <Icon name="chev" size={19} color={theme.mute} />)}
    </>
  );
  const style = { flexDirection: "row" as const, alignItems: "center" as const, gap: 13, backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border, borderRadius: radius.item, padding: 13, marginBottom: 10 };
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label ?? [title, subtitle].filter(Boolean).join(", ")} style={({ pressed }) => [style, pressed && { borderColor: theme.accent }]}>{body}</Pressable>
  ) : (
    <View style={style}>{body}</View>
  );
}

export function Badge({ label, tone = "info" }: { label: string; tone?: "info" | "ok" | "warn" | "err" }) {
  const theme = useTheme();
  const [bg, fg] = { info: [theme.tint, theme.accent], ok: [theme.okBg, theme.ok], warn: [theme.warnBg, theme.warn], err: [theme.errBg, theme.err] }[tone];
  return (
    <View style={{ backgroundColor: bg, borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 2, alignSelf: "flex-start" }}>
      <Txt size={10.5} weight="bold" color={fg}>{label}</Txt>
    </View>
  );
}

export function Banner({ tone = "info", children }: { tone?: "info" | "ok" | "warn" | "err"; children: React.ReactNode }) {
  const theme = useTheme();
  const [bg, fg] = { info: [theme.tint, theme.accent], ok: [theme.okBg, theme.ok], warn: [theme.warnBg, theme.warn], err: [theme.errBg, theme.err] }[tone];
  return (
    <View accessibilityRole={tone === "err" ? "alert" : undefined} style={{ backgroundColor: bg, borderRadius: 18, padding: 14, marginBottom: 12 }}>
      <Txt size={13} weight="semi" color={fg}>{children}</Txt>
    </View>
  );
}

export const ErrorText = ({ error }: { error: unknown }) => (error ? <Banner tone="err">{errorText(error)}</Banner> : null);

export function Loading() {
  const theme = useTheme();
  return <View style={{ padding: 30 }}><ActivityIndicator color={theme.accent} /></View>;
}

export function Empty({ text }: { text: string }) {
  return <Card><Mute center>{text}</Mute></Card>;
}

/** Loading, error with retry, or the content: the three states every data block needs. */
export function Query<T>({ query, children }: { query: { data?: T; error: unknown; isPending: boolean; refetch: () => unknown }; children: (data: T) => React.ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.isPending) return <Loading />;
  return (
    <Card>
      <ErrorText error={query.error} />
      <Button label="Réessayer" variant="soft" onPress={() => void query.refetch()} />
    </Card>
  );
}

export function Toggle({ label, detail, value, onChange, disabled }: { label: string; detail?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const theme = useTheme();
  return (
    <Row spread style={{ paddingVertical: 8 }}>
      <View style={{ flex: 1 }}>
        <Txt weight="semi">{label}</Txt>
        {detail && <Mute>{detail}</Mute>}
      </View>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: theme.accent, false: theme.border }} thumbColor={brand.white} />
    </Row>
  );
}

export function SummaryRows({ rows }: { rows: [string, string][] }) {
  const theme = useTheme();
  return (
    <View>
      {rows.map(([k, v], i) => (
        <Row key={k} spread style={{ paddingVertical: 11, borderBottomWidth: i === rows.length - 1 ? 0 : 1, borderBottomColor: theme.border }}>
          <Mute>{k}</Mute>
          <Txt weight="bold" style={{ flexShrink: 1, textAlign: "right" }}>{v}</Txt>
        </Row>
      ))}
    </View>
  );
}

/** The bottom sheet used for confirmations, as in the mockup. */
export function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(5,16,30,0.6)" }}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Fermer" />
        <View style={{ backgroundColor: theme.card, borderTopLeftRadius: 30, borderTopRightRadius: 30, padding: 22, paddingBottom: 22 + insets.bottom, maxHeight: "88%", width: "100%", maxWidth: 520, alignSelf: "center" }}>
          <Row spread style={{ marginBottom: 12 }}>
            <Txt size={20} weight="bold">{title}</Txt>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Fermer" style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: theme.soft, alignItems: "center", justifyContent: "center" }}>
              <Icon name="x" size={19} />
            </Pressable>
          </Row>
          <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}>{children}</ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
