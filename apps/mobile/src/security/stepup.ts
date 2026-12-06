import { api, ApiError } from "@/api/client";

import { sign } from "./device";
import { confirmOwner } from "./localAuth";
import { OwnerNotConfirmed, runStepUp } from "./stepupFlow";

type Challenge = { challenge_id: string; message: string };

/**
 * Get a one-time challenge for exactly these parameters, confirm the phone's owner,
 * and return the signature to send with the request.
 */
export async function stepUp(action: string, params: Record<string, unknown>) {
  try {
    return await runStepUp({
      challenge: () => api.post<Challenge>("/stepup/challenges", { action, params }),
      confirmOwner: () => confirmOwner("Confirmez cette action CreDo"),
      sign,
    });
  } catch (error) {
    if (error instanceof OwnerNotConfirmed) throw new ApiError(0, error.check, error.message);
    throw error;
  }
}
