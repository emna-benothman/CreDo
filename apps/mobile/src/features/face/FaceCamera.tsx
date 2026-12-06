import { CameraView, useCameraPermissions } from "expo-camera";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import React, { useRef, useState } from "react";
import { View } from "react-native";

import { Button, ErrorText, Mute } from "@/ui/components";
import { brand, radius } from "@/ui/theme";

/** Take one front-camera photo, shrink it, and hand over base64. Nothing is saved to the gallery. */
export function FaceCamera({ label, onPhoto }: { label: string; onPhoto: (base64: string) => Promise<void> }) {
  const [permission, ask] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (!permission) return null;
  if (!permission.granted) {
    return (
      <View style={{ gap: 10 }}>
        <Mute>L’autorisation de la caméra est nécessaire pour prendre les photos de vérification.</Mute>
        <Button label="Autoriser la caméra" icon="face" onPress={() => void ask()} />
      </View>
    );
  }

  async function capture() {
    setBusy(true);
    setError(null);
    try {
      const shot = await camera.current!.takePictureAsync({ quality: 0.8, shutterSound: false });
      const context = ImageManipulator.manipulate(shot.uri);
      context.resize(shot.width > shot.height ? { width: 720 } : { height: 720 });
      const image = await (await context.renderAsync()).saveAsync({ base64: true, compress: 0.8, format: SaveFormat.JPEG });
      await onPhoto(image.base64!);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 10 }}>
      <View style={{ height: 380, borderRadius: radius.card, overflow: "hidden", backgroundColor: brand.navy }}>
        <CameraView ref={camera} style={{ flex: 1 }} facing="front" mirror={false} onCameraReady={() => setReady(true)} />
        <View pointerEvents="none" style={{ position: "absolute", alignSelf: "center", top: 45, width: 220, height: 285, borderRadius: 140, borderWidth: 3, borderColor: brand.teal }} />
      </View>
      <ErrorText error={error} />
      <Button label={label} icon="face" onPress={() => void capture()} loading={busy} disabled={!ready} />
    </View>
  );
}
