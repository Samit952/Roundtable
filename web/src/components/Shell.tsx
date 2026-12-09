import { useState, type ReactNode } from "react";
import { navigate } from "../router.ts";

type Theme = "dark" | "light";

function readTheme(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

function ThemeSwitch() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  const next: Theme = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      className="btn btn--text"
      aria-label={`Switch to the ${next} theme`}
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
      {next === "light" ? "Light theme" : "Dark theme"}
    </button>
  );
}

/** A round table seen from above: one ring, five seats. */
export function Mark() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="6" stroke="currentColor" strokeWidth="1.6" />
      {[0, 72, 144, 216, 288].map((deg) => {
        const rad = ((deg - 90) * Math.PI) / 180;
        return <circle key={deg} cx={12 + 10 * Math.cos(rad)} cy={12 + 10 * Math.sin(rad)} r="1.6" fill="currentColor" />;
      })}
    </svg>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="topbar">
        <div className="wrap topbar__inner">
          <a
            className="wordmark"
            href="/"
            aria-label="Roundtable, home"
            onClick={(e) => {
              e.preventDefault();
              navigate("/");
            }}
          >
            <Mark />
            Roundtable
          </a>
          <ThemeSwitch />
        </div>
      </header>
      <main>{children}</main>
    </>
  );
}
