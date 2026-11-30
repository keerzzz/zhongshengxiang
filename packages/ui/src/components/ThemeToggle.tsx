import { Moon, Sun } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { cn } from "../utils/cn.js";

export const COLOR_SCHEME_STORAGE_KEY = "zsx-color-scheme";

export type ColorScheme = "light" | "dark";
export type StoredColorScheme = ColorScheme | null;

function readSystemColorScheme(): ColorScheme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "dark";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function readStoredColorScheme(): StoredColorScheme {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY);
    return raw === "light" || raw === "dark" ? raw : null;
  } catch {
    return null;
  }
}

function writeMetaColorScheme(value: StoredColorScheme): void {
  if (typeof document === "undefined") {
    return;
  }
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = value ?? "light dark";
  }
}

export interface UseColorSchemeResult {
  readonly storedScheme: StoredColorScheme;
  readonly systemScheme: ColorScheme;
  readonly effectiveScheme: ColorScheme;
  readonly toggleColorScheme: () => void;
}

/**
 * SSR/Node-safe hook managing two-state color-scheme override synchronized with
 * `<meta name="color-scheme">`, `localStorage`, and cross-tab `storage` events.
 */
export function useColorScheme(): UseColorSchemeResult {
  const [storedScheme, setStoredScheme] = useState<StoredColorScheme>(() => readStoredColorScheme());
  const [systemScheme, setSystemScheme] = useState<ColorScheme>(() => readSystemColorScheme());

  useEffect(() => {
    writeMetaColorScheme(readStoredColorScheme());
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== COLOR_SCHEME_STORAGE_KEY) {
        return;
      }
      const next =
        event.newValue === "light" || event.newValue === "dark"
          ? event.newValue
          : readStoredColorScheme();
      setStoredScheme(next);
      writeMetaColorScheme(next);
    };

    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const handleMediaChange = (event: MediaQueryListEvent) => {
      // Only refresh resolved system display; NEVER remove user's stored override
      setSystemScheme(event.matches ? "dark" : "light");
    };
    mql.addEventListener("change", handleMediaChange);
    return () => {
      mql.removeEventListener("change", handleMediaChange);
    };
  }, []);

  const effectiveScheme: ColorScheme = storedScheme ?? systemScheme;

  const toggleColorScheme = useCallback(() => {
    const currentSys = readSystemColorScheme();
    const currentStored = readStoredColorScheme();
    const currentRendered = currentStored ?? currentSys;
    const target: ColorScheme = currentRendered === "dark" ? "light" : "dark";

    if (target === currentSys) {
      try {
        window.localStorage.removeItem(COLOR_SCHEME_STORAGE_KEY);
      } catch {
        // Ignore storage write errors in restricted browsing contexts
      }
      writeMetaColorScheme(null);
      setStoredScheme(null);
    } else {
      try {
        window.localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, target);
      } catch {
        // Ignore storage write errors in restricted browsing contexts
      }
      writeMetaColorScheme(target);
      setStoredScheme(target);
    }
    setSystemScheme(currentSys);
  }, []);

  return {
    storedScheme,
    systemScheme,
    effectiveScheme,
    toggleColorScheme,
  };
}

export interface ThemeToggleProps {
  readonly locale?: "zh-CN" | "en-US" | undefined;
  readonly showLabel?: boolean | undefined;
  readonly className?: string | undefined;
}

/**
 * Two-state theme toggle button switching between Ink Cinema (dark) and Paper Storyboard (light).
 */
export function ThemeToggle({ locale = "zh-CN", showLabel = false, className }: ThemeToggleProps) {
  const { effectiveScheme, storedScheme, toggleColorScheme } = useColorScheme();
  const isDark = effectiveScheme === "dark";

  const label =
    locale === "en-US"
      ? isDark
        ? "Switch to light theme"
        : "Switch to dark theme"
      : isDark
        ? "切换至素纸分镜（亮色）"
        : "切换至墨韵片场（暗色）";

  const shortText =
    locale === "en-US"
      ? isDark
        ? "Ink"
        : "Paper"
      : isDark
        ? "墨韵"
        : "素纸";

  return (
    <button
      type="button"
      onClick={toggleColorScheme}
      aria-label={label}
      title={label}
      data-scheme={effectiveScheme}
      data-override={storedScheme ?? "system"}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors",
        "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-primary)]",
        "hover:border-[var(--zsx-border-strong)] hover:bg-[var(--zsx-bg-muted)]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]",
        className,
      )}
    >
      {isDark ? (
        <Moon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      ) : (
        <Sun className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      )}
      {showLabel && <span>{shortText}</span>}
    </button>
  );
}
