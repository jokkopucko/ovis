import { afterEach, beforeEach, expect, it, mock, spyOn } from "bun:test";
import { act } from "react";

import type { AgentStatus, SlashCommand } from "../../shared/protocol.ts";
import * as settingsModule from "../lib/settings.ts";
import * as commandsModule from "../lib/usePaneCommands.ts";
import * as usageModule from "../lib/usage.ts";
import * as voiceModule from "./VoiceInput.tsx";
import * as facesModule from "../lib/fontFaces.ts";
import { composerDrafts } from "../lib/composerDraft.ts";
import { paneLifetimes } from "../lib/paneLifetime.ts";
import { openPage, type Page } from "../lib/page.fixture.ts";
import { Composer, type ComposerProps } from "./Composer.tsx";

// The Close tab button asks the agent to run the close-tab skill the settings name, after a yes
const pane = "close-pane", draftKey = `ovis:composer-draft:${pane}`;
const saved = new Map<string, PropertyDescriptor | undefined>();
let page: Page;
let closeSkill = "close-tab";
let commands: SlashCommand[] = [];

beforeEach(() => {
  closeSkill = "close-tab";
  commands = [{ name: "jokko:close-tab", description: "", source: "skill" }];
  page = openPage("https://ovis.test/");
  const values = {
    HTMLElement: page.window.HTMLElement,
    ResizeObserver: page.window.ResizeObserver,
    requestAnimationFrame: page.window.requestAnimationFrame.bind(page.window),
    cancelAnimationFrame: page.window.cancelAnimationFrame.bind(page.window),
  };
  for (const [key, value] of Object.entries(values)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const data = new Map<string, string>();
  spyOn(paneLifetimes.paneStorage, "getItem").mockImplementation((key) => data.get(key) ?? null);
  spyOn(paneLifetimes.paneStorage, "setItem").mockImplementation((key, value) => { data.set(key, value); });
  spyOn(paneLifetimes.paneStorage, "removeItem").mockImplementation((key) => { data.delete(key); });
  spyOn(settingsModule, "useSettings").mockImplementation(() => ({ settings: { ...settingsModule.DEFAULT_SETTINGS, showUsage: false, composerCloseSkill: closeSkill }, resolvedLanguage: "en" }) as ReturnType<typeof settingsModule.useSettings>);
  spyOn(commandsModule, "usePaneCommands").mockImplementation(() => commands);
  spyOn(usageModule, "useUsage").mockReturnValue({ report: null } as ReturnType<typeof usageModule.useUsage>);
  spyOn(facesModule, "useFacesArrived").mockReturnValue(0);
  spyOn(voiceModule, "useDictation").mockReturnValue({ shown: false, voice: { state: "idle" }, forget() {} } as unknown as ReturnType<typeof voiceModule.useDictation>);
  composerDrafts.set(draftKey, "", "replace");
});

afterEach(async () => {
  await page.close();
  composerDrafts.set(draftKey, "", "replace");
  mock.restore();
  for (const [key, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  saved.clear();
});

function props(sent: unknown[][], agent = "claude", agentStatus: AgentStatus = "idle"): ComposerProps {
  return { paneId: pane, agent, agentStatus, connected: true, autoFocus: false, onSend: (...args) => { sent.push(args); return true; }, onAbort() {}, onUploadImage: async () => "" };
}

const closeSelector = "button.composer-close-tab";
const dialogSelector = '[role="alertdialog"]';

function closeButton(): HTMLButtonElement {
  return page.one<HTMLButtonElement>(closeSelector);
}

function dialogButton(label: string): HTMLButtonElement {
  const button = [...document.querySelectorAll<HTMLButtonElement>(`${dialogSelector} button`)]
    .find((button) => button.textContent === label);
  if (!button) throw new Error(`No confirmation dialog button labeled "${label}"`);
  return button;
}

const dialogShown = () => document.querySelector(dialogSelector) !== null;

it("draws no Close tab button until this device names the skill", async () => {
  closeSkill = "";
  await page.render(<Composer {...props([])} />);
  expect(page.container.querySelector(closeSelector)).toBeNull();
});

it("draws no button where the pane's agent does not list the skill", async () => {
  commands = [{ name: "jokko:other", description: "", source: "skill" }];
  await page.render(<Composer {...props([])} />);
  expect(page.container.querySelector(closeSelector)).toBeNull();
});

it("asks first, and sends the skill in Claude's form after the yes", async () => {
  const sent: unknown[][] = [];
  await page.render(<Composer {...props(sent)} />);
  await act(async () => { closeButton().click(); });
  expect(dialogShown()).toBe(true);
  expect(sent).toEqual([]);
  await act(async () => { dialogButton("Close tab").click(); });
  expect(sent.map((call) => call[0])).toEqual(["/jokko:close-tab"]);
  expect(dialogShown()).toBe(false);
});

it("sends Codex's `$` form", async () => {
  commands = [{ name: "jokko:close-tab", description: "", source: "skill", trigger: "$" }];
  const sent: unknown[][] = [];
  await page.render(<Composer {...props(sent, "codex")} />);
  await act(async () => { closeButton().click(); });
  await act(async () => { dialogButton("Close tab").click(); });
  expect(sent.map((call) => call[0])).toEqual(["$jokko:close-tab"]);
});

it("sends nothing on Cancel", async () => {
  const sent: unknown[][] = [];
  await page.render(<Composer {...props(sent)} />);
  await act(async () => { closeButton().click(); });
  await act(async () => { dialogButton("Cancel").click(); });
  expect(sent).toEqual([]);
  expect(dialogShown()).toBe(false);
});

it.each([
  ["over a draft", () => composerDrafts.set(draftKey, "my own words", "replace"), "idle"],
  ["while the agent works", () => {}, "working"],
] as const)("is off %s", async (_name, arrange, status) => {
  arrange();
  await page.render(<Composer {...props([], "claude", status)} />);
  expect(closeButton().disabled).toBe(true);
});
