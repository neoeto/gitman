import { createEffect, createSignal, onCleanup } from "solid-js";

export type SlidePhase = "open" | "opening" | "closing" | "closed";

/**
 * Coordinates a zero-reflow GPU panel slide:
 * - Opening: panel enters layout immediately (1 reflow) and plays a GPU transform/opacity slide-in.
 * - Closing: panel switches to an absolute overlay (1 reflow for siblings) and plays a GPU slide-out.
 */
export function createSlideState(
  isOpen: () => boolean,
  durationMs = 175
): () => SlidePhase {
  const [phase, setPhase] = createSignal<SlidePhase>(isOpen() ? "open" : "closed");
  let prev = isOpen();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clearTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  createEffect(() => {
    const next = isOpen();
    if (next === prev) return;
    prev = next;
    clearTimer();

    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setPhase(next ? "open" : "closed");
      return;
    }

    if (next) {
      setPhase("opening");
      timer = setTimeout(() => {
        timer = undefined;
        setPhase("open");
      }, durationMs);
    } else {
      setPhase("closing");
      timer = setTimeout(() => {
        timer = undefined;
        setPhase("closed");
      }, durationMs);
    }
  });

  onCleanup(clearTimer);
  return phase;
}
