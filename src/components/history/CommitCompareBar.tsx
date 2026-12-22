import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import {
  ArrowLeftRight,
  ArrowRight,
  GitBranch,
  GitCommitHorizontal,
  GitCompareArrows,
  Globe,
  Loader2,
  RefreshCw,
  Tag,
  X,
} from "lucide-solid";
import type { CompareMode } from "@/lib/types";
import {
  busyTask,
  historyRows,
  refs,
  remotes,
  repoStatus,
  resolveFallbackRemoteRef,
  resolveRemoteRefForLocal,
  t,
} from "@/stores/appStore";

interface RevOption {
  value: string;
  label: string;
  sublabel?: string;
  group: "head" | "local" | "tag" | "remote" | "commit";
}

interface RevPickerProps {
  kind: "base" | "target";
  badge: string;
  value: string;
  placeholder: string;
  onChange: (val: string) => void;
  onPick: (val: string) => void;
  onSubmit: () => void;
}

function RevPicker(props: RevPickerProps) {
  let rootRef: HTMLDivElement | undefined;
  const [open, setOpen] = createSignal(false);

  const handleDocPointerDown = (e: PointerEvent) => {
    if (rootRef && !rootRef.contains(e.target as Node)) {
      setOpen(false);
    }
  };

  onMount(() => {
    document.addEventListener("pointerdown", handleDocPointerDown);
  });

  onCleanup(() => {
    document.removeEventListener("pointerdown", handleDocPointerDown);
  });

  const options = createMemo<RevOption[]>(() => {
    const q = props.value.trim().toLowerCase();
    const list: RevOption[] = [];

    if (!q || "head".includes(q)) {
      list.push({ value: "HEAD", label: "HEAD", sublabel: t("compareCurrentHead"), group: "head" });
    }

    const allRefs = refs();
    for (const r of allRefs) {
      if (r.kind !== "local") continue;
      if (!q || r.name.toLowerCase().includes(q) || r.oid.toLowerCase().startsWith(q)) {
        list.push({
          value: r.name,
          label: r.name,
          sublabel: r.oid.slice(0, 7),
          group: "local",
        });
      }
    }
    for (const r of allRefs) {
      if (r.kind !== "tag") continue;
      if (!q || r.name.toLowerCase().includes(q) || r.oid.toLowerCase().startsWith(q)) {
        list.push({
          value: r.name,
          label: r.name,
          sublabel: r.oid.slice(0, 7),
          group: "tag",
        });
      }
    }
    for (const r of allRefs) {
      if (r.kind !== "remote") continue;
      if (!q || r.name.toLowerCase().includes(q) || r.oid.toLowerCase().startsWith(q)) {
        list.push({
          value: r.name,
          label: r.name,
          sublabel: r.oid.slice(0, 7),
          group: "remote",
        });
      }
    }

    let commitCount = 0;
    for (const row of historyRows()) {
      if (commitCount >= 20) break;
      if (
        !q ||
        row.shortOid.toLowerCase().includes(q) ||
        row.oid.toLowerCase().startsWith(q) ||
        row.summary.toLowerCase().includes(q) ||
        row.authorName.toLowerCase().includes(q)
      ) {
        list.push({
          value: row.oid,
          label: row.shortOid,
          sublabel: row.summary,
          group: "commit",
        });
        commitCount++;
      }
    }

    return list.slice(0, 40);
  });

  const isBase = () => props.kind === "base";

  return (
    <div ref={rootRef} class="relative flex min-w-0 flex-1 items-center">
      <span
        class="pointer-events-none absolute left-2 z-10 rounded px-1 py-[1px] font-mono text-[9.5px] font-bold tracking-wide"
        style={{
          background: isBase() ? "var(--purple-soft)" : "var(--accent-soft)",
          color: isBase() ? "var(--purple)" : "var(--accent)",
        }}
      >
        {props.badge}
      </span>
      <input
        class={`glass-input w-full !py-1 text-[11.5px] font-mono ${
          props.badge.length <= 4 ? "!pl-12" : "!pl-16"
        }`}
        placeholder={props.placeholder}
        autocomplete="off"
        autocapitalize="off"
        spellcheck={false}
        autocorrect="off"
        value={props.value}
        onFocus={() => setOpen(true)}
        onInput={(e) => {
          props.onChange(e.currentTarget.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            setOpen(false);
            props.onSubmit();
          } else if (e.key === "Escape") {
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />

      <Show when={open() && options().length > 0}>
        <div
          class="glass-float absolute top-full left-0 right-0 z-40 mt-1 max-h-60 overflow-y-auto rounded-xl p-1"
          style={{ "min-width": "240px" }}
        >
          <For each={options()}>
            {(opt) => (
              <button
                type="button"
                class="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[11.5px] cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setOpen(false);
                  props.onPick(opt.value);
                }}
              >
                <Show when={opt.group === "head" || opt.group === "local"}>
                  <GitBranch size={11} class="shrink-0" style={{ color: "var(--accent)" }} />
                </Show>
                <Show when={opt.group === "tag"}>
                  <Tag size={11} class="shrink-0" style={{ color: "var(--warning)" }} />
                </Show>
                <Show when={opt.group === "remote"}>
                  <Globe size={11} class="shrink-0" style={{ color: "var(--purple)" }} />
                </Show>
                <Show when={opt.group === "commit"}>
                  <GitCommitHorizontal size={11} class="shrink-0 opacity-65" />
                </Show>
                <span class="shrink-0 font-mono text-[11px] font-medium text-[var(--text-primary)]">
                  {opt.label}
                </span>
                <Show when={opt.sublabel}>
                  <span class="truncate text-[10.5px] text-[var(--text-muted)]">
                    {opt.sublabel}
                  </span>
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

export interface CommitCompareBarProps {
  baseRev: string;
  targetRev: string;
  mode: CompareMode;
  loading: boolean;
  fetching?: boolean;
  onBaseChange: (rev: string) => void;
  onTargetChange: (rev: string) => void;
  onSelectBase: (rev: string) => void;
  onSelectTarget: (rev: string) => void;
  onRunCompare: () => void;
  onCompareUpstream?: () => void;
  onFetchRefresh?: () => void;
  onSwap: () => void;
  onModeChange: (mode: CompareMode) => void;
  onClose: () => void;
}

export function CommitCompareBar(props: CommitCompareBarProps) {
  const canRun = () => !!props.baseRev.trim() && !!props.targetRev.trim();
  const quickRemoteRef = createMemo(() => {
    const branch = repoStatus()?.branch;
    return resolveRemoteRefForLocal(branch) ?? resolveFallbackRemoteRef();
  });
  const currentBranchLabel = () => repoStatus()?.branch || "HEAD";
  const isAlreadyComparingRemote = () => {
    const rem = quickRemoteRef();
    if (!rem) return false;
    return (
      props.baseRev.trim() === rem &&
      (props.targetRev.trim() === currentBranchLabel() || props.targetRev.trim() === "HEAD")
    );
  };

  return (
    <div
      class="glass-content mb-2 flex shrink-0 flex-col gap-1.5 rounded-xl px-2.5 py-2"
      style={{
        "border-color": "var(--accent-soft)",
      }}
    >
      <div class="flex flex-wrap items-center gap-1.5">
        <div class="flex items-center gap-1.5 pr-1 text-[11.5px] font-semibold text-[var(--accent)]">
          <GitCompareArrows size={14} />
          <span class="hidden sm:inline">{t("compareCommits")}</span>
        </div>

        <RevPicker
          kind="base"
          badge={t("badgeBase")}
          value={props.baseRev}
          placeholder={t("compareBasePlaceholder")}
          onChange={props.onBaseChange}
          onPick={props.onSelectBase}
          onSubmit={props.onRunCompare}
        />

        <button
          type="button"
          class="glass-btn !p-1.5 shrink-0"
          title={t("compareSwap")}
          disabled={!props.baseRev.trim() && !props.targetRev.trim()}
          onClick={props.onSwap}
        >
          <ArrowLeftRight size={12} />
        </button>

        <RevPicker
          kind="target"
          badge={t("badgeTarget")}
          value={props.targetRev}
          placeholder={t("compareTargetPlaceholder")}
          onChange={props.onTargetChange}
          onPick={props.onSelectTarget}
          onSubmit={props.onRunCompare}
        />

        {/* Two-dot / Three-dot mode switch */}
        <div
          class="inline-flex shrink-0 items-center rounded-lg p-0.5 text-[10.5px]"
          style={{ background: "var(--glass-pill-bg)" }}
        >
          <button
            type="button"
            class={`rounded-md px-2 py-0.5 font-mono cursor-pointer transition-colors ${
              props.mode === "two-dot" ? "font-semibold" : "opacity-65 hover:opacity-100"
            }`}
            style={{
              background: props.mode === "two-dot" ? "var(--accent-soft)" : undefined,
              color: props.mode === "two-dot" ? "var(--accent)" : undefined,
            }}
            title={t("compareTwoDotHint")}
            onClick={() => props.onModeChange("two-dot")}
          >
            A..B
          </button>
          <button
            type="button"
            class={`rounded-md px-2 py-0.5 font-mono cursor-pointer transition-colors ${
              props.mode === "three-dot" ? "font-semibold" : "opacity-65 hover:opacity-100"
            }`}
            style={{
              background: props.mode === "three-dot" ? "var(--accent-soft)" : undefined,
              color: props.mode === "three-dot" ? "var(--accent)" : undefined,
            }}
            title={t("compareThreeDotHint")}
            onClick={() => props.onModeChange("three-dot")}
          >
            A...B
          </button>
        </div>

        <Show when={props.onCompareUpstream && quickRemoteRef() && !isAlreadyComparingRemote()}>
          <button
            type="button"
            class="glass-btn !py-1 !px-2 text-[11px] shrink-0"
            style={{ color: "var(--purple)" }}
            title={`${t("compareWithRemote")}: ${quickRemoteRef()} → ${currentBranchLabel()}`}
            onClick={() => props.onCompareUpstream?.()}
          >
            <Globe size={11} />
            <span class="hidden md:inline">{t("compareWithUpstream")}</span>
          </button>
        </Show>

        <Show when={props.onFetchRefresh && remotes().length > 0}>
          <button
            type="button"
            class="glass-btn !py-1 !px-2 text-[11px] shrink-0"
            disabled={props.fetching || !!busyTask()}
            title={t("compareFetchRefreshHint")}
            onClick={() => props.onFetchRefresh?.()}
          >
            <Show
              when={props.fetching}
              fallback={<RefreshCw size={11} />}
            >
              <Loader2 size={11} class="animate-spin" />
            </Show>
            <span class="hidden lg:inline">{t("compareFetchRefresh")}</span>
          </button>
        </Show>

        <button
          type="button"
          class="glass-btn glass-btn-primary !py-1 !px-2.5 text-[11.5px] shrink-0"
          disabled={!canRun() || props.loading}
          onClick={props.onRunCompare}
        >
          <Show when={props.loading} fallback={<ArrowRight size={12} />}>
            <Loader2 size={12} class="animate-spin" />
          </Show>
          <span>{t("compareRun")}</span>
        </button>

        <button
          type="button"
          class="glass-btn !p-1 shrink-0"
          title={t("compareExit")}
          onClick={props.onClose}
        >
          <X size={13} />
        </button>
      </div>

      <Show when={props.baseRev.trim() && !props.targetRev.trim()}>
        <div class="flex items-center gap-1.5 pl-0.5 text-[11px] text-[var(--text-muted)]">
          <span
            class="h-1.5 w-1.5 rounded-full"
            style={{ background: "var(--accent)" }}
          />
          <span>{t("comparePickTargetHint")}</span>
        </div>
      </Show>
    </div>
  );
}
