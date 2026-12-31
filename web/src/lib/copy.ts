// The Copy buttons: what one says after a press.
import { useState } from "react";

export type CopyState = "idle" | "copied" | "failed";

/** False when the browser has no clipboard here, or doesn't allow it. */
export async function copyText(text: string, clipboard: Pick<Clipboard, "writeText"> | undefined): Promise<boolean> {
  try {
    if (!clipboard) return false;
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function copyLabel(state: CopyState, label: string): string {
  return state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : label;
}

export function useCopy() {
  const [state, setState] = useState<CopyState>("idle");
  const copy = (text: string) =>
    void copyText(text, navigator.clipboard).then((ok) => {
      setState(ok ? "copied" : "failed");
      window.setTimeout(() => setState("idle"), ok ? 1600 : 4000);
    });
  return { state, copy };
}
