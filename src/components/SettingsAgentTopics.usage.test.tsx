import { expect, spyOn, test } from "bun:test";
import { act } from "react";

import type { ProviderUsage } from "../../shared/protocol.ts";
import { openPage } from "../lib/page.fixture.ts";
import { SettingsProvider } from "../lib/settings.ts";
import { SETTINGS_STORAGE_KEY } from "../lib/themeBoot.ts";
import { UsagePage } from "./SettingsAgentTopics.tsx";

const HOUR = 3600_000;

test("Settings → Usage says an account's sign-in expired, and dashes a limit that started over since it was read", async () => {
  const now = Date.now();
  const expired: ProviderUsage = {
    id: "claude", key: "claude:a", account: "me@example.com", plan: "max", problem: "expired", checked_at: new Date(now - 30 * HOUR).toISOString(),
    windows: [
      { kind: "session", scope: null, used_percent: 87, resets_at: new Date(now - 25 * HOUR).toISOString(), starts_at: null },
      { kind: "week", scope: "Opus", used_percent: 40, resets_at: new Date(now + 50 * HOUR).toISOString(), starts_at: null },
    ],
  };
  let answered!: () => void;
  const answer = new Promise<void>((resolve) => { answered = resolve; });
  const page = openPage();
  page.window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ showUsage: true }));
  const fetch = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    switch (url.pathname) {
      case "/api/usage": queueMicrotask(answered); return Response.json({ server_time: new Date(now).toISOString(), providers: [expired] });
      case "/api/usage/statusline": return Response.json({ supported: false, installed: false });
      case "/api/cliproxy": return Response.json({ configured: false });
      default: throw new Error(`Unexpected request: ${String(input)}`);
    }
  }, { preconnect: globalThis.fetch.preconnect }));
  const resizeObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
  Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: page.window.ResizeObserver });
  try {
    await page.render(<SettingsProvider><UsagePage watching={false} /></SettingsProvider>);
    await act(async () => { await answer; });
    const account = page.one(".usage-settings-account");
    expect(account.querySelector(".usage-note.is-problem")?.textContent).toBe("Sign-in expired. Open Claude to renew it.");
    const [session, opus] = [...account.querySelectorAll<HTMLElement>(".usage-row")];
    expect(session!.classList.contains("is-over")).toBe(true);
    expect(session!.querySelector(".usage-row-value")?.textContent).toBe("—");
    expect(session!.querySelector(".usage-row-reset")?.textContent).toBe("Reset since last read");
    expect(opus!.querySelector(".usage-row-label")?.textContent).toBe("Weekly · Opus (29%/day)");
    expect(opus!.querySelector(".usage-row-value")?.textContent).toBe("60% left");
    expect(opus!.querySelector(".usage-row-reset")?.getAttribute("title")).toBeTruthy();
  } finally {
    try { await page.close(); } finally {
      fetch.mockRestore();
      if (resizeObserver) Object.defineProperty(globalThis, "ResizeObserver", resizeObserver);
      else Reflect.deleteProperty(globalThis, "ResizeObserver");
    }
  }
});
