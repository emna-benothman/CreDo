/**
 * The login greeting of a parent, as the phone plays it. No screen code here, so that it can be tested:
 * the ports are given by the component (the real API, the real audio) or by the test (fakes).
 *
 * The server decides everything: who gets a greeting (parents only), which bill, which amount, and that it is
 * given once per session (`claim` answers once, then null). The phone never decides the amount or the role.
 */
export type Greeting = {
  id: string;
  session_id: string;
  provider: "steg" | "sonede";
  provider_name: string;
  amount_millimes: number;
  amount: string;
  icon: "bolt" | "drop";
  title: string;
  body: string;
  display: string;
  spoken: string;
};
export type ServerAudio = { mime: string; data: string };

export type Ports = {
  claim(): Promise<Greeting | null>;
  /** The server voice (Gemini, held by the voice service), or null when there is none. */
  audio(): Promise<ServerAudio | null>;
  play(audio: ServerAudio): Promise<void>;
  /** The phone's own Tunisian/Arabic voice, reading the same text. */
  speak(text: string): Promise<void>;
  /** The toast, and a refresh of the notification center. */
  announce(greeting: Greeting): void;
};

export type Outcome = "none" | "server_voice" | "phone_voice" | "silent";

/**
 * Never throws and never blocks the caller for longer than the voice takes: call it without awaiting.
 * The toast comes first and does not depend on the voice; a voice that fails does not undo the toast.
 */
export async function runGreeting(ports: Ports): Promise<Outcome> {
  let greeting: Greeting | null = null;
  try {
    greeting = await ports.claim();
  } catch {
    return "none"; // offline or refused: nothing to say, nothing to show
  }
  if (!greeting) return "none";
  try {
    ports.announce(greeting);
  } catch { /* the voice does not depend on the toast */ }
  try {
    const audio = await ports.audio();
    if (audio) {
      await ports.play(audio);
      return "server_voice";
    }
  } catch { /* fall through to the phone's voice */ }
  try {
    await ports.speak(greeting.spoken);
    return "phone_voice";
  } catch {
    return "silent"; // the toast and the notification remain
  }
}
