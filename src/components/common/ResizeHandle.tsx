import { createSignal, onCleanup, type JSX } from "solid-js";

export interface ResizeHandleProps {
  /** "vertical" renders a vertical bar to resize left/right width; "horizontal" renders a horizontal bar to resize top/bottom height. */
  orientation: "vertical" | "horizontal";
  /** "gap" replaces an 8px gap between glass panels; "inline" fits tightly inside a single card. */
  variant?: "gap" | "inline";
  class?: string;
  style?: JSX.CSSProperties;
  title?: string;
  onDragStart?: () => void;
  onDrag: (deltaPx: number) => void;
  onDragEnd?: () => void;
  onReset?: () => void;
  onStep?: (stepPx: number) => void;
}

export function ResizeHandle(props: ResizeHandleProps) {
  const [dragging, setDragging] = createSignal(false);
  let handleRef: HTMLDivElement | undefined;
  let activePointerId: number | null = null;
  let startCoord = 0;

  const isVertical = () => props.orientation === "vertical";
  const bodyClass = () => (isVertical() ? "is-resizing-col" : "is-resizing-row");

  const finishDrag = (notifyEnd: boolean) => {
    if (activePointerId === null) return;
    const pid = activePointerId;
    activePointerId = null;
    if (handleRef && handleRef.hasPointerCapture(pid)) {
      try {
        handleRef.releasePointerCapture(pid);
      } catch {
        // ignore
      }
    }
    setDragging(false);
    document.body.classList.remove("is-resizing-col", "is-resizing-row");
    if (notifyEnd) {
      props.onDragEnd?.();
    }
  };

  onCleanup(() => {
    finishDrag(false);
  });

  const handlePointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    activePointerId = e.pointerId;
    startCoord = isVertical() ? e.clientX : e.clientY;
    setDragging(true);
    document.body.classList.add(bodyClass());

    if (handleRef) {
      try {
        handleRef.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    props.onDragStart?.();
  };

  const handlePointerMove = (e: PointerEvent) => {
    if (activePointerId !== e.pointerId) return;
    const current = isVertical() ? e.clientX : e.clientY;
    props.onDrag(current - startCoord);
  };

  const handlePointerUp = (e: PointerEvent) => {
    if (activePointerId !== e.pointerId) return;
    finishDrag(true);
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 40 : 16;
    if (isVertical()) {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        props.onStep?.(-step);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        props.onStep?.(step);
      }
    } else {
      if (e.key === "ArrowUp") {
        e.preventDefault();
        props.onStep?.(-step);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        props.onStep?.(step);
      }
    }
    if (e.key === "Home") {
      e.preventDefault();
      props.onReset?.();
    }
  };

  return (
    <div
      ref={handleRef}
      role="separator"
      tabIndex={0}
      aria-orientation={props.orientation}
      title={props.title}
      class={`resize-handle ${
        isVertical() ? "resize-handle-vertical" : "resize-handle-horizontal"
      } ${props.variant === "inline" ? "resize-handle-inline" : "resize-handle-gap"} ${
        dragging() ? "dragging" : ""
      } ${props.class ?? ""}`}
      style={props.style}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onLostPointerCapture={handlePointerUp}
      onDblClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        props.onReset?.();
      }}
      onKeyDown={handleKeyDown}
    >
      <div class="resize-handle-bar" />
    </div>
  );
}
