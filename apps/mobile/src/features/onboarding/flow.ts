import { router } from "expo-router";

import type { Me } from "@/api/types";
import { useSession } from "@/session/SessionContext";

type Step = "codes" | "profile" | "avatar" | "face" | "child";

/**
 * The first-run path: recovery codes, profile (skipped when the questionnaire already gave it), avatar, then
 * the steps the answers asked for: registering the face, adding children. A teenager only sees the avatar.
 */
export function stepAfter(me: Me, from: Step): Step | null {
  const wants = me.next_steps ?? [];
  const answered = !!me.onboarding;
  switch (from) {
    case "codes": return answered ? "avatar" : "profile";
    case "profile": return "avatar";
    case "avatar": return wants.includes("face") ? "face" : wants.includes("add_child") ? "child" : null;
    case "face": return wants.includes("add_child") ? "child" : null;
    case "child": return null;
  }
}

export function useAdvance() {
  const { me, setOnboarding } = useSession();
  return (from: Step) => {
    const next = stepAfter(me!, from);
    setOnboarding(next);
    if (next) router.replace(`/onboarding/${next}`);
  };
}
