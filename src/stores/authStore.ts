import { createSignal } from "solid-js";
import type { GitAuthInput } from "@/lib/types";

export interface AuthPromptOptions {
  title?: string;
  target?: string;
  authKind: "https" | "ssh" | "ssh_host_key";
  errorMessage?: string;
  initialAuth?: GitAuthInput | null;
}

interface PendingAuthPrompt extends AuthPromptOptions {
  resolve: (value: GitAuthInput | null) => void;
}

export const [activeAuthPrompt, setActiveAuthPrompt] =
  createSignal<PendingAuthPrompt | null>(null);

export function promptGitAuth(opts: AuthPromptOptions): Promise<GitAuthInput | null> {
  // Cancel any stale prompt first
  const prev = activeAuthPrompt();
  if (prev) {
    prev.resolve(null);
  }
  return new Promise<GitAuthInput | null>((resolve) => {
    setActiveAuthPrompt({ ...opts, resolve });
  });
}

export function resolveAuthPrompt(result: GitAuthInput | null) {
  const cur = activeAuthPrompt();
  if (!cur) return;
  setActiveAuthPrompt(null);
  cur.resolve(result);
}
