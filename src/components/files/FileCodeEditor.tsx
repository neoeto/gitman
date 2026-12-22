import { createEffect, on, onCleanup, onMount } from "solid-js";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  redoDepth,
  undo,
  undoDepth,
} from "@codemirror/commands";
import { bracketMatching, indentOnInput } from "@codemirror/language";
import {
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
} from "@codemirror/search";
import { Compartment, EditorState, Prec, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { loadLanguageExtension } from "@/lib/langLoader";
import { createAdaptiveSyntaxHighlighting } from "@/lib/syntaxHighlight";
import { prefs } from "@/stores/appStore";

function createEditorPhrases(lang: "zh-CN" | "en-US"): Extension {
  if (lang === "zh-CN") {
    return EditorState.phrases.of({
      Find: "查找",
      Replace: "替换",
      next: "下一个",
      previous: "上一个",
      all: "全部",
      "match case": "区分大小写",
      "by word": "全字匹配",
      regexp: "正则表达式",
      replace: "替换",
      "replace all": "全部替换",
      close: "关闭",
      "Go to line": "跳转到行",
      go: "跳转",
    });
  }
  return [];
}

export interface EditorCursorInfo {
  line: number;
  col: number;
  lineCount: number;
}

export interface EditorHistoryInfo {
  canUndo: boolean;
  canRedo: boolean;
}

export interface FileCodeEditorHandle {
  focus: () => void;
  undo: () => void;
  redo: () => void;
  openSearch: () => void;
  replaceDocument: (nextContent: string) => void;
  getValue: () => string;
}

export interface FileCodeEditorProps {
  filePath: string;
  initialContent: string;
  fontSize: number;
  wordWrap: boolean;
  onChange: (value: string) => void;
  onSave: () => void;
  onCursorChange?: (info: EditorCursorInfo) => void;
  onHistoryChange?: (info: EditorHistoryInfo) => void;
  ref?: (handle: FileCodeEditorHandle) => void;
}

function createFileEditorTheme(fontSize: number): Extension {
  return EditorView.theme({
    "&": {
      height: "100%",
      fontSize: `${fontSize}px`,
      backgroundColor: "transparent",
      color: "var(--text-primary)",
      userSelect: "text",
      WebkitUserSelect: "text",
    },
    ".cm-scroller": {
      fontFamily:
        "'SF Mono', 'Cascadia Mono', 'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace",
      lineHeight: "1.55",
      overflow: "auto",
      userSelect: "text",
      WebkitUserSelect: "text",
    },
    ".cm-content": {
      padding: "8px 0",
      caretColor: "var(--accent)",
      userSelect: "text",
      WebkitUserSelect: "text",
    },
    ".cm-line": {
      padding: "0 12px",
      userSelect: "text",
      WebkitUserSelect: "text",
    },
    ".cm-gutters": {
      backgroundColor: "transparent",
      borderRight: "1px solid var(--divider)",
      color: "var(--text-muted)",
      fontSize: `${Math.max(10, fontSize - 1)}px`,
      userSelect: "none",
      WebkitUserSelect: "none",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      minWidth: "42px",
      padding: "0 8px 0 6px",
      opacity: "0.65",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "rgba(128, 128, 128, 0.08)",
      color: "var(--text-primary)",
      opacity: "1 !important",
    },
    ".cm-activeLine": {
      backgroundColor: "rgba(128, 128, 128, 0.06)",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--accent)",
      borderLeftWidth: "1.5px",
    },
    ".cm-selectionBackground": {
      backgroundColor: "var(--accent-soft) !important",
    },
    "&.cm-focused .cm-selectionBackground": {
      backgroundColor: "var(--accent-soft) !important",
    },
    ".cm-selectionMatch": {
      backgroundColor: "rgba(56, 189, 248, 0.18)",
      borderRadius: "2px",
    },
    ".cm-matchingBracket": {
      backgroundColor: "var(--accent-soft)",
      outline: "1px solid var(--accent)",
      borderRadius: "2px",
    },
    ".cm-searchMatch": {
      backgroundColor: "rgba(245, 158, 11, 0.28)",
      outline: "1px solid rgba(245, 158, 11, 0.55)",
      borderRadius: "2px",
    },
    ".cm-searchMatch.cm-searchMatch-selected": {
      backgroundColor: "rgba(245, 158, 11, 0.52)",
      outline: "1px solid var(--warning)",
    },
    "&.cm-focused": {
      outline: "none",
    },
    // Liquid Glass styling for CodeMirror Find & Replace panel
    ".cm-panels": {
      backgroundColor: "var(--glass-bg-subtle)",
      color: "var(--text-primary)",
      borderColor: "var(--divider)",
      fontFamily:
        "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', 'PingFang SC', system-ui, sans-serif",
      fontSize: "12px",
    },
    ".cm-panels.cm-panels-top": {
      borderBottom: "1px solid var(--divider)",
    },
    ".cm-search": {
      display: "flex",
      flexWrap: "wrap",
      alignItems: "center",
      gap: "6px",
      padding: "6px 10px",
    },
    ".cm-search br": {
      flexBasis: "100%",
      height: "0",
    },
    ".cm-search .cm-textfield": {
      backgroundColor: "var(--glass-content-bg)",
      color: "var(--text-primary)",
      border: "1px solid var(--divider)",
      borderRadius: "8px",
      padding: "3px 8px",
      fontSize: "12px",
      outline: "none",
    },
    ".cm-search .cm-textfield:focus": {
      borderColor: "var(--accent)",
      boxShadow: "0 0 0 2px var(--accent-soft)",
    },
    ".cm-search .cm-button": {
      backgroundImage: "none",
      backgroundColor: "var(--glass-pill-bg)",
      color: "var(--text-primary)",
      border: "1px solid var(--glass-border)",
      borderRadius: "8px",
      padding: "3px 8px",
      fontSize: "11.5px",
      cursor: "pointer",
      textTransform: "none",
    },
    ".cm-search .cm-button:hover": {
      backgroundColor: "var(--glass-pill-hover)",
    },
    ".cm-search label": {
      display: "inline-flex",
      alignItems: "center",
      gap: "4px",
      fontSize: "11.5px",
      color: "var(--text-secondary)",
      cursor: "pointer",
      userSelect: "none",
    },
    ".cm-search button[name='close']": {
      backgroundColor: "transparent",
      border: "none",
      color: "var(--text-muted)",
      cursor: "pointer",
      fontSize: "15px",
      padding: "2px 6px",
      borderRadius: "6px",
      top: "5px",
      right: "6px",
    },
    ".cm-search button[name='close']:hover": {
      color: "var(--text-primary)",
      backgroundColor: "var(--glass-pill-hover)",
    },
  });
}

function readCursorInfo(state: EditorState): EditorCursorInfo {
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  return {
    line: line.number,
    col: head - line.from + 1,
    lineCount: state.doc.lines,
  };
}

export function FileCodeEditor(props: FileCodeEditorProps) {
  let hostRef: HTMLDivElement | undefined;
  let view: EditorView | undefined;
  let destroyed = false;
  let langLoadSeq = 0;

  const themeCompartment = new Compartment();
  const languageCompartment = new Compartment();
  const wrapCompartment = new Compartment();
  const phrasesCompartment = new Compartment();

  const emitHistoryState = (state: EditorState) => {
    props.onHistoryChange?.({
      canUndo: undoDepth(state) > 0,
      canRedo: redoDepth(state) > 0,
    });
  };

  const loadLangIntoEditor = (filePath: string) => {
    const seq = ++langLoadSeq;
    void loadLanguageExtension(filePath).then((ext) => {
      if (destroyed || seq !== langLoadSeq || !view) return;
      view.dispatch({
        effects: languageCompartment.reconfigure(ext ?? []),
      });
    });
  };

  onMount(() => {
    if (!hostRef) return;

    const extensions: Extension[] = [
      lineNumbers(),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      highlightSelectionMatches(),
      search({ top: true }),
      Prec.highest(
        keymap.of([
          {
            key: "Mod-s",
            run: () => {
              props.onSave();
              return true;
            },
            preventDefault: true,
          },
        ])
      ),
      keymap.of([indentWithTab, ...searchKeymap, ...defaultKeymap, ...historyKeymap]),
      themeCompartment.of(createFileEditorTheme(props.fontSize)),
      wrapCompartment.of(props.wordWrap ? EditorView.lineWrapping : []),
      phrasesCompartment.of(createEditorPhrases(prefs().lang)),
      languageCompartment.of([]),
      createAdaptiveSyntaxHighlighting(),
      EditorView.contentAttributes.of({
        autocomplete: "off",
        autocorrect: "off",
        autocapitalize: "off",
        spellcheck: "false",
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          props.onChange(update.state.doc.toString());
        }
        if (update.docChanged || update.selectionSet) {
          props.onCursorChange?.(readCursorInfo(update.state));
          emitHistoryState(update.state);
        }
      }),
    ];

    view = new EditorView({
      state: EditorState.create({
        doc: props.initialContent,
        extensions,
      }),
      parent: hostRef,
    });

    props.onCursorChange?.(readCursorInfo(view.state));
    emitHistoryState(view.state);
    loadLangIntoEditor(props.filePath);

    props.ref?.({
      focus: () => view?.focus(),
      undo: () => {
        if (view) {
          undo(view);
          view.focus();
        }
      },
      redo: () => {
        if (view) {
          redo(view);
          view.focus();
        }
      },
      openSearch: () => {
        if (view) {
          openSearchPanel(view);
        }
      },
      replaceDocument: (nextContent: string) => {
        if (!view) return;
        const cur = view.state.doc.toString();
        if (cur === nextContent) return;
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: nextContent },
        });
      },
      getValue: () => view?.state.doc.toString() ?? props.initialContent,
    });

    requestAnimationFrame(() => {
      if (!destroyed) view?.focus();
    });
  });

  createEffect(
    on(
      () => props.fontSize,
      (size) => {
        if (!view) return;
        view.dispatch({
          effects: themeCompartment.reconfigure(createFileEditorTheme(size)),
        });
      },
      { defer: true }
    )
  );

  createEffect(
    on(
      () => props.wordWrap,
      (wrap) => {
        if (!view) return;
        view.dispatch({
          effects: wrapCompartment.reconfigure(wrap ? EditorView.lineWrapping : []),
        });
      },
      { defer: true }
    )
  );

  createEffect(
    on(
      () => props.filePath,
      (path) => {
        if (!view) return;
        loadLangIntoEditor(path);
      },
      { defer: true }
    )
  );

  createEffect(
    on(
      () => prefs().lang,
      (lang) => {
        if (!view) return;
        view.dispatch({
          effects: phrasesCompartment.reconfigure(createEditorPhrases(lang)),
        });
      },
      { defer: true }
    )
  );

  onCleanup(() => {
    destroyed = true;
    view?.destroy();
    view = undefined;
  });

  return <div ref={hostRef} class="h-full w-full overflow-hidden" />;
}
