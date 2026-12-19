import type { Extension } from "@codemirror/state";

/**
 * Lazy-loads only the needed CodeMirror 6 Lezer grammar chunk on demand,
 * keeping initial bundle & memory tiny.
 */
export async function loadLanguageExtension(filePath: string): Promise<Extension | null> {
  const lower = filePath.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";

  try {
    switch (ext) {
      case "ts":
      case "mts":
      case "cts":
        return (await import("@codemirror/lang-javascript")).javascript({ typescript: true });
      case "tsx":
        return (await import("@codemirror/lang-javascript")).javascript({
          typescript: true,
          jsx: true,
        });
      case "js":
      case "mjs":
      case "cjs":
        return (await import("@codemirror/lang-javascript")).javascript();
      case "jsx":
        return (await import("@codemirror/lang-javascript")).javascript({ jsx: true });
      case "rs":
        return (await import("@codemirror/lang-rust")).rust();
      case "go":
        return (await import("@codemirror/lang-go")).go();
      case "py":
        return (await import("@codemirror/lang-python")).python();
      case "java":
        return (await import("@codemirror/lang-java")).java();
      case "c":
      case "h":
      case "cpp":
      case "cc":
      case "cxx":
      case "hpp":
        return (await import("@codemirror/lang-cpp")).cpp();
      case "css":
      case "scss":
      case "less":
        return (await import("@codemirror/lang-css")).css();
      case "html":
      case "htm":
      case "svg":
      case "xml":
        return (await import("@codemirror/lang-html")).html();
      case "json":
      case "jsonc":
        return (await import("@codemirror/lang-json")).json();
      case "md":
      case "markdown":
        return (await import("@codemirror/lang-markdown")).markdown();
      case "sql":
        return (await import("@codemirror/lang-sql")).sql();
      case "yml":
      case "yaml":
        return (await import("@codemirror/lang-yaml")).yaml();
      default:
        return null;
    }
  } catch {
    return null;
  }
}

export function isImageFile(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return /\.(png|jpe?g|gif|webp|bmp|ico|svg)$/.test(lower);
}

export function formatRelativeTime(unixSec: number, lang: "zh-CN" | "en-US"): string {
  if (!unixSec) return "";
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (diff < 60) return lang === "zh-CN" ? "刚刚" : "just now";
  const mins = Math.floor(diff / 60);
  if (mins < 60) return lang === "zh-CN" ? `${mins} 分钟前` : `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return lang === "zh-CN" ? `${hrs} 小时前` : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return lang === "zh-CN" ? `${days} 天前` : `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return lang === "zh-CN" ? `${months} 个月前` : `${months}mo ago`;
  const years = Math.floor(months / 12);
  return lang === "zh-CN" ? `${years} 年前` : `${years}y ago`;
}

export function getGraphColor(idx: number): string {
  const palette = [
    "#0ea5e9",
    "#8b5cf6",
    "#10b981",
    "#f59e0b",
    "#ec4899",
    "#06b6d4",
    "#f97316",
    "#6366f1",
  ];
  return palette[idx % palette.length];
}
