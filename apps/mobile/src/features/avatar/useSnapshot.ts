import { useCallback, useRef } from "react";

import { api } from "@/api/client";
import type { Appearance } from "@/api/types";

import type { StageEvent, StageHandle } from "./stageTypes";

/**
 * When the saved avatar has no picture yet, ask the 3D stage for one and store it, so that
 * lists and buttons show the same character.
 */
export function useSnapshot(stage: React.RefObject<StageHandle | null>, avatar: Appearance | undefined, done: () => void) {
  const wanted = useRef(false);
  const take = useCallback(() => {
    wanted.current = true;
    // Give the stage a moment to repaint the new colours before the picture.
    setTimeout(() => stage.current?.post({ type: "snapshot" }), 900);
  }, [stage]);
  const onEvent = useCallback((event: StageEvent) => {
    if (event.type === "loaded" && avatar?.saved && !avatar.snapshot) take();
    if (event.type === "snapshot" && event.image && wanted.current) {
      wanted.current = false;
      void api.put("/avatar/snapshot", { image: event.image }).then(done).catch(() => {});
    }
  }, [avatar?.saved, avatar?.snapshot, done, take]);
  return { take, onEvent };
}
