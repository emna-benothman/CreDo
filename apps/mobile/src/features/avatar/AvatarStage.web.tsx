/** Browser build (testing only): the same stage in an iframe. */
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { View } from "react-native";

import { apiOrigin } from "@/api/config";
import { brand, radius } from "@/ui/theme";

import { stageAppearance, StageCommand, StageEvent, StageHandle, StageProps } from "./stageTypes";

export const AvatarStage = forwardRef<StageHandle, StageProps>(function AvatarStage({ appearance, height = 300, onEvent }, ref) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const origin = apiOrigin();

  const post = useCallback((command: StageCommand) => {
    frame.current?.contentWindow?.postMessage(JSON.stringify({ v: 1, ...command }), origin);
  }, [origin]);
  useImperativeHandle(ref, () => ({ post }), [post]);
  useEffect(() => {
    if (ready) post({ type: "appearance", appearance: stageAppearance(appearance) });
  }, [ready, appearance, post]);

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || typeof event.data !== "string") return;
      const message = JSON.parse(event.data) as StageEvent;
      if (message.type === "ready" || message.type === "loaded") setReady(true);
      onEvent?.(message);
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [onEvent]);

  return (
    <View style={{ height, borderRadius: radius.card, overflow: "hidden", backgroundColor: brand.navy }}>
      <iframe ref={frame} title="Avatar" allow="autoplay" src={`${origin}/avatar/stage`} style={{ border: 0, width: "100%", height: "100%" }} />
    </View>
  );
});
