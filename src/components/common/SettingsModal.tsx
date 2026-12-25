import { For, Show } from "solid-js";
import { Check, ImagePlus, Palette, RotateCcw, Sparkles, Upload, X } from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import {
  GRADIENT_BACKGROUND_PRESETS,
  SOLID_BACKGROUND_PRESETS,
} from "@/lib/backgrounds";
import type { GlassMode, LangCode, ThemeMode } from "@/lib/types";
import {
  customBgImage,
  gitEnv,
  handleError,
  importCustomBackground,
  notify,
  prefs,
  previewPrefs,
  setGitEnv,
  setSettingsOpen,
  settingsOpen,
  t,
  updatePrefs,
} from "@/stores/appStore";
import { resetAllLayout } from "@/stores/layoutStore";

export function SettingsModal() {
  const glassOptions: { id: GlassMode; label: () => string; desc: () => string }[] = [
    { id: "liquid", label: () => t("glassLiquid"), desc: () => t("glassLiquidDesc") },
    { id: "frosted", label: () => t("glassFrosted"), desc: () => t("glassFrostedDesc") },
    { id: "solid", label: () => t("glassSolid"), desc: () => t("glassSolidDesc") },
  ];

  const themeOptions: { id: ThemeMode; label: () => string }[] = [
    { id: "system", label: () => t("themeSystem") },
    { id: "light", label: () => t("themeLight") },
    { id: "dark", label: () => t("themeDark") },
  ];

  const handleChooseImage = async () => {
    const selected = await open({
      multiple: false,
      directory: false,
      filters: [
        {
          name: t("imagesFilterName"),
          extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif"],
        },
      ],
    });
    if (typeof selected === "string") {
      await importCustomBackground(selected);
    }
  };

  const isCustomSolidColor = () => {
    if (prefs().backgroundKind !== "solid" || !prefs().backgroundValue) return false;
    const v = prefs().backgroundValue!.toLowerCase();
    return !SOLID_BACKGROUND_PRESETS.some((s) => s.color.toLowerCase() === v);
  };

  const isCustomImageActive = () =>
    prefs().backgroundKind === "image" && !!customBgImage();

  const bgOpacity = () => prefs().backgroundOpacity ?? 100;
  const bgOpacityPct = () =>
    Math.max(0, Math.min(100, ((bgOpacity() - 20) / 80) * 100));
  const bgBlur = () => prefs().backgroundBlur ?? 0;
  const bgBlurPct = () => Math.max(0, Math.min(100, (bgBlur() / 24) * 100));

  return (
    <Show when={settingsOpen()}>
      <div
        class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4"
        onClick={() => setSettingsOpen(false)}
      >
        <div
          class="modal-card glass-float flex max-h-[86vh] w-full max-w-2xl flex-col rounded-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Sticky Header */}
          <div
            class="flex shrink-0 items-center justify-between border-b px-5 py-3.5"
            style={{ "border-color": "var(--divider)" }}
          >
            <h3 class="flex items-center gap-2 text-[15px] font-semibold">
              <Sparkles size={16} style={{ color: "var(--accent)" }} />
              {t("settings")}
            </h3>
            <button class="glass-btn !p-1" onClick={() => setSettingsOpen(false)}>
              <X size={14} />
            </button>
          </div>

          {/* Scrollable Body */}
          <div class="flex-1 overflow-y-auto px-5 py-4 space-y-5">
            {/* App Background */}
            <div>
              <div class="mb-2 flex items-center justify-between gap-2">
                <div class="text-[12px] font-semibold text-[var(--text-secondary)]">
                  {t("appBackground")}
                </div>
                <div class="flex items-center gap-1.5">
                  <button
                    class="glass-btn !py-0.5 !px-2 text-[11px]"
                    onClick={() => void handleChooseImage()}
                  >
                    <Upload size={11} />
                    <span>{customBgImage() ? t("bgChangeImage") : t("bgChooseImage")}</span>
                  </button>
                  <Show when={prefs().backgroundKind !== "default"}>
                    <button
                      class="glass-btn !py-0.5 !px-2 text-[11px]"
                      onClick={() =>
                        void updatePrefs({
                          backgroundKind: "default",
                          backgroundValue: null,
                        })
                      }
                    >
                      <RotateCcw size={11} />
                      <span>{t("bgResetDefault")}</span>
                    </button>
                  </Show>
                </div>
              </div>

              {/* 4-column Built-in Wallpaper Preset Grid + Custom Image Card */}
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <For each={GRADIENT_BACKGROUND_PRESETS}>
                  {(preset) => {
                    const active = () =>
                      prefs().backgroundKind === "preset" && prefs().backgroundValue === preset.id;
                    return (
                      <button
                        type="button"
                        class={`bg-preset-card ${active() ? "active" : ""}`}
                        onClick={() =>
                          void updatePrefs({
                            backgroundKind: "preset",
                            backgroundValue: preset.id,
                          })
                        }
                      >
                        <div class="bg-preset-preview">
                          <img
                            src={preset.svgDataUrl}
                            alt={preset.name[prefs().lang]}
                            class="h-full w-full object-cover"
                            draggable={false}
                            decoding="async"
                          />
                          <Show when={active()}>
                            <span class="bg-check-badge">
                              <Check size={12} strokeWidth={3} />
                            </span>
                          </Show>
                        </div>
                        <div class="bg-preset-label">{preset.name[prefs().lang]}</div>
                      </button>
                    );
                  }}
                </For>

                {/* Slot 8: Custom Image Card */}
                <button
                  type="button"
                  class={`bg-preset-card ${isCustomImageActive() ? "active" : ""}`}
                  onClick={() => {
                    const img = customBgImage();
                    if (img && !isCustomImageActive()) {
                      void updatePrefs({
                        backgroundKind: "image",
                        backgroundValue: img.fileName,
                      });
                    } else {
                      void handleChooseImage();
                    }
                  }}
                >
                  <div
                    class="bg-preset-preview flex items-center justify-center"
                    style={{ background: "var(--glass-bg-subtle)" }}
                  >
                    <Show
                      when={customBgImage()}
                      fallback={
                        <div class="flex flex-col items-center gap-1 text-[var(--text-muted)]">
                          <ImagePlus size={18} />
                        </div>
                      }
                    >
                      {(img) => (
                        <img
                          src={img().dataUrl}
                          alt={t("bgCustomImage")}
                          class="h-full w-full object-cover"
                          draggable={false}
                        />
                      )}
                    </Show>
                    <Show when={isCustomImageActive()}>
                      <span class="bg-check-badge">
                        <Check size={12} strokeWidth={3} />
                      </span>
                    </Show>
                  </div>
                  <div class="bg-preset-label">{t("bgCustomImage")}</div>
                </button>
              </div>

              {/* Built-in Solid Colors + Custom Color Picker */}
              <div class="mt-3">
                <div class="mb-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                  {t("bgSolidColors")}
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <For each={SOLID_BACKGROUND_PRESETS}>
                    {(swatch) => {
                      const active = () =>
                        prefs().backgroundKind === "solid" &&
                        prefs().backgroundValue?.toLowerCase() === swatch.color.toLowerCase();
                      return (
                        <button
                          type="button"
                          class={`bg-solid-swatch ${active() ? "active" : ""}`}
                          style={{ background: swatch.color }}
                          title={swatch.name[prefs().lang]}
                          onClick={() =>
                            void updatePrefs({
                              backgroundKind: "solid",
                              backgroundValue: swatch.color,
                            })
                          }
                        >
                          <Show when={active()}>
                            <Check
                              size={12}
                              strokeWidth={3}
                              style={{ color: swatch.tone === "dark" ? "#ffffff" : "#0f172a" }}
                            />
                          </Show>
                        </button>
                      );
                    }}
                  </For>

                  {/* Custom color picker swatch */}
                  <label
                    class={`bg-solid-swatch cursor-pointer ${isCustomSolidColor() ? "active" : ""}`}
                    title={t("bgCustomColor")}
                    style={{
                      background: isCustomSolidColor()
                        ? prefs().backgroundValue!
                        : "conic-gradient(from 0deg, #f43f5e, #f59e0b, #10b981, #3b82f6, #8b5cf6, #f43f5e)",
                    }}
                  >
                    <Show when={!isCustomSolidColor()}>
                      <Palette size={12} style={{ color: "#ffffff", filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.5))" }} />
                    </Show>
                    <input
                      type="color"
                      class="sr-only"
                      value={
                        prefs().backgroundKind === "solid" && prefs().backgroundValue
                          ? prefs().backgroundValue!
                          : "#3b82f6"
                      }
                      onInput={(e) =>
                        previewPrefs({
                          backgroundKind: "solid",
                          backgroundValue: e.currentTarget.value,
                        })
                      }
                      onChange={(e) =>
                        void updatePrefs({
                          backgroundKind: "solid",
                          backgroundValue: e.currentTarget.value,
                        })
                      }
                    />
                  </label>
                </div>
              </div>

              {/* Background Intensity & Blur sliders (visible when a background is active) */}
              <Show when={prefs().backgroundKind !== "default"}>
                <div
                  class={`glass-slider-group mt-3 grid gap-x-5 gap-y-2 rounded-xl px-3.5 py-2 ${
                    prefs().backgroundKind === "solid"
                      ? "grid-cols-1"
                      : "grid-cols-1 sm:grid-cols-2"
                  }`}
                >
                  <label class="glass-slider-row flex min-w-0 items-center gap-2.5 text-[11.5px]">
                    <span class="shrink-0 text-[var(--text-secondary)]">{t("bgOpacity")}</span>
                    <input
                      type="range"
                      min={20}
                      max={100}
                      step={5}
                      class="glass-slider flex-1"
                      style={{ "--slider-pct": `${bgOpacityPct()}%` }}
                      value={bgOpacity()}
                      onInput={(e) =>
                        previewPrefs({ backgroundOpacity: Number(e.currentTarget.value) })
                      }
                      onChange={(e) =>
                        void updatePrefs({ backgroundOpacity: Number(e.currentTarget.value) })
                      }
                    />
                    <span class="glass-slider-value w-9 shrink-0 text-right font-mono text-[11px] text-[var(--text-muted)]">
                      {bgOpacity()}%
                    </span>
                  </label>

                  <Show when={prefs().backgroundKind !== "solid"}>
                    <label class="glass-slider-row flex min-w-0 items-center gap-2.5 text-[11.5px]">
                      <span class="shrink-0 text-[var(--text-secondary)]">{t("bgBlur")}</span>
                      <input
                        type="range"
                        min={0}
                        max={24}
                        step={1}
                        class="glass-slider flex-1"
                        style={{ "--slider-pct": `${bgBlurPct()}%` }}
                        value={bgBlur()}
                        onInput={(e) =>
                          previewPrefs({ backgroundBlur: Number(e.currentTarget.value) })
                        }
                        onChange={(e) =>
                          void updatePrefs({ backgroundBlur: Number(e.currentTarget.value) })
                        }
                      />
                      <span class="glass-slider-value w-9 shrink-0 text-right font-mono text-[11px] text-[var(--text-muted)]">
                        {bgBlur()}px
                      </span>
                    </label>
                  </Show>
                </div>
              </Show>
            </div>

            {/* Liquid Glass mode */}
            <div class="border-t pt-4" style={{ "border-color": "var(--divider)" }}>
              <div class="mb-1.5 text-[12px] font-semibold text-[var(--text-secondary)]">{t("glassMode")}</div>
              <div class="grid grid-cols-3 gap-2">
                {glassOptions.map((opt) => (
                  <button
                    class="glass-card rounded-xl p-2.5 text-left cursor-pointer transition-colors"
                    style={{
                      "border-color": prefs().glassMode === opt.id ? "var(--accent)" : undefined,
                      background: prefs().glassMode === opt.id ? "var(--accent-soft)" : undefined,
                    }}
                    onClick={() => void updatePrefs({ glassMode: opt.id })}
                  >
                    <div class="text-[12px] font-semibold">{opt.label()}</div>
                    <div class="mt-0.5 text-[10px] text-[var(--text-muted)] leading-snug">{opt.desc()}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Theme & Language */}
            <div class="grid grid-cols-2 gap-3">
              <div>
                <div class="mb-1.5 text-[12px] font-semibold text-[var(--text-secondary)]">{t("theme")}</div>
                <div class="flex gap-1 rounded-xl p-1" style={{ background: "var(--glass-bg-subtle)" }}>
                  {themeOptions.map((opt) => (
                    <button
                      class={`glass-pill-tab flex-1 justify-center text-[11.5px] ${prefs().theme === opt.id ? "active" : ""}`}
                      onClick={() => void updatePrefs({ theme: opt.id })}
                    >
                      {opt.label()}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div class="mb-1.5 text-[12px] font-semibold text-[var(--text-secondary)]">{t("language")}</div>
                <div class="flex gap-1 rounded-xl p-1" style={{ background: "var(--glass-bg-subtle)" }}>
                  {(["zh-CN", "en-US"] as LangCode[]).map((code) => (
                    <button
                      class={`glass-pill-tab flex-1 justify-center text-[11.5px] ${prefs().lang === code ? "active" : ""}`}
                      onClick={() => void updatePrefs({ lang: code })}
                    >
                      {code === "zh-CN" ? "中文" : "English"}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Font size, Word Diff & Fetch prune */}
            <div class="flex flex-wrap items-center justify-between gap-4">
              <label class="flex items-center gap-2 text-[12px]">
                <span class="text-[var(--text-secondary)]">{t("codeFontSize")}</span>
                <input
                  type="number"
                  min={10}
                  max={18}
                  class="glass-input w-16 !py-1"
                  value={prefs().fontSize}
                  onInput={(e) => void updatePrefs({ fontSize: Number(e.currentTarget.value) || 12 })}
                />
              </label>
              <label class="flex items-center gap-2 text-[12px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs().wordDiff ?? true}
                  onChange={(e) => void updatePrefs({ wordDiff: e.currentTarget.checked })}
                />
                {t("wordDiff")}
              </label>
              <label class="flex items-center gap-2 text-[12px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs().fetchPrune}
                  onChange={(e) => void updatePrefs({ fetchPrune: e.currentTarget.checked })}
                />
                {t("fetchPrune")}
              </label>
            </div>

            {/* Panel Layout */}
            <div
              class="flex items-center justify-between gap-3 border-t pt-3"
              style={{ "border-color": "var(--divider)" }}
            >
              <div class="text-[12px] font-semibold text-[var(--text-secondary)]">
                {t("resetLayout")}
              </div>
              <button
                type="button"
                class="glass-btn !py-1 !px-2.5 text-[11.5px]"
                onClick={() => {
                  resetAllLayout();
                  notify("info", t("layoutResetDone"));
                }}
              >
                <RotateCcw size={12} />
                <span>{t("resetLayout")}</span>
              </button>
            </div>

            {/* Git Executable */}
            <div class="border-t pt-3" style={{ "border-color": "var(--divider)" }}>
              <div class="mb-1 text-[12px] font-semibold text-[var(--text-secondary)]">{t("gitExecutable")}</div>
              <div class="font-mono text-[11px] text-[var(--text-muted)] mb-1.5">
                {gitEnv() ? `${gitEnv()?.gitPath} (${gitEnv()?.version})` : t("gitNotDetected")}
              </div>
              <div class="flex gap-1.5">
                <input
                  class="glass-input flex-1 font-mono text-[11.5px]"
                  placeholder={t("customGitPathPlaceholder")}
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  autocorrect="off"
                  value={prefs().customGitPath ?? ""}
                  onBlur={async (e) => {
                    const v = e.currentTarget.value.trim() || null;
                    try {
                      const info = await ipc.setCustomGitPath(v);
                      setGitEnv(info);
                      notify("success", t("gitUsingVersion", { version: info.version }));
                    } catch (err) {
                      handleError(err);
                    }
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </Show>
  );
}
