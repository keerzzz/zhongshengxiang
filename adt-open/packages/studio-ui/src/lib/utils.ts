import { type ClassValue, clsx } from "clsx";
import type { AdtCardEnvelope, StagePayload } from "@adt/schema";
import { type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { twMerge } from "tailwind-merge";
import type { StageActorVisualMeta } from "../three/ThreeStageViewport.js";

/** Merge Tailwind utility classes cleanly without conflicts. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export type ThemePreference = "system" | "light" | "dark";

export function readStoredThemePreference(storageKey: string): ThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    const val = window.localStorage.getItem(storageKey);
    return val === "light" || val === "dark" ? val : "system";
  } catch {
    return "system";
  }
}

export function getResolvedColorScheme(pref: ThemePreference, defaultUnset: "light" | "dark" = "dark"): "light" | "dark" {
  if (pref === "light" || pref === "dark") return pref;
  if (defaultUnset === "dark") return "dark";
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    const mqDark = window.matchMedia("(prefers-color-scheme: dark)");
    const mqLight = window.matchMedia("(prefers-color-scheme: light)");
    if (mqDark.matches) return "dark";
    if (mqLight.matches) return "light";
  }
  return defaultUnset;
}

/**
 * Sync <meta name="color-scheme"> cleanly with cross-tab storage synchronization
 * without stripping pinned light/dark preferences when OS scheme changes.
 */
export function useStudioTheme(storageKey = "adt-web-color-scheme", defaultUnset: "light" | "dark" = "dark") {
  const [themePref, setThemePref] = useState<ThemePreference>(() => readStoredThemePreference(storageKey));
  const [resolvedScheme, setResolvedScheme] = useState<"light" | "dark">(() =>
    getResolvedColorScheme(readStoredThemePreference(storageKey), defaultUnset),
  );

  useEffect(() => {
    const mq = typeof window !== "undefined" ? window.matchMedia?.("(prefers-color-scheme: dark)") : undefined;
    const sync = () => setResolvedScheme(getResolvedColorScheme(themePref, defaultUnset));
    sync();
    mq?.addEventListener?.("change", sync);
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === storageKey) {
        const next: ThemePreference = ev.newValue === "light" || ev.newValue === "dark" ? ev.newValue : "system";
        setThemePref(next);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      mq?.removeEventListener?.("change", sync);
      window.removeEventListener("storage", onStorage);
    };
  }, [themePref, storageKey, defaultUnset]);

  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (meta) {
      meta.content = themePref === "system" ? (defaultUnset === "dark" ? "dark" : "light dark") : themePref;
    }
    setResolvedScheme(getResolvedColorScheme(themePref, defaultUnset));
  }, [themePref, defaultUnset]);

  const setTheme = (next: ThemePreference) => {
    setThemePref(next);
    try {
      if (next === "system") window.localStorage.removeItem(storageKey);
      else window.localStorage.setItem(storageKey, next);
    } catch {
      // Storage blocked fallback: theme still applies to current document <meta>
    }
  };

  const toggleScheme = () => {
    const target = resolvedScheme === "dark" ? "light" : "dark";
    const sys = getResolvedColorScheme("system", defaultUnset);
    setTheme(target === sys && defaultUnset !== "dark" ? "system" : target);
  };

  return { themePref, resolvedScheme, setTheme, toggleScheme };
}

/** Map a single stage actor + scene context to 3D rig proportions & prop hints. */
export function deriveSingleActorVisualMeta(
  actor: StagePayload["actors"][number] | undefined,
  stage: StagePayload,
  assetsById: Record<string, AdtCardEnvelope | undefined>,
  resolvedScheme?: "light" | "dark",
): StageActorVisualMeta {
  const charCard = actor?.character ? assetsById[actor.character] : undefined;
  const bodyCard = actor?.body ? assetsById[actor.body] : undefined;
  const outfitId = actor?.outfit ?? "";
  const poseId = actor?.pose ?? "";
  const sceneId = stage.scene.id ?? "";

  const rawAge = charCard?.subject?.age_band;
  const ageBand: StageActorVisualMeta["ageBand"] =
    rawAge === "infant" || rawAge === "child"
      ? rawAge
      : rawAge === "elder"
        ? "elder"
        : rawAge === "middle"
          ? "mid"
          : rawAge === "young" || rawAge === "teen"
            ? "youth"
            : "adult";

  const rawBody = bodyCard?.subject?.body_type;
  const bodyType: StageActorVisualMeta["bodyType"] =
    rawBody === "slim" || rawBody === "strong"
      ? rawBody
      : rawBody === "plump"
        ? "heavy"
        : "regular";

  const outfitHint: StageActorVisualMeta["outfitHint"] =
    outfitId.includes("hanfu") || outfitId.includes("song") || outfitId.includes("ruqun")
      ? "hanfu"
      : outfitId.includes("gown")
        ? "gown"
        : outfitId.includes("knit") || outfitId.includes("sweater")
          ? "knit"
          : "casual";

  const poseHint: StageActorVisualMeta["poseHint"] = poseId.includes("slap")
    ? "conflict"
    : poseId.includes("greet") || poseId.includes("wave")
      ? "greet"
      : poseId.includes("walk")
        ? "walk"
        : "idle";

  const sceneHint: StageActorVisualMeta["sceneHint"] = sceneId.includes("courtyard")
    ? "courtyard"
    : sceneId.includes("living")
      ? "warm-living"
      : "studio";

  return { ageBand, bodyType, outfitHint, poseHint, sceneHint, resolvedScheme };
}

/** Map primary actor (A) visual meta for backward-compatible callers. */
export function deriveActorVisualMeta(
  stage: StagePayload,
  assetsById: Record<string, AdtCardEnvelope | undefined>,
  resolvedScheme?: "light" | "dark",
): StageActorVisualMeta {
  return deriveSingleActorVisualMeta(stage.actors[0], stage, assetsById, resolvedScheme);
}

/** Map all stage actors (A + optional B...) to ordered 3D visual metadata. */
export function deriveActorVisualMetas(
  stage: StagePayload,
  assetsById: Record<string, AdtCardEnvelope | undefined>,
  resolvedScheme?: "light" | "dark",
): StageActorVisualMeta[] {
  return stage.actors.map((actor) => deriveSingleActorVisualMeta(actor, stage, assetsById, resolvedScheme));
}

/**
 * Pointer-based free window dragging hook for floating studio panels and viewports.
 * Skips drag activation when user clicks interactive buttons/inputs inside the header.
 */
export function useDraggableOffset() {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || d.pointerId !== e.pointerId) return;
      setOffset({
        x: Math.round(d.originX + (e.clientX - d.startX)),
        y: Math.round(d.originY + (e.clientY - d.startY)),
      });
    };
    const onUp = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || d.pointerId !== e.pointerId) return;
      dragRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, textarea")) return;
    e.preventDefault();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: offset.x,
      originY: offset.y,
    };
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Synthetic PointerEvents without OS pointer registry skip pointer capture cleanly
    }
  };

  const resetOffset = () => setOffset({ x: 0, y: 0 });

  return {
    offset,
    resetOffset,
    dragHandleProps: {
      onPointerDown,
      onDoubleClick: (e: ReactMouseEvent<HTMLElement>) => {
        if ((e.target as HTMLElement | null)?.closest("button, a, input, select")) return;
        resetOffset();
      },
    },
  };
}
