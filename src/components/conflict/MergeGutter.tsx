import { createMemo, For, Show } from "solid-js";
import { Check, ChevronsLeft, ChevronsRight, Plus, X } from "lucide-solid";
import type { RegionAction, RegionStatus } from "@/lib/merge3";
import type { LiveRegion } from "./mergeExtensions";
import { t } from "@/stores/appStore";

export interface GutterGeometryItem {
  id: number;
  kind: LiveRegion["kind"];
  status: RegionStatus;
  sourceTop: number;
  sourceBottom: number;
  targetTop: number;
  targetBottom: number;
}

interface MergeGutterProps {
  /** Which side connects into the center Result pane */
  side: "left" | "right";
  height: number;
  items: GutterGeometryItem[];
  activeRegionId: number | null;
  onAction: (regionId: number, action: RegionAction) => void;
  onSelect: (regionId: number) => void;
}

const GUTTER_WIDTH = 52;

function getRibbonColor(
  side: "left" | "right",
  kind: LiveRegion["kind"],
  status: RegionStatus,
  isActive: boolean
): { fill: string; stroke: string } | null {
  if (kind === "equal") return null;
  if (side === "left" && kind === "theirs-only") return null;
  if (side === "right" && kind === "ours-only") return null;

  if (kind === "conflict") {
    if (status === "unresolved") {
      return {
        fill: isActive ? "var(--conflict-ribbon-active)" : "var(--conflict-ribbon)",
        stroke: "var(--conflict-border)",
      };
    }
    const acceptedThisSide =
      (side === "left" && (status === "resolved-ours" || status === "resolved-both-ot" || status === "resolved-both-to")) ||
      (side === "right" && (status === "resolved-theirs" || status === "resolved-both-ot" || status === "resolved-both-to"));
    if (acceptedThisSide) {
      return {
        fill: "var(--resolved-ribbon)",
        stroke: "var(--resolved-border)",
      };
    }
    return {
      fill: "var(--ignored-ribbon)",
      stroke: "var(--ignored-solid)",
    };
  }

  if (status === "ignored") {
    return { fill: "var(--ignored-ribbon)", stroke: "var(--ignored-solid)" };
  }

  if (side === "left") {
    return {
      fill: isActive ? "var(--ours-ribbon-active)" : "var(--ours-ribbon)",
      stroke: "var(--ours-border)",
    };
  }
  return {
    fill: isActive ? "var(--theirs-ribbon-active)" : "var(--theirs-ribbon)",
    stroke: "var(--theirs-border)",
  };
}

function buildRibbonPath(
  side: "left" | "right",
  sTop: number,
  sBot: number,
  tTop: number,
  tBot: number
): string {
  const xStart = side === "left" ? 0 : GUTTER_WIDTH;
  const xEnd = side === "left" ? GUTTER_WIDTH : 0;
  const cp1 = xStart + (xEnd - xStart) * 0.45;
  const cp2 = xStart + (xEnd - xStart) * 0.55;
  return [
    `M ${xStart} ${sTop}`,
    `C ${cp1} ${sTop}, ${cp2} ${tTop}, ${xEnd} ${tTop}`,
    `L ${xEnd} ${tBot}`,
    `C ${cp2} ${tBot}, ${cp1} ${sBot}, ${xStart} ${sBot}`,
    "Z",
  ].join(" ");
}

export function MergeGutter(props: MergeGutterProps) {
  const visibleItems = createMemo(() => {
    const h = props.height;
    if (h <= 0) return [];
    return props.items.filter((it) => {
      if (it.kind === "equal") return false;
      if (props.side === "left" && it.kind === "theirs-only") return false;
      if (props.side === "right" && it.kind === "ours-only") return false;
      const minY = Math.min(it.sourceTop, it.targetTop);
      const maxY = Math.max(it.sourceBottom, it.targetBottom);
      return maxY >= -40 && minY <= h + 40;
    });
  });

  const canShowAccept = (it: GutterGeometryItem): boolean => {
    if (it.kind === "conflict") {
      if (it.status === "unresolved") return true;
      if (props.side === "left" && it.status === "resolved-theirs") return true;
      if (props.side === "right" && it.status === "resolved-ours") return true;
      if (it.status === "ignored" || it.status === "resolved-base") return true;
      return false;
    }
    return it.status === "unresolved" || it.status === "ignored";
  };

  const isAppendMode = (it: GutterGeometryItem): boolean => {
    if (it.kind !== "conflict") return false;
    return (
      (props.side === "left" && it.status === "resolved-theirs") ||
      (props.side === "right" && it.status === "resolved-ours")
    );
  };

  const isAcceptedThisSide = (it: GutterGeometryItem): boolean => {
    if (it.kind === "both-same") return it.status === "resolved-both-same";
    if (props.side === "left") {
      return (
        it.status === "resolved-ours" ||
        it.status === "resolved-both-ot" ||
        it.status === "resolved-both-to"
      );
    }
    return (
      it.status === "resolved-theirs" ||
      it.status === "resolved-both-ot" ||
      it.status === "resolved-both-to"
    );
  };

  return (
    <div
      class="relative shrink-0 select-none overflow-hidden"
      style={{
        width: `${GUTTER_WIDTH}px`,
        background: "rgba(128, 128, 128, 0.03)",
        "border-left": "1px solid var(--divider)",
        "border-right": "1px solid var(--divider)",
        contain: "layout style",
      }}
    >
      {/* Bezier SVG connector ribbons */}
      <svg
        width={GUTTER_WIDTH}
        height={Math.max(1, props.height)}
        class="pointer-events-none absolute inset-0"
      >
        <For each={visibleItems()}>
          {(it) => {
            const isActive = () => props.activeRegionId === it.id;
            const col = () => getRibbonColor(props.side, it.kind, it.status, isActive());
            return (
              <Show when={col()}>
                {(c) => (
                  <g>
                    <path
                      d={buildRibbonPath(
                        props.side,
                        it.sourceTop,
                        it.sourceBottom,
                        it.targetTop,
                        it.targetBottom
                      )}
                      fill={c().fill}
                      stroke={c().stroke}
                      stroke-width={isActive() ? 1.2 : 0.7}
                      opacity={it.status === "ignored" ? 0.55 : 1}
                    />
                  </g>
                )}
              </Show>
            );
          }}
        </For>
      </svg>

      {/* Per-block interactive buttons */}
      <For each={visibleItems()}>
        {(it) => {
          const isActive = () => props.activeRegionId === it.id;
          const btnTop = () => {
            const pinned = Math.max(2, it.sourceTop + 2);
            const rideOut = Math.min(pinned, it.sourceBottom - 20);
            return Math.min(Math.max(2, props.height - 22), rideOut);
          };
          const showButtons = () => it.sourceBottom >= 0 && it.sourceTop <= props.height;
          const accentColor = () =>
            it.kind === "conflict" && it.status === "unresolved"
              ? "var(--conflict-solid)"
              : props.side === "left"
              ? "var(--ours-solid)"
              : "var(--theirs-solid)";

          return (
            <Show when={showButtons()}>
              <div
                class="absolute left-0 right-0 top-0 flex items-center justify-center gap-0.5 px-0.5"
                style={{
                  transform: `translate3d(0, ${btnTop()}px, 0)`,
                  "z-index": isActive() ? 10 : 5,
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onSelect(it.id);
                }}
              >
                <Show when={canShowAccept(it)}>
                  <Show when={props.side === "left"}>
                    <button
                      class="flex h-[18px] w-[18px] items-center justify-center rounded border text-white shadow-sm transition-transform hover:scale-110 active:scale-95 cursor-pointer"
                      style={{
                        background: accentColor(),
                        "border-color": "rgba(255,255,255,0.4)",
                      }}
                      title={isAppendMode(it) ? t("appendOurs") : t("acceptOurs")}
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onAction(
                          it.id,
                          isAppendMode(it) ? "append-ours" : "accept-ours"
                        );
                      }}
                    >
                      {isAppendMode(it) ? <Plus size={10} /> : <ChevronsRight size={11} />}
                    </button>
                    <button
                      class="flex h-[18px] w-[18px] items-center justify-center rounded border transition-transform hover:scale-110 active:scale-95 cursor-pointer"
                      style={{
                        background: "var(--glass-content-bg)",
                        "border-color": "var(--divider)",
                        color: "var(--text-muted)",
                      }}
                      title={t("ignoreChunk")}
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onAction(it.id, "ignore-ours");
                      }}
                    >
                      <X size={10} />
                    </button>
                  </Show>
                  <Show when={props.side === "right"}>
                    <button
                      class="flex h-[18px] w-[18px] items-center justify-center rounded border transition-transform hover:scale-110 active:scale-95 cursor-pointer"
                      style={{
                        background: "var(--glass-content-bg)",
                        "border-color": "var(--divider)",
                        color: "var(--text-muted)",
                      }}
                      title={t("ignoreChunk")}
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onAction(it.id, "ignore-theirs");
                      }}
                    >
                      <X size={10} />
                    </button>
                    <button
                      class="flex h-[18px] w-[18px] items-center justify-center rounded border text-white shadow-sm transition-transform hover:scale-110 active:scale-95 cursor-pointer"
                      style={{
                        background: accentColor(),
                        "border-color": "rgba(255,255,255,0.4)",
                      }}
                      title={isAppendMode(it) ? t("appendTheirs") : t("acceptTheirs")}
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onAction(
                          it.id,
                          isAppendMode(it) ? "append-theirs" : "accept-theirs"
                        );
                      }}
                    >
                      {isAppendMode(it) ? <Plus size={10} /> : <ChevronsLeft size={11} />}
                    </button>
                  </Show>
                </Show>

                <Show when={!canShowAccept(it) && isAcceptedThisSide(it)}>
                  <span
                    class="flex h-[16px] w-[16px] items-center justify-center rounded-full"
                    style={{
                      background: "var(--resolved-bg)",
                      color: "var(--resolved-solid)",
                    }}
                    title={t("resolvedTag")}
                  >
                    <Check size={10} />
                  </span>
                </Show>
              </div>
            </Show>
          );
        }}
      </For>
    </div>
  );
}
