import { useCallback, useEffect, useMemo, useRef } from "react";

import { api } from "@/api/client";

import type { ServerMessage } from "./voiceProtocol";

type Session = { token: string; url: string };
const READY_TIMEOUT_MS = 8000;

/**
 * The connection to the CreDo voice service: speech or text in, text, audio and prepared
 * actions out. The service never moves money; a prepared action arrives as a proposal that the
 * user confirms in the app, with the same signature as every other payment.
 * Connects on first use; a lost connection is replaced on the next message.
 */
export function useVoiceService(onMessage: (message: ServerMessage) => void) {
  const handler = useRef(onMessage);
  handler.current = onMessage;
  const socket = useRef<WebSocket | null>(null);
  const connecting = useRef<Promise<WebSocket> | null>(null);

  const open = useCallback(async (): Promise<WebSocket> => {
    if (socket.current?.readyState === WebSocket.OPEN) return socket.current;
    if (connecting.current) return connecting.current;
    const attempt = (async () => {
      const session = await api.post<Session>("/voice/session");
      return await new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(session.url);
        const fail = (reason: string) => { clearTimeout(timer); try { ws.close(); } catch { /* already closed */ } reject(new Error(reason)); };
        const timer = setTimeout(() => fail("voice_service_unreachable"), READY_TIMEOUT_MS);
        ws.onopen = () => ws.send(JSON.stringify({ type: "auth", token: session.token }));
        ws.onerror = () => fail("voice_service_unreachable");
        ws.onclose = () => { if (socket.current === ws) socket.current = null; };
        ws.onmessage = (event) => {
          let message: ServerMessage;
          try { message = JSON.parse(String(event.data)); } catch { return; }
          if (message.type === "ready") { clearTimeout(timer); socket.current = ws; resolve(ws); return; }
          handler.current(message);
        };
      });
    })();
    connecting.current = attempt;
    try { return await attempt; } finally { connecting.current = null; }
  }, []);

  const send = useCallback(async (message: object) => { (await open()).send(JSON.stringify(message)); }, [open]);

  useEffect(() => () => { socket.current?.close(); socket.current = null; }, []);

  // One stable object: callers put it in dependency lists.
  return useMemo(() => ({
    sendText: (text: string) => send({ type: "text", text }),
    sendAudio: (data: string, mime: string) => send({ type: "audio_file", mime, data }),
    interrupt: (turn?: number) => { if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: "interrupt", ...(turn ? { turn } : {}) })); },
    announceConfirmed: (id: string) => send({ type: "announce_confirmed", id }),
    close: () => { socket.current?.close(); socket.current = null; },
  }), [send]);
}
