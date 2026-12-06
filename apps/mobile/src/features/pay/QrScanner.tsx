import { CameraView, useCameraPermissions } from "expo-camera";
import React, { useRef } from "react";
import { View } from "react-native";

import { Button, Mute } from "@/ui/components";
import { brand, radius } from "@/ui/theme";

/** Camera QR reader. The image stays on the phone: only the decoded text is used. */
export function QrScanner({ onCode, active = true }: { onCode: (value: string) => void; active?: boolean }) {
  const [permission, ask] = useCameraPermissions();
  const last = useRef("");

  if (!permission) return null;
  if (!permission.granted) {
    return (
      <View style={{ gap: 10, marginBottom: 10 }}>
        <Mute>CreDo a besoin de la caméra pour lire un QR code. Aucune photo n’est enregistrée ni envoyée.</Mute>
        <Button label="Autoriser la caméra" icon="scan" onPress={() => void ask()} />
        {!permission.canAskAgain && <Mute>Autorisation refusée : activez la caméra dans les réglages du téléphone.</Mute>}
      </View>
    );
  }
  return (
    <View style={{ height: 300, borderRadius: radius.card, overflow: "hidden", backgroundColor: brand.navy, marginBottom: 12 }}>
      <CameraView
        style={{ flex: 1 }}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
        onBarcodeScanned={active ? ({ data }) => { if (data !== last.current) { last.current = data; onCode(data); } } : undefined}
      />
      <View pointerEvents="none" style={{ position: "absolute", alignSelf: "center", top: 55, width: 190, height: 190, borderRadius: 24, borderWidth: 3, borderColor: brand.teal }} />
    </View>
  );
}
