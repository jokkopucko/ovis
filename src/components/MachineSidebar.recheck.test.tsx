import { afterEach, beforeEach, expect, it, jest, spyOn } from "bun:test";
import { act, createElement } from "react";
import { openPage, type Page } from "../lib/page.fixture.ts";

import type { Machine } from "../../shared/machines.ts";
import type { AppActions } from "../lib/actions.ts";
import { SettingsProvider } from "../lib/settings.ts";
import { PagePcs } from "./PagePcs.tsx";
import { MachineActionBanner, MachineSidebar } from "./MachineSidebar.tsx";
import { RECHECK_HOLD_MS } from "./MachineOffLine.tsx";
import { getTransport, setTransport } from "../lib/transport.ts";
import type { DesktopKeyPcs } from "../lib/account/desktopPcs.ts";
import { generateKeyPair } from "../../shared/relay-e2ee.ts";
import { deriveServerId } from "../../shared/relay-server-proof.ts";

const actions = new Proxy({}, { get: () => () => {} }) as AppActions;
const activity = { seqs: () => new Map<string, number>(), status: () => undefined };
const local = { id: "local", kind: "local", name: "Desk", enabled: true, state: "connected", snapshot: null, error: null, action_required: null, remote_ovis: null } as unknown as Machine;
const relayPc = (patch: Partial<Machine>): Machine =>
  ({ id: "hh", kind: "relay", name: "HostHatch", enabled: true, state: "reconnecting", snapshot: null, error: "The PC did not answer through the relay", action_required: null, remote_ovis: null, ...patch }) as unknown as Machine;

// a PC this server reaches over SSH that refused: Check again asks it now; a relay PC is retried by the server alone
const sshPc = (patch: Partial<Machine>): Machine =>
  ({ id: "hh", kind: "ssh", name: "HostHatch", enabled: true, state: "reconnecting", snapshot: null, error: "ssh: connect to host hh.example port 22: Connection refused", action_required: null, remote_ovis: null, ...patch }) as unknown as Machine;

let page: Page;
let htmlElement: PropertyDescriptor | undefined;
const dimensions = { offsetWidth: 200, offsetHeight: 100 };
const savedDimensions = new Map<string, PropertyDescriptor | undefined>();

beforeEach(() => {
  page = openPage();
  Object.defineProperty(page.window.navigator, "platform", { configurable: true, value: "Linux" });
  Object.defineProperty(page.window.navigator, "userAgent", { configurable: true, value: "test" });
  Object.defineProperty(page.window, "innerWidth", { configurable: true, value: 1280 });
  Object.defineProperty(page.window, "innerHeight", { configurable: true, value: 800 });
  Object.defineProperty(page.window, "requestAnimationFrame", { configurable: true, value: (run: FrameRequestCallback) => { run(0); return 1; } });
  Object.defineProperty(page.window, "cancelAnimationFrame", { configurable: true, value: () => {} });
  for (const [key, value] of Object.entries(dimensions)) {
    savedDimensions.set(key, Object.getOwnPropertyDescriptor(page.window.HTMLElement.prototype, key));
    Object.defineProperty(page.window.HTMLElement.prototype, key, { configurable: true, value });
  }
  htmlElement = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: page.window.HTMLElement });
});

afterEach(async () => {
  jest.useRealTimers();
  await page.close();
  for (const [key, descriptor] of savedDimensions) {
    if (descriptor) Object.defineProperty(page.window.HTMLElement.prototype, key, descriptor);
    else Reflect.deleteProperty(page.window.HTMLElement.prototype, key);
  }
  savedDimensions.clear();
  if (htmlElement) Object.defineProperty(globalThis, "HTMLElement", htmlElement);
  else Reflect.deleteProperty(globalThis, "HTMLElement");
});

const mount = async (machines: Machine[], watching = false) => {
  await page.render(createElement(SettingsProvider, null, createElement(MachineSidebar, {
      machines, selectedMachineId: "local", selectedPaneId: null, activity, actions, watching,
      onSelect: () => {}, onNew: () => {}, onSetup: () => {}, onUsageLogin: () => {},
    })));
  const offline = page.container.querySelector<HTMLButtonElement>('.machine-offline-toggle[aria-expanded="false"]');
  if (offline) await act(async () => { offline.click(); });
};
const recheckButtons = () => [...page.container.querySelectorAll<HTMLButtonElement>("button.machine-recheck")];
// a PC's menu follows its row and closes once the row has no room in view: happy-dom lays nothing out, so every box gets one
const laidOut = () => {
  for (const [key, value] of Object.entries({ clientWidth: 200, clientHeight: 800 })) Object.defineProperty(page.window.HTMLElement.prototype, key, { configurable: true, value });
  // and it samples the row every frame: a frame that ran at once would sample forever
  Object.defineProperty(page.window, "requestAnimationFrame", { configurable: true, value: () => 1 });
  spyOn(page.window.HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new page.window.DOMRect(0, 0, 200, 24));
};

it("asks the server to try an off PC now on Check again, once per hold however often it is pressed or drawn again", async () => {
  jest.useFakeTimers();
  const asked: { url: string; method: string | undefined }[] = [];
  const fetched = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
    asked.push({ url: String(input), method: init?.method });
    return new Response(JSON.stringify({ error: { code: "machine_offline", message: "This PC is disconnected" } }), { status: 503, headers: { "content-type": "application/json" } });
  }) as typeof fetch);
  try {
    await mount([local, sshPc({})]);
    const line = page.one('[class="machine-off"]');
    expect(line.textContent).toContain("hh.example:22 refused the SSH connection");
    const [button] = recheckButtons();
    expect(button?.textContent).toBe("Check again");
    await act(async () => { button!.click(); });
    await act(async () => { recheckButtons()[0]!.click(); });
    expect(asked).toEqual([{ url: expect.stringContaining("/api/machines/hh/session"), method: undefined }]);
    expect([recheckButtons()[0]?.textContent, recheckButtons()[0]!.getAttribute("aria-disabled")]).toEqual(["Checking…", "true"]);
    expect(page.container.querySelectorAll('[class="machine-error"]')).toHaveLength(0);
    await page.render(null);
    await mount([local, sshPc({})]);
    await act(async () => { recheckButtons()[0]!.click(); });
    expect(asked).toHaveLength(1);
    await act(async () => { jest.advanceTimersByTime(RECHECK_HOLD_MS - 1); });
    expect(recheckButtons()[0]!.getAttribute("aria-disabled")).toBe("true");
    await act(async () => { jest.advanceTimersByTime(1); });
    expect([recheckButtons()[0]?.textContent, recheckButtons()[0]!.getAttribute("aria-disabled")]).toEqual(["Check again", null]);
    await act(async () => { recheckButtons()[0]!.click(); });
    expect(asked).toHaveLength(2);
  } finally {
    fetched.mockRestore();
  }
});

it("says an SSH PC that got in and kept failing could not be reached once it failed as long as a relay PC's open may, with why and Check again", async () => {
  await mount([local, sshPc({ id: "away", error: "Remote herdr unavailable (503)", failing_ms: 4_000 })]);
  const group = () => page.container.querySelector('[aria-label="PC HostHatch"]');
  expect(group()?.querySelector(".machine-state")?.textContent).toStartWith("Reconnecting…");
  expect(recheckButtons()).toEqual([]);
  await page.render(null);
  await mount([local, sshPc({ id: "away", error: "Remote herdr unavailable (503)", failing_ms: 10_000 })]);
  expect(group()?.querySelector(".machine-state-word")?.textContent).toBe("Could not reach this machine");
  expect(group()?.querySelector(".machine-state-detail")?.textContent).toContain("HostHatch answered but did not finish connecting in time.");
  expect(recheckButtons().map((button) => button.textContent)).toEqual(["Check again"]);
});

it("asks for the Tailscale approval an SSH PC's login waits on, with its link, never as a PC that could not be reached", async () => {
  const check = "# Tailscale SSH requires an additional check.\n# To authenticate, visit: https://login.tailscale.com/a/l15fd6b00309cea";
  await mount([local, sshPc({ id: "check", error: check, action_required: "tailscale_check", failing_ms: 60_000, retry_in_ms: 8_000 })]);
  const group = page.container.querySelector('[aria-label="PC HostHatch"]')!;
  expect(group.querySelector(".machine-action-text strong")?.textContent).toBe("Approve this SSH login in Tailscale");
  expect(group.querySelector(".machine-dot")?.className).toBe("machine-dot is-setup");
  expect([...group.querySelectorAll<HTMLAnchorElement>(".machine-action a")].map((link) => link.href)).toEqual(["https://login.tailscale.com/a/l15fd6b00309cea"]);
  expect(group.textContent).not.toContain("Could not reach this machine");
  expect(group.textContent).not.toContain("did not finish connecting");
  expect(recheckButtons()).toEqual([]);
});

it("says above the page that an SSH PC waits on its Tailscale approval, with the link, where the sidebar is folded away", async () => {
  const check = "# Tailscale SSH requires an additional check.\n# To authenticate, visit: https://login.tailscale.com/a/l15fd6b00309cea";
  await page.render(createElement(SettingsProvider, null, createElement(MachineActionBanner, { machines: [local, sshPc({ id: "check", error: check, action_required: "tailscale_check" })], onSetup: () => {} })));
  const notice = page.one(".update-notice");
  expect(notice.querySelector("span")?.textContent).toBe("HostHatch waits for you to approve its SSH login in Tailscale.");
  expect([...notice.querySelectorAll<HTMLAnchorElement>("a")].map((link) => [link.textContent, link.href])).toEqual([["Approve in Tailscale", "https://login.tailscale.com/a/l15fd6b00309cea"]]);
  expect(notice.textContent).not.toContain("web access setup");
});

it("says on the off row how long until the server tries the PC again on its own, counting down, and nothing once the time has come", async () => {
  jest.useFakeTimers();
  const retryIn = () => page.container.querySelector(".machine-retry-in")?.textContent ?? null;
  await mount([local, sshPc({ id: "count", retry_in_ms: 8_000 })]);
  expect(retryIn()).toBe("Trying again in 8 s");
  // read where the reader comes to it, not out loud each second from the row's status
  expect(page.container.querySelector('[role="status"] .machine-retry-in')).toBeNull();
  await act(async () => { jest.advanceTimersByTime(3_000); });
  expect(retryIn()).toBe("Trying again in 5 s");
  await act(async () => { jest.advanceTimersByTime(5_000); });
  expect(retryIn()).toBeNull();
  await page.render(null);
  // a server that does not say (an older one, or one trying it right now) gets no count
  await mount([local, sshPc({ id: "count" })]);
  expect(retryIn()).toBeNull();
});

it("tells a failed ask on the off row, and drops it for good when the PC answers", async () => {
  const fetched = spyOn(globalThis, "fetch").mockImplementation((async (_input: RequestInfo | URL, _init?: RequestInit) =>
    new Response(JSON.stringify({ error: { code: "remote_unavailable", message: "Temporary gateway error" } }), { status: 502, headers: { "content-type": "application/json" } })) as typeof fetch);
  const failures = () => [...page.container.querySelectorAll('p[role="alert"]')].map((node) => node.textContent);
  try {
    await mount([local, sshPc({ id: "gw" })]);
    await act(async () => {
      const [check] = recheckButtons();
      check?.focus();
      check?.click();
    });
    expect(failures()).toEqual([expect.stringContaining("Temporary gateway error")]);
    await page.render(createElement(SettingsProvider, null, createElement(MachineSidebar, {
      machines: [local, sshPc({ id: "gw", state: "connected", error: null })], selectedMachineId: "local", selectedPaneId: null, activity, actions,
      onSelect: () => {}, onNew: () => {}, onSetup: () => {}, onUsageLogin: () => {},
    })));
    expect(failures()).toEqual([]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Collapse HostHatch");
    await page.render(createElement(SettingsProvider, null, createElement(MachineSidebar, {
      machines: [local, sshPc({ id: "gw" })], selectedMachineId: "local", selectedPaneId: null, activity, actions,
      onSelect: () => {}, onNew: () => {}, onSetup: () => {}, onUsageLogin: () => {},
    })));
    expect(failures()).toEqual([]);
  } finally {
    fetched.mockRestore();
  }
});

it("says nothing of an earlier ask that fails after a later one", async () => {
  jest.useFakeTimers();
  const first = Promise.withResolvers<Response>();
  let calls = 0;
  const fetched = spyOn(globalThis, "fetch").mockImplementation((async (_input: RequestInfo | URL, _init?: RequestInit) => {
    calls++;
    return calls === 1 ? first.promise : new Response(JSON.stringify({ error: { code: "machine_offline", message: "This PC is disconnected" } }), { status: 503, headers: { "content-type": "application/json" } });
  }) as typeof fetch);
  try {
    await mount([local, sshPc({ id: "late" })]);
    await act(async () => { recheckButtons()[0]!.click(); });
    await act(async () => { jest.advanceTimersByTime(RECHECK_HOLD_MS); });
    await act(async () => { recheckButtons()[0]!.click(); });
    await act(async () => { first.resolve(new Response(JSON.stringify({ error: { code: "remote_unavailable", message: "Temporary gateway error" } }), { status: 502, headers: { "content-type": "application/json" } })); });
    expect(calls).toBe(2);
    expect(page.container.querySelectorAll('p[role="alert"]')).toHaveLength(0);
  } finally {
    fetched.mockRestore();
  }
});

it("offers no Check again for a connected PC, offers it on an off PC of the relay as on every off row, and to a device that only watches says why without it", async () => {
  await mount([local, relayPc({ state: "connected", error: null })]);
  expect(recheckButtons()).toHaveLength(0);
  await page.render(null);
  // the server keeps trying a relay PC by itself, and Check again asks it to try now: an off row says so as every list's does
  await mount([local, relayPc({})]);
  expect(recheckButtons()).toHaveLength(1);
  expect(page.one('[class^="machine-dot"]').getAttribute("title")).toBe("Off · The relay answered, but the PC did not.");
  expect(page.one('[class="machine-off"]').textContent).toContain("Off · The relay answered, but the PC did not.");
  await page.render(null);
  await mount([local, sshPc({})], true);
  expect(recheckButtons()).toHaveLength(0);
  expect(page.one('[class="machine-off"]').textContent).toContain("refused the SSH connection");
});

it("tells a lost relay carrier as a mark beside the PC's own name that opens why and Retry, the lone PC's header kept", async () => {
  const transport = getTransport();
  let retried = 0;
  const at = Date.now() - 120_000;
  // the page lays nothing out: a placed menu would find its anchor out of view and close
  Object.defineProperty(page.window, "requestAnimationFrame", { configurable: true, value: () => 1 });
  const open = async () => {
    await page.render(createElement(SettingsProvider, null, createElement(MachineSidebar, {
      machines: [local], selectedMachineId: "local", selectedPaneId: null, activity, actions,
      onSelect: () => {}, onNew: () => {}, onSetup: () => {}, onUsageLogin: () => {}, carrierLost: { at, retry: () => { retried++; } },
    })));
    const mark = page.one('section[aria-label="PC Desk"] header button.machine-lost');
    expect(page.container.querySelector(".machine-header .machine-new")).toBeNull();
    const words = [mark.getAttribute("aria-label"), page.one('[class="machine-state visually-hidden"]').textContent];
    await act(async () => { (mark as HTMLButtonElement).click(); });
    return words;
  };
  // the menu is drawn on the page's body, outside the sidebar
  const note = () => page.container.ownerDocument.querySelector(".machine-menu-note")?.textContent;
  try {
    expect(await open()).toEqual(["Could not reach this machine", "Could not reach this machine"]);
    expect(note()).toBe("Checked 2 min ago.");
    await page.render(null);
    // the reconnect found the relay, and nobody there for the PC: #4909's words for it
    setTransport({ ...transport, unreached: "pc" });
    expect(await open()).toEqual(["Off", "Off"]);
    expect(note()).toBe("The relay answered, but the PC did not. Checked 2 min ago.");
    await act(async () => { [...page.container.ownerDocument.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent?.includes("Retry"))!.click(); });
    expect(retried).toBe(1);
  } finally { setTransport(transport); }
});

it("draws a PC this one only watches there as view only: it says so and offers no new workspace", async () => {
  await mount([local, relayPc({ state: "connected", error: null, view_only: true })]);
  const group = page.one('section[aria-label="PC HostHatch"]');
  expect(group.textContent).toContain("View only");
  const header = group.querySelector<HTMLElement>(".machine-header")!;
  laidOut();
  await act(async () => { header.dispatchEvent(new page.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }) as unknown as Event); });
  const create = document.querySelector<HTMLButtonElement>('[data-item="new"]');
  expect(create?.getAttribute("aria-disabled")).toBe("true");
});

it("names the way each PC is reached beside its name, and opens its menu from the keyboard with no button of its own", async () => {
  const ways = (machines: Machine[]) => machines.map((machine) => page.one(`section[aria-label="PC ${machine.name}"]`).querySelector("[data-way]")?.textContent ?? null);
  const pcs = [local, relayPc({ id: "a", name: "Through", state: "connected", error: null, route: "relay" }), relayPc({ id: "b", name: "Tailnet", state: "connected", error: null, route: "direct", direct_via: "tailscale" }),
    relayPc({ id: "c", name: "Home", state: "connected", error: null, route: "direct", direct_via: "lan" }), sshPc({ id: "d", name: "Box" })];
  await mount(pcs);
  expect(ways(pcs)).toEqual([null, "Relay", "Tailscale", "Same Wi-Fi", "SSH"]);
  const header = page.one('section[aria-label="PC Box"]').querySelector<HTMLElement>(".machine-header")!;
  // drawn, the title is its one control; a screen reader also gets the menu as a button the Tab key skips
  expect([...header.querySelectorAll("button")].map((button) => [button.className, button.tabIndex])).toEqual([["machine-title", 0], ["visually-hidden machine-menu-reader", -1]]);
  const title = header.querySelector<HTMLButtonElement>("button.machine-title")!;
  laidOut();
  await act(async () => { title.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }) as unknown as Event); });
  const items = [...document.querySelectorAll<HTMLElement>("[data-item]")].map((item) => item.dataset["item"]);
  expect(items[0]).toBe("new");
  expect(items).toContain("remove");
});

it("opens a PC's menu from the button a screen reader reads, and leaves a Tailscale or Same Wi-Fi word unsaid when an older server does not tell", async () => {
  await mount([local, relayPc({ id: "e", name: "Older", state: "connected", error: null, route: "direct" })]);
  const header = page.one('section[aria-label="PC Older"]').querySelector<HTMLElement>(".machine-header")!;
  expect(header.querySelector("[data-way]")).toBeNull();
  laidOut();
  await act(async () => { header.querySelector<HTMLButtonElement>(".machine-menu-reader")!.click(); });
  expect(document.querySelector(".machine-menu-state")?.textContent).toBe("On \u00b7 Direct connection");
  expect(header.querySelector(".machine-title")!.getAttribute("aria-haspopup")).toBeNull();
});

it("names the PC Remove PC asks about with the tail that tells it from another PC of its name", async () => {
  await mount([local, sshPc({ id: "d", name: "Box", state: "connected", error: null, server_id: `0105${"a".repeat(28)}` }), sshPc({ id: "e", name: "Box", state: "connected", error: null, server_id: `29c6${"b".repeat(28)}` })]);
  const title = page.container.querySelectorAll('section[aria-label="PC Box"]')[1]!.querySelector<HTMLButtonElement>("button.machine-title")!;
  laidOut();
  await act(async () => { title.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }) as unknown as Event); });
  await act(async () => { document.querySelector<HTMLElement>('[data-item="remove"]')!.click(); });
  expect(document.querySelector('[role="alertdialog"]')!.textContent).toStartWith("Remove PC Box · 29c6?");
});

it("opens a PC's menu on Ctrl+click, where no contextmenu comes, without folding the PC", async () => {
  await mount([local, sshPc({ id: "d", name: "Box", state: "connected", error: null })]);
  const title = page.one('section[aria-label="PC Box"]').querySelector<HTMLButtonElement>("button.machine-title")!;
  const folded = title.getAttribute("aria-expanded");
  laidOut();
  await act(async () => { title.dispatchEvent(new page.window.MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true, button: 0, clientX: 10, clientY: 10 }) as unknown as Event); });
  expect(document.querySelector('[data-item="new"]')).not.toBeNull();
  expect(title.getAttribute("aria-expanded")).toBe(folded);
});

it("says on the desktop's link row why an account PC that answers could not be opened, and checks it again through the window's list", async () => {
  const officeId = deriveServerId(generateKeyPair().publicKey);
  const asked: string[] = [];
  // the window's own list (useDesktopKeyPcs): Office answers its checks, and its tunnel's open ran out of time
  const keyPcs = (failures: DesktopKeyPcs["failures"]): DesktopKeyPcs => ({
    pcs: [{ server_id: officeId, name: "Office" }], status: new Map([[officeId, { kind: "answered", route: "relay", rttMs: 3 } as const]]),
    failures, accountOff: new Set(), recheck: (serverId) => { asked.push(serverId); }, signInAgain: null, account: undefined, remove: () => {}, restore: () => {},
    fallbackFor: () => false,
  });
  const draw = (failures: DesktopKeyPcs["failures"]) => page.render(<SettingsProvider><PagePcs shown desktop={keyPcs(failures)}>{createElement(MachineSidebar, {
    machines: [local], selectedMachineId: "local", selectedPaneId: null, activity, actions,
    onSelect: () => {}, onNew: () => {}, onSetup: () => {}, onUsageLogin: () => {},
  })}</PagePcs></SettingsProvider>);
  const row = () => page.container.querySelector(`a[href="/s/${officeId}/"]`)?.closest("li") ?? null;
  const said = () => ({ state: row()?.getAttribute("data-pc-state") ?? null, reason: row()?.querySelector(".shell-pc-reason")?.textContent ?? null,
    checkAgain: row()?.querySelector("button.shell-pc-check")?.textContent ?? null });
  await draw(new Map([[officeId, "pc-unresponsive"]]));
  expect(said()).toEqual({ state: "failed", reason: "Could not reach this machine", checkAgain: "Check again" });
  await act(async () => { row()!.querySelector<HTMLButtonElement>("button.shell-pc-check")!.click(); });
  expect(asked).toEqual([officeId]);
  // with nothing failed, the same check reads as on
  await draw(new Map());
  expect(said()).toEqual({ state: "on", reason: null, checkAgain: null });
});

it("shows non-SSH timeout and permission errors on an SSH PC verbatim instead of SSH transport wording (#3439)", async () => {
  for (const error of ["request timeout after 10s", "EACCES: permission denied, open '/tmp/foo'"]) {
    await mount([local, sshPc({ id: "nonssh", name: "Box", state: "error", error })]);
    const group = page.one('section[aria-label="PC Box"]');
    expect(group.querySelector(".machine-off")).toBeNull();
    expect(group.querySelector(".machine-state-detail")?.textContent).toBe(error);
    expect(group.querySelector(".machine-state-raw")).toBeNull();
    expect(group.querySelector(".machine-state-next")).toBeNull();
    await page.render(null);
  }
});

it("keeps a folded unreachable PC to its header line and its status dot", async () => {
  await mount([local, sshPc({})]);
  const fold = () => page.one<HTMLButtonElement>('[aria-label="PC HostHatch"] .machine-title').click();
  const offLines = () => page.container.querySelectorAll(".machine-off");
  expect([offLines().length, recheckButtons().length]).toEqual([1, 1]);
  await act(async () => { fold(); });
  expect([offLines().length, recheckButtons().length]).toEqual([0, 0]);
  expect(page.one('[aria-label="PC HostHatch"] .machine-dot').getAttribute("title")).toBe("Could not reach this machine");
  await act(async () => { fold(); });
  expect([offLines().length, recheckButtons().length]).toEqual([1, 1]);
});
