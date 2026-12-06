/**
 * The order of a sensitive action, free of any phone API so that it can be tested:
 * challenge from the server, then the phone's owner, then the device key. The server only
 * ever checks the signature; the outcome of the local check is never sent to it.
 */
export type OwnerCheck = "confirmed" | "cancelled" | "failed" | "no_lock";

export const OWNER_MESSAGE: Record<Exclude<OwnerCheck, "confirmed">, string> = {
  cancelled: "Confirmation annulée. Rien n’a été fait.",
  failed: "L’appareil n’a pas reconnu son propriétaire. Rien n’a été fait.",
  no_lock: "Activez un code de verrouillage sur ce téléphone : les actions sensibles l’exigent.",
};

export class OwnerNotConfirmed extends Error {
  check: Exclude<OwnerCheck, "confirmed">;

  constructor(check: Exclude<OwnerCheck, "confirmed">) {
    super(OWNER_MESSAGE[check]);
    this.check = check;
  }
}

/** What the operating system's answer means. A phone without any lock is refused. */
export function readOwnerCheck(hasLock: boolean, result?: { success: boolean; error?: string }): OwnerCheck {
  if (!hasLock) return "no_lock";
  if (result?.success === true) return "confirmed";
  return ["user_cancel", "system_cancel", "app_cancel", "user_fallback"].includes(result?.error ?? "") ? "cancelled" : "failed";
}

export async function runStepUp(steps: {
  challenge: () => Promise<{ challenge_id: string; message: string }>;
  confirmOwner: () => Promise<OwnerCheck>;
  sign: (message: string) => Promise<string>;
}) {
  const challenge = await steps.challenge();
  const check = await steps.confirmOwner();
  if (check !== "confirmed") throw new OwnerNotConfirmed(check);
  return { challenge_id: challenge.challenge_id, signature: await steps.sign(challenge.message) };
}
