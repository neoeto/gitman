import { Show } from "solid-js";
import { Sparkles, X } from "lucide-solid";
import { ipc } from "@/lib/ipc";
import type { GlassMode, LangCode, ThemeMode } from "@/lib/types";
import {
  gitEnv,
  handleError,
  notify,
  prefs,
  setGitEnv,
  setSettingsOpen,
  settingsOpen,
  t,
  updatePrefs,
} from "@/stores/appStore";

export function SettingsModal() {
  const glassOptions: { id: GlassMode; label: () => string; desc: string }[] = [
    { id: "liquid", label: () => t("glassLiquid"), desc: "Native vibrancy + specular rim + lens refraction" },
    { id: "frosted", label: () => t("glassFrosted"), desc: "Native vibrancy + clean blur (balanced GPU)" },
    { id: "solid", label: () => t("glassSolid"), desc: "Opaque flat theme (zero blur overhead)" },
  ];

  const themeOptions: { id: ThemeMode; label: () => string }[] = [
    { id: "system", label: () => t("themeSystem") },
    { id: "light", label: () => t("themeLight") },
    { id: "dark", label: () => t("themeDark") },
  ];

  return (
    <Show when={settingsOpen()}>
      <div
        class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
        onClick={() => setSettingsOpen(false)}
      >
        <div class="modal-card glass-float w-full max-w-lg rounded-2xl p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
          <div class="flex items-center justify-between">
            <h3 class="flex items-center gap-2 text-[15px] font-semibold">
              <Sparkles size={16} style={{ color: "var(--accent)" }} />
              {t("settings")}
            </h3>
            <button class="glass-btn !p-1" onClick={() => setSettingsOpen(false)}>
              <X size={14} />
            </button>
          </div>

          {/* Liquid Glass mode */}
          <div>
            <div class="mb-1.5 text-[12px] font-semibold text-[var(--text-secondary)]">{t("glassMode")}</div>
            <div class="grid grid-cols-3 gap-2">
              {glassOptions.map((opt) => (
                <button
                  class="glass-panel rounded-xl p-2.5 text-left cursor-pointer transition-all"
                  style={{
                    "border-color": prefs().glassMode === opt.id ? "var(--accent)" : undefined,
                    background: prefs().glassMode === opt.id ? "var(--accent-soft)" : undefined,
                  }}
                  onClick={() => void updatePrefs({ glassMode: opt.id })}
                >
                  <div class="text-[12px] font-semibold">{opt.label()}</div>
                  <div class="mt-0.5 text-[10px] text-[var(--text-muted)] leading-snug">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Theme */}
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

          {/* Font size & Fetch prune */}
          <div class="flex items-center justify-between gap-4">
            <label class="flex items-center gap-2 text-[12px]">
              <span class="text-[var(--text-secondary)]">Code Font Size:</span>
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
                checked={prefs().fetchPrune}
                onChange={(e) => void updatePrefs({ fetchPrune: e.currentTarget.checked })}
              />
              Fetch with --prune
            </label>
          </div>

          {/* Git Executable */}
          <div class="border-t pt-3" style={{ "border-color": "var(--divider)" }}>
            <div class="mb-1 text-[12px] font-semibold text-[var(--text-secondary)]">Git Executable</div>
            <div class="font-mono text-[11px] text-[var(--text-muted)] mb-1.5">
              {gitEnv() ? `${gitEnv()?.gitPath} (${gitEnv()?.version})` : "Not detected"}
            </div>
            <div class="flex gap-1.5">
              <input
                class="glass-input flex-1 font-mono text-[11.5px]"
                placeholder="Custom git path (optional)"
                value={prefs().customGitPath ?? ""}
                onBlur={async (e) => {
                  const v = e.currentTarget.value.trim() || null;
                  try {
                    const info = await ipc.setCustomGitPath(v);
                    setGitEnv(info);
                    notify("success", `Using ${info.version}`);
                  } catch (err) {
                    handleError(err);
                  }
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </Show>
  );
}
