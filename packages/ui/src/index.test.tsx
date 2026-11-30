// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COLOR_SCHEME_STORAGE_KEY,
  DimensionBadge,
  ElementCard,
  GuardrailBadge,
  NativeDialog,
  SupportMatrixBadge,
  ThemeToggle,
} from "./index.js";

function installMatchMediaMock(initialDark: boolean) {
  let matches = initialDark;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const mql: MediaQueryList = {
    media: "(prefers-color-scheme: dark)",
    get matches() {
      return matches;
    },
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
      if (typeof cb === "function") {
        listeners.add(cb as (event: MediaQueryListEvent) => void);
      }
    },
    removeEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
      if (typeof cb === "function") {
        listeners.delete(cb as (event: MediaQueryListEvent) => void);
      }
    },
    dispatchEvent: () => true,
  };

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn(() => mql),
  });

  return {
    emitChange(nextDark: boolean) {
      matches = nextDark;
      const evt = { matches: nextDark, media: "(prefers-color-scheme: dark)" } as MediaQueryListEvent;
      for (const listener of listeners) {
        listener(evt);
      }
    },
  };
}

describe("@zsx/ui components", () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="color-scheme" content="light dark" />';
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders ElementCard with FORBID opacity, aria-disabled, and non-bypassable toggle", () => {
    const onToggle = vi.fn();
    const onInspect = vi.fn();
    render(
      <ElementCard
        id="D3.MOVE.STATIC.locked"
        dimension="D3"
        nameZh="固定机位"
        nameEn="Static Camera"
        tier="core"
        locked
        forbiddenReason="Time-freeze recipe forbids static camera"
        support={{ kling: "native", veo: "prompt" }}
        selectedModel="kling"
        onToggle={onToggle}
        onInspect={onInspect}
      />,
    );

    const card = screen.getByText("D3.MOVE.STATIC.locked").closest("article");
    expect(card?.className).toContain("opacity-45");
    expect(screen.getByRole("status", { name: "FORCE_LOCK" })).toBeTruthy();
    expect(screen.getByText("Time-freeze recipe forbids static camera")).toBeTruthy();

    const toggleBtn = screen.getByRole("button", { name: /选用/ });
    expect(toggleBtn.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(toggleBtn);
    expect(onToggle).not.toHaveBeenCalled();

    const inspectBtn = screen.getByRole("button", { name: /查看 D3.MOVE.STATIC.locked 详情/ });
    fireEvent.click(inspectBtn);
    expect(onInspect).toHaveBeenCalledWith("D3.MOVE.STATIC.locked");
  });

  it("renders ElementCard normally when allowed and triggers onToggle", () => {
    const onToggle = vi.fn();
    render(
      <ElementCard
        id="D1.ROLE.ANIMAL.cat_orange"
        dimension="D1"
        nameZh="橘猫"
        nameEn="Orange tabby cat"
        supportLevel="native"
        selectedModel="kling"
        onToggle={onToggle}
      />,
    );

    const toggleBtn = screen.getByRole("button", { name: /选用/ });
    expect(toggleBtn.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(toggleBtn);
    expect(onToggle).toHaveBeenCalledWith("D1.ROLE.ANIMAL.cat_orange");
    expect(screen.getByRole("status", { name: "kling: native" })).toBeTruthy();
  });

  it("renders GuardrailBadge modes with icons and recipe attribution", () => {
    render(
      <div>
        <GuardrailBadge mode="force_lock" reason="Locked to 9:16" recipeName="RCP.001" />
        <GuardrailBadge mode="blocked" reason="Lip-sync conflict" />
        <GuardrailBadge mode="warning" reason="Duration clamped to 6s" />
        <DimensionBadge dimension="D4" label="D4 Spec" />
      </div>,
    );

    expect(screen.getByText("FORCE_LOCK")).toBeTruthy();
    expect(screen.getByText("[RCP.001]")).toBeTruthy();
    expect(screen.getByText("BLOCKED")).toBeTruthy();
    expect(screen.getByText("WARNING")).toBeTruthy();
    expect(screen.getByText("D4 Spec")).toBeTruthy();
  });

  it("renders SupportMatrixBadge for both single-model and full matrix views", () => {
    const support = {
      kling: "native",
      veo: "prompt",
      hailuo: "prompt-weak",
      pika: "unsupported",
    } as const;

    const { rerender } = render(
      <SupportMatrixBadge support={support} selectedModel="kling" />,
    );
    expect(screen.getByRole("status", { name: "kling: native" })).toBeTruthy();

    rerender(<SupportMatrixBadge support={support} selectedModel="veo" showAll />);
    expect(screen.getByRole("status", { name: "veo: prompt" })).toBeTruthy();
    expect(screen.getByRole("status", { name: "hailuo: prompt-weak" })).toBeTruthy();
    expect(screen.getByRole("status", { name: "pika: unsupported" })).toBeTruthy();
  });

  it("renders NativeDialog without role=dialog or aria-modal and resets returnValue on close", () => {
    const showModalSpy = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    const closeSpy = vi.fn(function (this: HTMLDialogElement, rv?: string) {
      if (rv !== undefined) {
        this.returnValue = rv;
      }
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });

    HTMLDialogElement.prototype.showModal = showModalSpy;
    HTMLDialogElement.prototype.close = closeSpy;

    const onClose = vi.fn();
    render(
      <NativeDialog open onClose={onClose} title="Asset Details">
        <p>Body content</p>
      </NativeDialog>,
    );

    const dialog = document.querySelector("dialog") as HTMLDialogElement;
    expect(dialog).toBeTruthy();
    expect(dialog.getAttribute("role")).toBeNull();
    expect(dialog.getAttribute("aria-modal")).toBeNull();
    expect(dialog.getAttribute("closedby")).toBe("any");
    expect(showModalSpy).toHaveBeenCalledTimes(1);

    const heading = screen.getByRole("heading", { level: 1, name: "Asset Details" });
    expect(dialog.getAttribute("aria-labelledby")).toBe(heading.id);

    dialog.returnValue = "confirm";
    dialog.dispatchEvent(new Event("close"));
    expect(onClose).toHaveBeenCalledWith("confirm");
    expect(dialog.returnValue).toBe("");
  });

  it("ThemeToggle follows two-state override contract, syncs storage events, and preserves overrides on OS change", () => {
    const mm = installMatchMediaMock(true); // System prefers dark
    render(<ThemeToggle locale="en-US" showLabel />);

    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    const btn = screen.getByRole("button");
    expect(meta?.content).toBe("light dark");
    expect(btn.getAttribute("data-scheme")).toBe("dark");

    // 1. Toggle from dark (system) -> light (override)
    fireEvent.click(btn);
    expect(window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBe("light");
    expect(meta?.content).toBe("light");
    expect(btn.getAttribute("data-scheme")).toBe("light");

    // 2. OS switches to light -> stored override MUST NOT be deleted
    mm.emitChange(false);
    expect(window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBe("light");

    // 3. OS switches back to dark -> toggle back to dark (matches system) removes override
    mm.emitChange(true);
    fireEvent.click(btn);
    expect(window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBeNull();
    expect(meta?.content).toBe("light dark");

    // 4. Cross-tab storage sync updates meta
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: COLOR_SCHEME_STORAGE_KEY,
        newValue: "light",
      }),
    );
    expect(meta?.content).toBe("light");
  });
});
