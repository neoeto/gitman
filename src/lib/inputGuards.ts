const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

function isEditableTextElement(el: Element): boolean {
  const tag = el.tagName;
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const type = (el.getAttribute("type") || "text").toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  const ce = el.getAttribute("contenteditable");
  return ce !== null && ce.toLowerCase() !== "false";
}

function applyDisableAttrs(el: Element) {
  if (!isEditableTextElement(el)) return;
  if (el.getAttribute("autocomplete") !== "off") {
    el.setAttribute("autocomplete", "off");
  }
  if (el.getAttribute("autocorrect") !== "off") {
    el.setAttribute("autocorrect", "off");
  }
  if (el.getAttribute("autocapitalize") !== "off") {
    el.setAttribute("autocapitalize", "off");
  }
  if (el.getAttribute("spellcheck") !== "false") {
    el.setAttribute("spellcheck", "false");
  }
}

function applyToSubtree(node: Node) {
  if (!(node instanceof Element)) return;
  applyDisableAttrs(node);
  const targets = node.querySelectorAll("input, textarea, [contenteditable]");
  for (let i = 0; i < targets.length; i++) {
    applyDisableAttrs(targets[i]);
  }
}

/**
 * Globally disables native autocorrect, autocapitalize, spellcheck, and autocomplete
 * across all text inputs, textareas, and contenteditable editors (including WebKit/macOS).
 */
export function installGlobalInputGuard() {
  if (typeof document === "undefined") return;

  applyToSubtree(document.documentElement);

  const observer = new MutationObserver((mutations) => {
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (m.type === "childList") {
        for (let j = 0; j < m.addedNodes.length; j++) {
          applyToSubtree(m.addedNodes[j]);
        }
      } else if (m.type === "attributes" && m.target instanceof Element) {
        applyDisableAttrs(m.target);
      }
    }
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["contenteditable", "type"],
  });

  document.addEventListener(
    "focusin",
    (e) => {
      if (e.target instanceof Element) {
        applyDisableAttrs(e.target);
      }
    },
    true
  );
}

/**
 * Globally disables the native webview/browser context menu (Reload, Back, Inspect, etc.)
 * while still allowing custom `onContextMenu` handlers to receive the event and open app menus.
 */
export function installGlobalContextMenuGuard() {
  if (typeof window === "undefined") return;

  window.addEventListener(
    "contextmenu",
    (e) => {
      e.preventDefault();
    },
    true
  );
}
