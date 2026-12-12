import { useState, type ReactNode } from "react";
import { Moon, Sun } from "lucide-react";
import { navigate } from "../router.ts";
import { IconButton } from "./ui.tsx";

type Theme = "dark" | "light";

function readTheme(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

/** The theme toggle: dark by default (A6), kept in localStorage. */
export function ThemeButton() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  const next: Theme = theme === "dark" ? "light" : "dark";
  return (
    <IconButton
      label={`Switch to the ${next} theme`}
      onClick={() => {
        document.documentElement.dataset.theme = next;
        try {
          localStorage.setItem("rt-theme", next);
        } catch {
          // storage blocked: the switch still works for this visit
        }
        setTheme(next);
      }}
    >
      {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
    </IconButton>
  );
}

/** A round table seen from above: one ring, five seats in their colours. */
export function Mark() {
  const colors = ["var(--seat-claude)", "var(--seat-agy)", "var(--seat-agy-app)", "var(--seat-gemini-app)", "var(--seat-chatgpt)"];
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
      {[0, 72, 144, 216, 288].map((deg, i) => {
        const r = (deg - 90) * (Math.PI / 180);
        return <circle key={deg} cx={12 + Math.cos(r) * 10.2} cy={12 + Math.sin(r) * 10.2} r="1.7" fill={colors[i]} />;
      })}
    </svg>
  );
}

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <a
      className="flex items-center gap-2 rounded-md text-ink no-underline"
      href="/"
      aria-label="Roundtable, home"
      onClick={(e) => {
        e.preventDefault();
        navigate("/");
      }}
    >
      <Mark />
      <span className={compact ? "hidden text-base font-semibold tracking-[-0.01em] sm:inline" : "text-base font-semibold tracking-[-0.01em]"}>Roundtable</span>
    </a>
  );
}

/** The welcome and status pages: the wordmark and the theme toggle over a scrolling page. */
export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-3 sm:px-4">
        <Wordmark />
        <div className="ml-auto">
          <ThemeButton />
        </div>
      </header>
      <main className="flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
