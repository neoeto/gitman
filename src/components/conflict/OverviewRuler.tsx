import { For } from "solid-js";
import type { LiveRegion } from "./mergeExtensions";
import { t } from "@/stores/appStore";

interface OverviewRulerProps {
  regions: LiveRegion[];
  totalLines: number;
  activeRegionId: number | null;
  onJump: (regionId: number) => void;
}

function tickColor(r: LiveRegion): string {
  if (r.kind === "conflict") {
    return r.status === "unresolved"
      ? "var(--conflict-solid)"
      : r.status === "ignored"
      ? "var(--ignored-solid)"
      : "var(--resolved-solid)";
  }
  if (r.status === "ignored") return "var(--ignored-solid)";
  if (r.status === "manual") return "var(--manual-solid)";
  if (r.kind === "ours-only") return "var(--ours-solid)";
  if (r.kind === "theirs-only") return "var(--theirs-solid)";
  return "var(--resolved-solid)";
}

export function OverviewRuler(props: OverviewRulerProps) {
  const nonEqual = () => props.regions.filter((r) => r.kind !== "equal");

  return (
    <div
      class="relative h-full w-3 shrink-0 select-none"
      style={{
        background: "rgba(128, 128, 128, 0.04)",
        "border-left": "1px solid var(--divider)",
        contain: "strict",
      }}
      title={t("conflicts")}
    >
      <For each={nonEqual()}>
        {(r) => {
          const total = () => Math.max(1, props.totalLines);
          const topPct = () => Math.max(0, Math.min(98, (r.startLine / total()) * 100));
          const heightPct = () => {
            const len = Math.max(1, r.endLine - r.startLine);
            return Math.max(1.2, Math.min(100 - topPct(), (len / total()) * 100));
          };
          const isActive = () => props.activeRegionId === r.id;
          return (
            <button
              type="button"
              class="absolute left-[1px] right-[1px] rounded-[2px] transition-opacity cursor-pointer hover:brightness-110"
              style={{
                top: `${topPct()}%`,
                height: `${heightPct()}%`,
                "min-height": r.kind === "conflict" ? "5px" : "3px",
                background: tickColor(r),
                opacity: isActive() ? 1 : r.kind === "conflict" && r.status === "unresolved" ? 0.92 : 0.65,
                outline: isActive() ? "1.5px solid var(--text-primary)" : "none",
                "z-index": isActive() ? 10 : r.kind === "conflict" ? 5 : 2,
              }}
              onClick={() => props.onJump(r.id)}
              title={t("overviewRulerLine", {
                kind:
                  r.kind === "conflict"
                    ? t("conflictLabel")
                    : r.kind === "ours-only"
                    ? t("regionOursOnly")
                    : r.kind === "theirs-only"
                    ? t("regionTheirsOnly")
                    : r.kind === "both-same"
                    ? t("regionBothSame")
                    : r.kind,
                line: r.startLine + 1,
              })}
            />
          );
        }}
      </For>
    </div>
  );
}
