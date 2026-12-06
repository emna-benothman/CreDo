import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";
import type { IOSWebViewProps, WebViewMessageEvent } from "react-native-webview/lib/WebViewTypes";

import { api } from "@/api/client";
import { apiOrigin } from "@/api/config";
import { Button, Mute } from "@/ui/components";
import { brand, radius } from "@/ui/theme";

import { FATAL_STAGE_ERRORS, stageAppearance, StageCommand, StageEvent, StageHandle, StageProps } from "./stageTypes";

// The library's combined prop type reduces to `never` under this TypeScript version.
type Messenger = { postMessage(message: string): void };
const Web = WebView as unknown as React.ComponentType<IOSWebViewProps & { ref?: React.Ref<Messenger> }>;

const SLOW_MS = 30_000;
/** Told to the server so that a failure on a phone can be read on the computer. */
const report = (event: string, detail = "") => void api.post("/avatar/diagnostics", { event, detail: detail.slice(0, 400) }, { auth: false }).catch(() => {});

/** The 3D stage served by our backend, in a WebView. It receives appearance and animation only. */
export const AvatarStage = forwardRef<StageHandle, StageProps>(function AvatarStage({ appearance, height = 300, onEvent }, ref) {
  const web = useRef<Messenger>(null);
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const loaded = useRef(false);
  const terminations = useRef(0);
  const origin = apiOrigin();

  const post = useCallback((command: StageCommand) => web.current?.postMessage(JSON.stringify({ v: 1, ...command })), []);
  useImperativeHandle(ref, () => ({ post }), [post]);
  useEffect(() => {
    if (ready) post({ type: "appearance", appearance: stageAppearance(appearance) });
  }, [ready, appearance, post]);

  useEffect(() => {
    loaded.current = false;
    setSlow(false);
    const timer = setTimeout(() => {
      if (!loaded.current) { setSlow(true); report("app_slow_load", origin); }
    }, SLOW_MS);
    return () => clearTimeout(timer);
  }, [attempt, origin]);

  const restart = useCallback(() => { setFailure(null); setReady(false); setAttempt((a) => a + 1); }, []);
  const fail = useCallback((why: string) => {
    setFailure(why);
    report("app_failed", why);
    onEvent?.({ v: 1, type: "error", code: "load_failed" });
  }, [onEvent]);

  return (
    <View style={{ height, borderRadius: radius.card, overflow: "hidden", backgroundColor: brand.navy }}>
      {failure ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 16, gap: 8 }}>
          <Mute center color={brand.white}>L’avatar 3D n’a pas pu s’afficher : {failure}</Mute>
          <Button label="Réessayer" variant="glass" small onPress={() => { terminations.current = 0; restart(); }} />
        </View>
      ) : (
        <Web
          key={attempt}
          ref={web}
          source={{ uri: `${origin}/avatar/stage` }}
          style={{ flex: 1, backgroundColor: brand.navy }}
          originWhitelist={["http://*", "https://*"]}
          // Never let the stage navigate anywhere else.
          onShouldStartLoadWithRequest={(request: { url: string }) => request.url.startsWith(origin) || request.url.startsWith("about:")}
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          scrollEnabled={false}
          bounces={false}
          onError={(event: { nativeEvent: { description?: string } }) => fail(event.nativeEvent.description || "page injoignable")}
          onHttpError={(event: { nativeEvent: { statusCode: number } }) => fail(`le serveur répond ${event.nativeEvent.statusCode}`)}
          // iOS ends the page when it lacks memory. Reload once, then stop: never loop.
          onContentProcessDidTerminate={() => {
            terminations.current += 1;
            report("app_process_ended", String(terminations.current));
            if (terminations.current > 1) fail("le téléphone a fermé la vue 3D (mémoire)");
            else restart();
          }}
          onMessage={(event: WebViewMessageEvent) => {
            let message: StageEvent;
            try { message = JSON.parse(event.nativeEvent.data); } catch { return; }
            if (message.type === "ready" || message.type === "loaded") setReady(true);
            if (message.type === "loaded") { loaded.current = true; setSlow(false); }
            if (message.type === "error" && FATAL_STAGE_ERRORS.includes(message.code ?? "")) {
              setFailure(`${message.code} ${message.detail ?? ""}`.trim());
            }
            onEvent?.(message);
          }}
        />
      )}
      {slow && !failure && (
        <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, padding: 8, alignItems: "center", gap: 6, backgroundColor: "rgba(7,24,43,0.85)" }}>
          <Mute size={11.5} center color={brand.white}>Le chargement de l’avatar est long. Le téléphone et l’ordinateur sont-ils sur le même Wi-Fi ?</Mute>
          <Button label="Recharger l’avatar" variant="glass" small onPress={restart} />
        </View>
      )}
    </View>
  );
});
