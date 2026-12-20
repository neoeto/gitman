import { createMemo, For, Show } from "solid-js";
import type { HighlightToken } from "@/lib/syntaxHighlight";
import { buildDiffRenderSegments, type LineInlineDiff } from "@/lib/wordDiff";

interface HighlightedLineProps {
  tokens?: HighlightToken[];
  fallback: string;
  inlineDiff?: LineInlineDiff;
}

/**
 * Lightweight SolidJS renderer for a single line of syntax-highlighted tokens
 * with optional inline word-diff emphasis spans.
 * Plain unstyled segments render as bare text nodes to keep DOM overhead minimal.
 */
export function HighlightedLine(props: HighlightedLineProps) {
  const hasInlineDiff = () =>
    !!props.inlineDiff && props.inlineDiff.ranges.length > 0;

  const segments = createMemo(() => {
    if (!hasInlineDiff()) return [];
    return buildDiffRenderSegments(props.tokens, props.fallback, props.inlineDiff);
  });

  return (
    <Show
      when={hasInlineDiff()}
      fallback={
        <Show when={props.tokens && props.tokens.length > 0} fallback={props.fallback}>
          <For each={props.tokens}>
            {(tok) => (tok.cls ? <span class={tok.cls}>{tok.text}</span> : tok.text)}
          </For>
        </Show>
      }
    >
      <For each={segments()}>
        {(seg) => {
          const content = (
            <For each={seg.tokens}>
              {(tok) => (tok.cls ? <span class={tok.cls}>{tok.text}</span> : tok.text)}
            </For>
          );
          if (seg.diff === "add") {
            return <span class="diff-word-add">{content}</span>;
          }
          if (seg.diff === "del") {
            return <span class="diff-word-del">{content}</span>;
          }
          return content;
        }}
      </For>
    </Show>
  );
}
