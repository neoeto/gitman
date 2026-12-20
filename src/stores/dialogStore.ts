import { createSignal } from "solid-js";

export type ResetMode = "soft" | "mixed" | "hard";

export interface ConfirmDialogOptions {
  title: string;
  description: string;
  detail?: string;
  warning?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export interface PromptDialogOptions {
  title: string;
  description?: string;
  detail?: string;
  label?: string;
  placeholder?: string;
  defaultValue?: string;
  allowEmpty?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
}

export interface ResetDialogOptions {
  targetLabel: string;
  targetSummary?: string;
  defaultMode?: ResetMode;
}

export type ActiveDialog =
  | {
      kind: "confirm";
      options: ConfirmDialogOptions;
      resolve: (value: boolean) => void;
    }
  | {
      kind: "prompt";
      options: PromptDialogOptions;
      resolve: (value: string | null) => void;
    }
  | {
      kind: "reset";
      options: ResetDialogOptions;
      resolve: (value: ResetMode | null) => void;
    };

export const [activeDialog, setActiveDialog] = createSignal<ActiveDialog | null>(null);

function dismissPendingDialog() {
  const cur = activeDialog();
  if (!cur) return;
  setActiveDialog(null);
  if (cur.kind === "confirm") {
    cur.resolve(false);
  } else if (cur.kind === "prompt") {
    cur.resolve(null);
  } else {
    cur.resolve(null);
  }
}

export function confirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  dismissPendingDialog();
  return new Promise<boolean>((resolve) => {
    setActiveDialog({ kind: "confirm", options, resolve });
  });
}

export function promptDialog(options: PromptDialogOptions): Promise<string | null> {
  dismissPendingDialog();
  return new Promise<string | null>((resolve) => {
    setActiveDialog({ kind: "prompt", options, resolve });
  });
}

export function resetDialog(options: ResetDialogOptions): Promise<ResetMode | null> {
  dismissPendingDialog();
  return new Promise<ResetMode | null>((resolve) => {
    setActiveDialog({ kind: "reset", options, resolve });
  });
}

export function cancelActiveDialog() {
  dismissPendingDialog();
}
