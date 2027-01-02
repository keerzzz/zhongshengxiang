// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@zsx/ui";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../i18n.js";
import { STARTER_LEXICON_BUNDLE } from "../data/starter-lexicon.js";
import {
  DEFAULT_USER_SETTINGS,
  readUserSettings,
  saveUserSettings,
  SESSION_API_KEY_STORAGE_KEY,
  USER_SETTINGS_STORAGE_KEY,
} from "../utils/user-settings.js";
import { SettingsView } from "./SettingsView.js";

function WebSettings() {
  const [settings, setSettings] = useState(readUserSettings);
  return (
    <TooltipProvider>
      <SettingsView
        locale="en-US"
        onLocaleChange={vi.fn()}
        bundle={STARTER_LEXICON_BUNDLE}
        lexiconSource="starter"
        userSettings={settings}
        importNotice={null}
        onDismissImportNotice={vi.fn()}
        onTriggerImportFile={vi.fn()}
        onUserSettingsChange={(next) => {
          setSettings(next);
          saveUserSettings(next);
        }}
      />
    </TooltipProvider>
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected request");
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

it("persists the selected Web format independently of credentials without calling the service", () => {
  render(<WebSettings />);
  const protocol = screen.getByTestId<HTMLSelectElement>("settings-ai-protocol");
  expect(protocol.value).toBe("");
  fireEvent.change(protocol, { target: { value: "json" } });
  fireEvent.change(screen.getByTestId("settings-ai-apikey-input"), {
    target: { value: "dummy-local-key" },
  });
  fireEvent.click(screen.getByTestId("settings-ai-validate-btn"));
  expect(screen.getByTestId("settings-ai-status").textContent).toContain("valid");
  expect(readUserSettings().aiRefine).toMatchObject({
    protocol: "json",
    apiKey: "dummy-local-key",
    rememberApiKey: false,
  });
  expect(window.localStorage.getItem(USER_SETTINGS_STORAGE_KEY)).not.toContain("dummy-local-key");
  expect(window.sessionStorage.getItem(SESSION_API_KEY_STORAGE_KEY)).toBe("dummy-local-key");
  fireEvent.click(screen.getByTestId("settings-ai-remember-key-switch"));
  expect(readUserSettings().aiRefine.rememberApiKey).toBe(true);
  expect(window.localStorage.getItem(USER_SETTINGS_STORAGE_KEY)).toContain("dummy-local-key");
  expect(window.sessionStorage.getItem(SESSION_API_KEY_STORAGE_KEY)).toBeNull();
  fireEvent.change(protocol, { target: { value: "sse" } });
  expect(readUserSettings().aiRefine.protocol).toBe("sse");
  fireEvent.click(screen.getByTestId("settings-ai-reset-btn"));
  expect(readUserSettings().aiRefine).toEqual(DEFAULT_USER_SETTINGS.aiRefine);
  expect(window.localStorage.getItem(USER_SETTINGS_STORAGE_KEY)).not.toContain("dummy-local-key");
  expect(fetch).not.toHaveBeenCalled();
});

it("ignores malformed protocol values and unremembered legacy browser keys", () => {
  window.localStorage.setItem(
    USER_SETTINGS_STORAGE_KEY,
    JSON.stringify({
      aiRefine: { protocol: "unknown", rememberApiKey: false, apiKey: "dummy-leftover" },
    }),
  );
  expect(readUserSettings().aiRefine).toEqual(DEFAULT_USER_SETTINGS.aiRefine);
  expect(fetch).not.toHaveBeenCalled();
});

it("hides the browser credential controls if native initialization did not supply a bridge", () => {
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: vi.fn() });
  sessionStorage.setItem(SESSION_API_KEY_STORAGE_KEY, "old-session");
  expect(readUserSettings().aiRefine.apiKey).toBe("");
  render(<WebSettings />);
  expect(screen.queryByTestId("settings-ai-apikey-input")).toBeNull();
  expect(screen.getByTestId("settings-ai-card").textContent).toContain("unavailable");
});
