import { For, Show } from "solid-js";
import type { HighlightToken } from "@/lib/syntaxHighlight";

interface HighlightedLineProps {
  tokens?: HighlightToken[];
  fallback: string;
}

/**
 * Lightweight SolidJS renderer for a single line of syntax-highlighted tokens.
 * Plain unstyled segments render as bare text nodes to keep DOM overhead minimal.
 */
export function HighlightedLine(props: HighlightedLineProps) {
  return (
    <Show when={props.tokens && props.tokens.length > 0} fallback={props.fallback}>
      <For each={props.tokens}>
        {(tok) => (tok.cls ? <span class={tok.cls}>{tok.text}</span> : tok.text)}
      </For>
    </Show>
  );
}
