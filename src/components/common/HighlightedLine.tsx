import { createMemo, For, Show } from "solid-js";
import type { HighlightToken } from "@/lib/syntaxHighlight";
import {
  buildSearchRenderSegments,
  type FileSearchMatch,
} from "@/lib/textSearch";
import { buildDiffRenderSegments, type LineInlineDiff } from "@/lib/wordDiff";

interface HighlightedLineProps {
  tokens?: HighlightToken[];
  fallback: string;
  inlineDiff?: LineInlineDiff;
  searchMatches?: FileSearchMatch[];
  activeSearchMatchIndex?: number;
}

/**
 * Lightweight SolidJS renderer for a single line of syntax-highlighted tokens
 * with optional inline word-diff emphasis spans or read-only search match highlights.
 * Plain unstyled segments render as bare text nodes to keep DOM overhead minimal.
 */
export function HighlightedLine(props: HighlightedLineProps) {
  const hasInlineDiff = () =>
    !!props.inlineDiff && props.inlineDiff.ranges.length > 0;

  const hasSearchMatches = () =>
    !hasInlineDiff() && !!props.searchMatches && props.searchMatches.length > 0;

  const segments = createMemo(() => {
    if (!hasInlineDiff()) return [];
    return buildDiffRenderSegments(props.tokens, props.fallback, props.inlineDiff);
  });

  const searchSegments = createMemo(() => {
    if (!hasSearchMatches()) return [];
    return buildSearchRenderSegments(
      props.tokens,
      props.fallback,
      props.searchMatches!,
      props.activeSearchMatchIndex
    );
  });

  return (
    <Show
      when={hasInlineDiff()}
      fallback={
        <Show
          when={hasSearchMatches()}
          fallback={
            <Show when={props.tokens && props.tokens.length > 0} fallback={props.fallback}>
              <For each={props.tokens}>
                {(tok) => (tok.cls ? <span class={tok.cls}>{tok.text}</span> : tok.text)}
              </For>
            </Show>
          }
        >
          <For each={searchSegments()}>
            {(seg) => {
              const content = (
                <For each={seg.tokens}>
                  {(tok) => (tok.cls ? <span class={tok.cls}>{tok.text}</span> : tok.text)}
                </For>
              );
              if (seg.match) {
                return (
                  <span
                    class={
                      seg.match.active
                        ? "code-search-match code-search-match-active"
                        : "code-search-match"
                    }
                    data-search-match-active={seg.match.active ? "true" : undefined}
                  >
                    {content}
                  </span>
                );
              }
              return content;
            }}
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
