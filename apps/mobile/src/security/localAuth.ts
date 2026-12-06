import * as LocalAuthentication from "expo-local-authentication";
import { Platform } from "react-native";

import { OwnerCheck, readOwnerCheck } from "./stepupFlow";

/**
 * Ask the phone's owner to confirm before the device key is used: biometrics where the build
 * supports them, with the device passcode as the system's own fallback. CreDo never sees a
 * face or a fingerprint. In Expo Go, Face ID is not available: iPhones ask for the passcode.
 */
export async function confirmOwner(reason: string): Promise<OwnerCheck> {
  if (Platform.OS === "web") return "confirmed"; // browser test harness only: it has no such prompt
  const level = await LocalAuthentication.getEnrolledLevelAsync();
  if (level === LocalAuthentication.SecurityLevel.NONE) return readOwnerCheck(false);
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: reason,
    cancelLabel: "Annuler",
    disableDeviceFallback: false,
  });
  return readOwnerCheck(true, result);
}
