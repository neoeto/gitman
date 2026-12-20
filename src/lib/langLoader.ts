import {
  StreamLanguage,
  type Language,
  type LanguageSupport,
  type StreamParser,
} from "@codemirror/language";
import type { Extension } from "@codemirror/state";

type LoadedLanguage = {
  extension: Extension;
  language: Language;
};

const resolvedCache = new Map<string, LoadedLanguage | null>();
const inFlightCache = new Map<string, Promise<LoadedLanguage | null>>();

function extractBaseName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return (idx >= 0 ? normalized.slice(idx + 1) : normalized).toLowerCase();
}

/**
 * Maps a file path to a canonical language ID (or null if unrecognized).
 * Handles extensions, dotfiles, and extensionless filenames like Dockerfile / Makefile.
 */
export function detectLanguageId(filePath: string): string | null {
  if (!filePath) return null;
  const base = extractBaseName(filePath);
  if (!base) return null;

  // Special filenames & dotfiles
  if (base === "dockerfile" || base.startsWith("dockerfile.") || base.endsWith(".dockerfile")) {
    return "dockerfile";
  }
  if (base === "makefile" || base === "gnumakefile") {
    return "makefile";
  }
  if (
    base === "cargo.lock" ||
    base === ".editorconfig" ||
    base === ".gitconfig" ||
    base === ".npmrc" ||
    base === ".yarnrc"
  ) {
    return "toml";
  }
  if (
    base === ".bashrc" ||
    base === ".bash_profile" ||
    base === ".zshrc" ||
    base === ".zprofile" ||
    base === ".profile" ||
    base === ".env" ||
    base.startsWith(".env.")
  ) {
    return "shell";
  }
  if (
    base === ".prettierrc" ||
    base === ".eslintrc" ||
    base === ".babelrc" ||
    base === ".swcrc"
  ) {
    return "json";
  }

  const dotIdx = base.lastIndexOf(".");
  const ext = dotIdx > 0 ? base.slice(dotIdx + 1) : "";

  switch (ext) {
    case "ts":
    case "mts":
    case "cts":
      return "ts";
    case "tsx":
      return "tsx";
    case "js":
    case "mjs":
    case "cjs":
      return "js";
    case "jsx":
      return "jsx";
    case "rs":
      return "rust";
    case "go":
      return "go";
    case "py":
    case "pyi":
    case "pyw":
    case "gyp":
      return "python";
    case "java":
      return "java";
    case "c":
    case "h":
    case "cpp":
    case "cc":
    case "cxx":
    case "hpp":
    case "hh":
    case "hxx":
    case "m":
    case "mm":
      return "cpp";
    case "css":
    case "scss":
    case "sass":
    case "less":
      return "css";
    case "html":
    case "htm":
    case "xhtml":
    case "svg":
    case "xml":
    case "plist":
    case "vue":
    case "svelte":
    case "astro":
    case "xaml":
    case "csproj":
      return "html";
    case "json":
    case "jsonc":
    case "json5":
    case "jsonl":
    case "geojson":
      return "json";
    case "md":
    case "markdown":
    case "mdx":
      return "markdown";
    case "sql":
    case "psql":
    case "mysql":
    case "sqlite":
      return "sql";
    case "yml":
    case "yaml":
      return "yaml";
    case "sh":
    case "bash":
    case "zsh":
    case "fish":
    case "ksh":
    case "env":
      return "shell";
    case "toml":
    case "ini":
    case "cfg":
    case "conf":
    case "properties":
      return "toml";
    case "mk":
    case "mak":
      return "makefile";
    case "diff":
    case "patch":
      return "diff";
    default:
      return null;
  }
}

function createShellLanguage(): StreamLanguage<unknown> {
  const keywords = new Set([
    "if",
    "then",
    "else",
    "elif",
    "fi",
    "for",
    "in",
    "do",
    "done",
    "while",
    "until",
    "case",
    "esac",
    "function",
    "return",
    "exit",
    "export",
    "local",
    "readonly",
    "declare",
    "typeset",
    "unset",
    "shift",
    "source",
    "set",
    "trap",
    "true",
    "false",
  ]);
  const parser: StreamParser<unknown> = {
    token(stream) {
      if (stream.eatSpace()) return null;
      if (stream.match(/^#.*/)) return "comment";
      if (stream.match(/^"(?:\\.|[^"\\])*"?/)) return "string";
      if (stream.match(/^'[^']*'?/)) return "string";
      if (stream.match(/^\$\{[^}]*\}?/)) return "variableName";
      if (stream.match(/^\$[A-Za-z_][A-Za-z0-9_]*/)) return "variableName";
      if (stream.match(/^\$[0-9@*#?$!-]/)) return "variableName";
      if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*(?==)/)) return "propertyName";
      if (stream.match(/^[0-9]+(?:\.[0-9]+)?\b/)) return "number";
      if (stream.match(/^--?[A-Za-z0-9][\w-]*/)) return "atom";
      if (stream.match(/^[|&;<>()=]+/)) return "operator";
      if (stream.match(/^[A-Za-z_][A-Za-z0-9_-]*/)) {
        const w = stream.current();
        if (w === "true" || w === "false") return "atom";
        return keywords.has(w) ? "keyword" : null;
      }
      stream.next();
      return null;
    },
  };
  return StreamLanguage.define(parser);
}

function createTomlIniLanguage(): StreamLanguage<unknown> {
  const parser: StreamParser<unknown> = {
    token(stream) {
      if (stream.eatSpace()) return null;
      if (stream.match(/^[#;].*/)) return "comment";
      if (stream.sol() && stream.match(/^\[\[?[^\]\r\n]+\]?\]/)) return "meta";
      if (stream.match(/^"""[\s\S]*?(?:"""|$)/)) return "string";
      if (stream.match(/^"(?:\\.|[^"\\])*"?/)) return "string";
      if (stream.match(/^'[^']*'?/)) return "string";
      if (stream.match(/^\b(?:true|false)\b/)) return "atom";
      if (stream.match(/^[+-]?(?:0x[0-9a-fA-F_]+|0o[0-7_]+|0b[01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)/)) {
        return "number";
      }
      if (stream.match(/^[A-Za-z0-9_.-]+(?=\s*=)/)) return "propertyName";
      if (stream.match(/^[=,{}\[\]]/)) return "operator";
      stream.next();
      return null;
    },
  };
  return StreamLanguage.define(parser);
}

function createDockerfileLanguage(): StreamLanguage<unknown> {
  const instructions = new Set([
    "FROM",
    "RUN",
    "CMD",
    "LABEL",
    "MAINTAINER",
    "EXPOSE",
    "ENV",
    "ADD",
    "COPY",
    "ENTRYPOINT",
    "VOLUME",
    "USER",
    "WORKDIR",
    "ARG",
    "ONBUILD",
    "STOPSIGNAL",
    "HEALTHCHECK",
    "SHELL",
    "AS",
  ]);
  const parser: StreamParser<unknown> = {
    token(stream) {
      if (stream.eatSpace()) return null;
      if (stream.match(/^#.*/)) return "comment";
      if (stream.match(/^"(?:\\.|[^"\\])*"?/)) return "string";
      if (stream.match(/^'[^']*'?/)) return "string";
      if (stream.match(/^\$\{[^}]*\}?/) || stream.match(/^\$[A-Za-z_][A-Za-z0-9_]*/)) {
        return "variableName";
      }
      if (stream.match(/^--[A-Za-z0-9][\w-]*(?:=)?/)) return "atom";
      if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*/)) {
        return instructions.has(stream.current().toUpperCase()) ? "keyword" : null;
      }
      if (stream.match(/^[0-9]+/)) return "number";
      stream.next();
      return null;
    },
  };
  return StreamLanguage.define(parser);
}

function createMakefileLanguage(): StreamLanguage<unknown> {
  const keywords = new Set([
    "ifeq",
    "ifneq",
    "ifdef",
    "ifndef",
    "else",
    "endif",
    "include",
    "-include",
    "sinclude",
    "define",
    "endef",
    "export",
    "unexport",
    "override",
    "vpath",
  ]);
  const parser: StreamParser<unknown> = {
    token(stream) {
      if (stream.eatSpace()) return null;
      if (stream.match(/^#.*/)) return "comment";
      if (stream.sol() && stream.match(/^[A-Za-z0-9_./%-]+(?=\s*:(?!=))/)) {
        return "def";
      }
      if (stream.match(/^\$[({][^)}]*[)}]?/) || stream.match(/^\$[@<^?*+]/)) {
        return "variableName";
      }
      if (stream.match(/^"(?:\\.|[^"\\])*"?/) || stream.match(/^'[^']*'?/)) {
        return "string";
      }
      if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*(?=\s*(?::|\+|\?)?=)/)) {
        return "propertyName";
      }
      if (stream.match(/^-?[A-Za-z_.][A-Za-z0-9_.-]*/)) {
        const w = stream.current();
        if (w.startsWith(".")) return "meta";
        return keywords.has(w) ? "keyword" : null;
      }
      if (stream.match(/^(?::=|\+=|\?=|=|:)/)) return "operator";
      stream.next();
      return null;
    },
  };
  return StreamLanguage.define(parser);
}

function createDiffLanguage(): StreamLanguage<unknown> {
  const parser: StreamParser<unknown> = {
    token(stream) {
      if (stream.sol()) {
        if (stream.match(/^@@.*@@/)) return "meta";
        if (stream.match(/^(?:diff --git|index |--- |\+\+\+ ).*/)) return "meta";
        if (stream.match(/^\+.*/)) return "inserted";
        if (stream.match(/^-.*/)) return "deleted";
      }
      stream.skipToEnd();
      return null;
    },
  };
  return StreamLanguage.define(parser);
}

function wrapSupport(support: LanguageSupport): LoadedLanguage {
  return { extension: support, language: support.language };
}

function wrapStream(lang: StreamLanguage<unknown>): LoadedLanguage {
  return { extension: lang, language: lang };
}

async function resolveById(id: string): Promise<LoadedLanguage | null> {
  try {
    switch (id) {
      case "ts":
        return wrapSupport(
          (await import("@codemirror/lang-javascript")).javascript({ typescript: true })
        );
      case "tsx":
        return wrapSupport(
          (await import("@codemirror/lang-javascript")).javascript({
            typescript: true,
            jsx: true,
          })
        );
      case "js":
        return wrapSupport((await import("@codemirror/lang-javascript")).javascript());
      case "jsx":
        return wrapSupport(
          (await import("@codemirror/lang-javascript")).javascript({ jsx: true })
        );
      case "rust":
        return wrapSupport((await import("@codemirror/lang-rust")).rust());
      case "go":
        return wrapSupport((await import("@codemirror/lang-go")).go());
      case "python":
        return wrapSupport((await import("@codemirror/lang-python")).python());
      case "java":
        return wrapSupport((await import("@codemirror/lang-java")).java());
      case "cpp":
        return wrapSupport((await import("@codemirror/lang-cpp")).cpp());
      case "css":
        return wrapSupport((await import("@codemirror/lang-css")).css());
      case "html":
        return wrapSupport((await import("@codemirror/lang-html")).html());
      case "json":
        return wrapSupport((await import("@codemirror/lang-json")).json());
      case "markdown":
        return wrapSupport((await import("@codemirror/lang-markdown")).markdown());
      case "sql":
        return wrapSupport((await import("@codemirror/lang-sql")).sql());
      case "yaml":
        return wrapSupport((await import("@codemirror/lang-yaml")).yaml());
      case "shell":
        return wrapStream(createShellLanguage());
      case "toml":
        return wrapStream(createTomlIniLanguage());
      case "dockerfile":
        return wrapStream(createDockerfileLanguage());
      case "makefile":
        return wrapStream(createMakefileLanguage());
      case "diff":
        return wrapStream(createDiffLanguage());
      default:
        return null;
    }
  } catch {
    return null;
  }
}

async function loadResolvedLanguage(filePath: string): Promise<LoadedLanguage | null> {
  const id = detectLanguageId(filePath);
  if (!id) return null;
  if (resolvedCache.has(id)) {
    return resolvedCache.get(id) ?? null;
  }
  const existing = inFlightCache.get(id);
  if (existing) return existing;

  const promise = resolveById(id).then((res) => {
    resolvedCache.set(id, res);
    inFlightCache.delete(id);
    return res;
  });
  inFlightCache.set(id, promise);
  return promise;
}

/**
 * Synchronous cache lookup so previously loaded languages highlight immediately
 * without a plain-text flash when switching between files.
 * Returns `undefined` if the language has not been loaded yet, `null` if unsupported.
 */
export function getCachedLanguage(filePath: string): Language | null | undefined {
  const id = detectLanguageId(filePath);
  if (!id) return null;
  if (!resolvedCache.has(id)) return undefined;
  return resolvedCache.get(id)?.language ?? null;
}

/**
 * Lazy-loads the CodeMirror 6 Language (with Lezer/Stream parser) for syntax highlighting.
 */
export async function loadLanguage(filePath: string): Promise<Language | null> {
  const loaded = await loadResolvedLanguage(filePath);
  return loaded?.language ?? null;
}

/**
 * Lazy-loads only the needed CodeMirror 6 language extension on demand,
 * keeping initial bundle & memory tiny.
 */
export async function loadLanguageExtension(filePath: string): Promise<Extension | null> {
  const loaded = await loadResolvedLanguage(filePath);
  return loaded?.extension ?? null;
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
