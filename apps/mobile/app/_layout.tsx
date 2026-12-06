import {
  PlusJakartaSans_400Regular, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold, useFonts,
} from "@expo-google-fonts/plus-jakarta-sans";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { PhoneAlerts } from "@/features/notify/PhoneAlerts";
import { ServerForm } from "@/features/security/ServerForm";
import { SessionProvider, useSession } from "@/session/SessionContext";
import { Button, Loading, Screen } from "@/ui/components";
import { ThemeProvider, useTheme } from "@/ui/theme";

const queries = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 2_000 } } });

function Navigator() {
  const { status, onboarding, reload, logout } = useSession();
  const theme = useTheme();

  if (status === "loading") return <Screen><Loading /></Screen>;
  if (status === "offline") {
    return (
      <Screen title="Serveur injoignable">
        <ServerForm onSaved={() => void reload()} />
        <Button label="Réessayer" onPress={() => void reload()} style={{ marginBottom: 10 }} />
        <Button label="Me déconnecter" variant="outline" onPress={() => void logout().catch(() => {})} />
      </Screen>
    );
  }

  const ready = status === "ready";
  return (
    <>
      <StatusBar style={theme.dark ? "light" : "dark"} />
      {ready && onboarding === null && <PhoneAlerts />}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.bg } }}>
        {/* Listed first: when a guard closes the current screen, the app comes back here. */}
        <Stack.Screen name="index" />
        <Stack.Protected guard={status === "signedOut"}>
          <Stack.Screen name="(auth)/welcome" />
          <Stack.Screen name="(auth)/register" />
          <Stack.Screen name="(auth)/login" />
          <Stack.Screen name="(auth)/pair" />
        </Stack.Protected>
        <Stack.Protected guard={status === "quarantined"}>
          <Stack.Screen name="quarantine" />
        </Stack.Protected>
        <Stack.Protected guard={ready && onboarding !== null}>
          <Stack.Screen name="onboarding/codes" />
          <Stack.Screen name="onboarding/profile" />
          <Stack.Screen name="onboarding/avatar" />
          <Stack.Screen name="onboarding/face" />
          <Stack.Screen name="onboarding/child" />
        </Stack.Protected>
        <Stack.Protected guard={ready && onboarding === null}>
          <Stack.Screen name="(tabs)" />
          {["scan", "confirm-payment", "send", "topup", "bills", "transaction/[id]", "notifications", "child/[id]",
            "add-child", "security", "face", "avatar", "edit-profile", "consents", "savings", "insights", "rules"].map((name) => <Stack.Screen key={name} name={name} />)}
        </Stack.Protected>
        <Stack.Screen name="server" />
      </Stack>
    </>
  );
}

export default function Layout() {
  const [loaded, error] = useFonts({ PlusJakartaSans_400Regular, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold });
  if (!loaded && !error) return null;
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queries}>
        <ThemeProvider>
          <SessionProvider>
            <Navigator />
          </SessionProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
