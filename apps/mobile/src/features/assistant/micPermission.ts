/** What the phone says about the microphone, reduced to what the screen must do. Free of any phone API, so it can be tested. */
export type MicState = "granted" | "ask" | "blocked";

/**
 * granted : record.
 * ask     : never asked, or asked and refused but the system will still show its question: explain, then ask.
 * blocked : refused, and iPhone/Android will not ask again: only Settings can change it.
 */
export function micState(response: { granted: boolean; status?: string; canAskAgain?: boolean }): MicState {
  if (response.granted) return "granted";
  if (response.status === "denied" && response.canAskAgain === false) return "blocked";
  return "ask";
}
