/**
 * The terminal (src/lib/ghostty/) reads no CSS, so `terminalTheme()` mirrors the
 * `--term-*` tokens of each theme for PaneTerminal's theme object.
 */

import type { TelemetrySettings } from "../../shared/telemetry.ts";
import { MAX_PINS, mirrorPalette, SHARED_SETTING_KEYS, type SharedSettingKey } from "../../shared/preferences.ts";
import { browserBlockedSites } from "../../shared/browser-policy.ts";
import { cutText } from "../../shared/cut-text.ts";
import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DEFAULT_THEME, terminalColors, themeColor as themeTableColor, type DrawnTheme, type ThemeId } from "./themes.ts";
import { bootRows, drawnTheme, NO_CUSTOM_THEMES, sanitizeCustomThemes, type CustomThemes } from "./customThemes.ts";
import { LANGUAGE_SETTINGS, languageLoaded, loadLanguage, LOCALE_TAGS, resolveLanguage, setCurrentLanguage, type Language, type LanguageSetting } from "./i18n.ts";
import type { AlertPrefs, DoneAlerts } from "../../shared/notify-policy.ts";
import { AGENT_GROUP_SORTS, type AgentGroupSort } from "../../shared/attention.ts";
import { chatFontStack, sanitizeFontFamily } from "./fontFamily.ts";
import { fontScale, sanitizeUiFontSize, uiFontStack } from "./typography.ts";
import { sanitizeKeyBarExtras, type KeyBarExtra } from "./keys.ts";
import { DEFAULT_KEY_BAR_ITEMS, migrateKeyBarItems, sanitizeKeyBarItems, withControls, withHistoryKey, type KeyBarCustomStyle, type KeyBarItem } from "./keyBar.ts";
import { applyThemeEntry, CUSTOM_ROWS_STORAGE_KEY, CUSTOM_THEMES_STORAGE_KEY, DARK_QUERY, DEFAULT_MARKDOWN_STYLE, defaultThemeSetting, MARKDOWN_STYLE_STORAGE_KEY, MARKDOWN_STYLES, readStoredAppearance, resolveTheme, sanitizeAppearance, sanitizeMarkdownStyle, savedMarkdownStyle, SETTINGS_STORAGE_KEY, THEMES_STORAGE_KEY, type MarkdownStyle, type ResolvedTheme, type ThemeSetting } from "./themeBoot.ts";

export { DEFAULT_MARKDOWN_STYLE, MARKDOWN_STYLE_STORAGE_KEY, MARKDOWN_STYLES, resolveTheme };
export type { MarkdownStyle, ResolvedTheme, ThemeSetting };
export type Density = "compact" | "comfortable";
export type PhoneTabs = "row" | "header";
export type SidebarRows = "one" | "two";
export type AgentOrder = "waiting" | "workspace" | "activity";
/**
 * The Agents list's sort, kept on this device as By state is (agentGroups): Agents order's own value (`order`) or
 * Name, and whether Name or Activity runs the other way (Z to A, the oldest change first)
 */
export interface AgentSort { by: "order" | "name"; reverse: boolean }
export { AGENT_GROUP_SORTS, type AgentGroupSort } from "../../shared/attention.ts";
export type AgentMarks = "color" | "mono";
export type UsageCount = "used" | "left";
/** the limit a plan meter shows: the plan's week, or its short session (5 hours on Claude and Codex) */
export type UsageGlance = "week" | "session";
export type Palette = ThemeId;
export type ChatWidth = "narrow" | "default" | "wide" | "full";
export const CHAT_WIDTHS: readonly ChatWidth[] = ["narrow", "default", "wide", "full"];
export type VoiceButton = "auto" | "on" | "off";
export const VOICE_BUTTONS: readonly VoiceButton[] = ["auto", "on", "off"];
export type VoiceEngineChoice = "auto" | "browser" | "server";
export const VOICE_ENGINES: readonly VoiceEngineChoice[] = ["auto", "browser", "server"];
/**
 * The languages dictation can be set to, as BCP 47 tags (SpeechRecognition.lang; the transcribe
 * route takes the first subtag).
 */
export const DICTATION_LANGUAGES = [
  "ar-SA", "cs-CZ", "da-DK", "de-DE", "el-GR", "en-GB", "en-US", "es-419", "es-ES", "fi-FI", "fr-FR", "he-IL", "hi-IN",
  "hu-HU", "id-ID", "it-IT", "ja-JP", "ko-KR", "nb-NO", "nl-NL", "pl-PL", "pt-BR", "pt-PT", "ro-RO", "ru-RU",
  "sk-SK", "sv-SE", "th-TH", "tr-TR", "uk-UA", "vi-VN", "zh-CN", "zh-TW",
] as const;
export type DictationLanguage = "auto" | (typeof DICTATION_LANGUAGES)[number];
function isDictationLanguage(value: unknown): value is DictationLanguage {
  return value === "auto" || DICTATION_LANGUAGES.some((tag) => tag === value);
}

// Older app bundles, PCs and the deployed telemetry collector do not accept es-419.
function legacyDictationLanguage(language: DictationLanguage): TelemetrySettings["voiceLanguage"] {
  return language === "es-419" ? "auto" : language;
}

export type DefaultView = "auto" | "chat" | "terminal";
export const WORKING_STYLES = ["wool", "spark", "minimal", "dot"] as const;
export type WorkingStyle = (typeof WORKING_STYLES)[number];
export interface FileFontBase { size: number; chat: number; ui: number }
import { sanitizeShortcutOverrides, type ShortcutOverrides } from "./shortcutBindings.ts";
import type { StatusIndicators } from "./status.ts";
import { sanitizeGroupNames, sanitizeGroupOf } from "./namedAgentGroups.ts";
import { WEB_LINK_TARGETS, type WebLinkTarget } from "./webPanel.ts";
import { FILE_OPEN_TARGETS, type FilePresentation } from "./filePresentation.ts";
import { browserToolChoices, type BrowserToolChoices } from "../../shared/browser-tools.ts";
import { agentBrowserChoice, OVIS_AGENT_BROWSER, type AgentBrowserChoice } from "../../shared/browser-own.ts";
import { CLAUDE_EFFORTS, CLAUDE_LAUNCH_MODES, CODEX_EFFORTS, CODEX_LAUNCH_MODES, launchChoiceFault, sanitizeAgentModels, sanitizeAgentPermissions, type AgentModels, type AgentPermissions, type ClaudeLaunchMode, type CodexLaunchMode } from "./agentLaunchMode.ts";

/** Settings → the switch atop the sidebar: the PCs and workspaces list and the Agents list, or one of them alone */
export type SidebarLists = "all" | "workspaces" | "agents";

/**
 * The switch's choice of lists while Settings → Appearance turns the switch on; null while it is off, with both lists and
 * no switch. Hide the Agents list wins: with it on the sidebar already has one list, so the switch is neither offered nor drawn.
 */
export function shownSidebarLists(settings: Pick<Settings, "sidebarListSwitch" | "sidebarLists" | "sidebarAgentTree" | "sidebarHideAgentsList">): SidebarLists | null {
  return settings.sidebarListSwitch && !(settings.sidebarAgentTree && settings.sidebarHideAgentsList) ? settings.sidebarLists : null;
}

/**
 * Whether the workspaces list shows child rows (agents and sibling shells) under each workspace
 * that has agents: Settings → Appearance → Agents under workspaces, or the sidebar switch's
 * Workspaces view, except while the switch hides the workspaces list under Agents.
 */
export function showsWorkspaceTree(settings: Pick<Settings, "sidebarListSwitch" | "sidebarLists" | "sidebarAgentTree" | "sidebarHideAgentsList">): boolean {
  const lists = shownSidebarLists(settings);
  return lists !== "agents" && (settings.sidebarAgentTree || lists === "workspaces");
}

export interface Settings {
  terminalInputMode: "auto" | "line" | "direct";
  keyBarExtras: KeyBarExtra[];
  keyBarItems: KeyBarItem[];
  /** the custom bar kept aside while a fixed layout (Lean, Basic) is chosen; Custom brings it back */
  keyBarCustomItems: KeyBarItem[] | null;
  /** the keys the person made in the key bar editor (text keys, sequences, combinations): kept when one leaves the bar */
  keyBarOwnKeys: KeyBarItem[];
  /** incremented on each save that changes the key bar or My keys, so cross-tab edits ending on identical values are told apart */
  keyBarRevision: number;
  /** how a Custom bar is drawn on this device: Basic's bar the screen's width, or Lean's rounded row floating over the keyboard */
  keyBarCustomStyle: KeyBarCustomStyle;
  shortcutOverrides: ShortcutOverrides;
  /** herdr's prefix, then a key its config.toml binds, runs the app's action for it (lib/herdrKeys.ts); off until chosen,
   *  since the prefix (Ctrl+B by default) then no longer reaches the pane */
  herdrPrefixKeys: boolean;
  theme: ThemeSetting;
  density: Density;
  phoneTabs: PhoneTabs;
  sidebarRows: SidebarRows;
  sidebarFilter: boolean;
  sidebarContext: boolean;
  foldHelpers: boolean;
  sidebarAgentTree: boolean;
  sidebarHideAgentsList: boolean;
  /** Settings → Appearance: the switch atop the sidebar, off by default */
  sidebarListSwitch: boolean;
  /** the lists this device's sidebar shows, from the switch at its top: both, or one of them at full height */
  sidebarLists: SidebarLists;
  pcLoad: boolean | null;
  agentOrder: AgentOrder;
  agentGroups: boolean;
  agentGroupSort: AgentGroupSort;
  agentSort: AgentSort;
  agentMarks: AgentMarks;
  agentLocks: boolean;
  /** Settings -> Experimental -> OpenCode: subagent ends from their session: the server ends an OpenCode subagent where its parent session's record does (server/opencode-subagents.ts); off, by its own rows */
  opencodeParentEnds: boolean;
  /** Settings -> Experimental -> OMP on macOS herdr-core: the server reads an omp pane's chat from the session its omp holds open, through lsof (server/omp.ts ompHeldOpen); off, the chat there falls back to the terminal */
  ompHeldFiles: boolean;
  restoreReplacedServer: boolean;
  /** hc 0.1.23's restore_screen: a terminal hc brings back after a loss shows the screen it lost (server/herdr-core/restore-screen.ts) */
  restoreLostScreen: boolean;
  lockedAgents: string[];
  agentNamedGroups: boolean;
  agentGroupNames: string[];
  agentGroupOf: Record<string, string>;
  statusIndicators: StatusIndicators;
  /** Settings -> Appearance -> More -> Chat -> Working indicator: how a running turn animates in Chat (data-working-style on <html>) */
  workingStyle: WorkingStyle;
  palette: Palette;
  paletteLight: Palette;
  paletteDark: Palette;
  darkTheme: ThemeId;
  lightTheme: ThemeId;
  customThemes: CustomThemes;
  markdownStyle: MarkdownStyle;
  terminalFontSize: number;
  /** mouse reports sent to herdr per wheel event in the terminal: 1 is what xterm sends by itself */
  terminalWheelSpeed: number;
  terminalFontFamily: string;
  /** let a pane's OSC 52 sequence write the clipboard (lib/osc52.ts), as vim, tmux and Claude Code copy;
   *  on unless chosen off, since any process in the pane can then plant text the user pastes elsewhere.
   *  Stored under this key, not 0.4.1's `terminalOsc52`: settings are saved whole, so a `false` there
   *  was written by any change at all, not chosen, and is ignored. */
  paneClipboard: boolean;
  /** draw the pictures a pane program prints as sixel or iTerm2 inline images (lib/terminalImages.ts). Only herdr-core
   *  passes them on: herdr redraws a pane from its own grid, which keeps no pictures. null, not chosen: on where the
   *  pane's server keeps the terminal's history (herdr-core), off on herdr; a choice made on this device stays. */
  terminalImages: boolean | null;
  terminalAttachButton: boolean;
  terminalKeyboardOnRequest: boolean;
  terminalFoldKeyBar: boolean;
  /** Esc, Tab, arrows and Enter over the keyboard in Chat, on this touch device (off by default) */
  chatKeyRow: boolean;
  /** a double tap on the terminal pastes, as the key bar's Paste key does (off by default: it is a word selection's gesture too) */
  terminalDoubleTapPaste: boolean;
  /** a short vibration on each key bar key, where the device has one (off by default) */
  keyBarHaptics: boolean;
  /** a terminal's password prompt is answered in a masked field of its own (SecretInput) instead of the grid; null, not
   *  chosen: on a touch screen, where the keyboard would learn and complete what is typed, and off with a mouse, where
   *  the grid takes it as any terminal does (secretFieldOn). The chat lens has no grid and always shows the field. */
  terminalSecretField: boolean | null;
  /** a pane whose grid this device does not size and is wider than this screen (a mirrored pane: a Windows
   *  PC, no terminal attach; an attached pane it only watches, or holds under the keyboard, at the grid
   *  another device gave the pty) is drawn folded to the screen's width (lib/terminalFold.ts); false draws
   *  the grid at its original width, panned sideways. The name and its `ovis:mirror-wrap` key are kept from
   *  when only mirrors folded, so a choice made then still holds. */
  terminalMirrorWrap: boolean | null;
  /** a desktop tab out of use for a moment detaches its pane (PaneTerminal's release) and only watches it, so herdr's own
   *  window keeps the pane at its size; paused where the server cannot watch. */
  releasePaneAway: boolean;
  /** a plain drag in a Codex pane is Codex's, which selects and scrolls its own history (lib/useTerminalMount.ts);
   *  off: Ovis's selection, which stops at the screen's edge but copies on every device */
  codexDrag: boolean;
  /** Settings lists the Memory page, whose notes agents do not get yet (an Experimental switch until they do) */
  memoryNotes: boolean;
  /** this device opens the pane herdr's own focus moves to (a `pane-focused` frame from the selected PC), as
   *  herdr's window does after `herdr tab focus` or a click there; off: only this device's own picks move it */
  followHerdrFocus: boolean;
  sidebarPeek: boolean;
  sidebarBackgroundWorkspaces: boolean;
  chatFontSize: number | null;
  chatFontFamily: string;
  fileFontSize: number | null;
  fileFontBase: FileFontBase | null;
  uiFontSize: number | null;
  uiFontFamily: string;
  chatWidth: ChatWidth;
  /** true: Enter sends in the composer, Shift+Enter breaks the line; false: Ctrl/Cmd+Enter sends. Chosen in
   *  Settings for this device; null until then: Return breaks the line on a touch screen, as in the ChatGPT and
   *  Claude apps, and Enter sends elsewhere (enterSendsOn). Kept in a key of its own (ENTER_SENDS_STORAGE_KEY) */
  enterSends: boolean | null;
  autoSendQueued: boolean;
  /** true: a tab herdr still names by its number shows a few words of its first message (lib/tabLabels.ts); false keeps tabs as they are */
  autoTabNames: boolean;
  composerArtifacts: boolean;
  composerPasteSend: boolean;
  composerAttachLongPaste: boolean;
  /** the Side conversations chip in an OMP pane's composer, listing what was asked and answered with `/btw`; off until
   *  chosen, so the composer's row stays minimal */
  composerBtw: boolean;
  /** the skill a Close tab button in the chat's composer asks the agent to run (`close-tab`, or `jokko:close-tab` where two
   *  plugins have one); empty: no button. Unlike the pane menu's Close tab, the agent checks for open work first */
  composerCloseSkill: string;
  /** on a touch screen, a chip above the message box offers the prompt the agent suggests next.
   * Not `showSuggestionChip`: that key was on by default until 0.4.9 and is still stored on phones */
  suggestionChip: boolean;
  showThinking: boolean;
  expandThinking: boolean;
  foldWork: boolean;
  keepScreenOn: boolean;
  language: LanguageSetting;
  alertsOn: boolean;
  alertInput: boolean;
  alertDone: DoneAlerts;
  /** an open tab chimes for the same alerts (lib/alertSound.ts), heard also when a Focus silences notifications; off until chosen */
  alertSound: boolean;
  quickReplies: string[];
  showQuickReplies: boolean;
  /** the plan meters beside Settings in the sidebar (GET /api/usage); off until chosen, as it sends this PC's sign-ins out */
  showUsage: boolean;
  usageCount: UsageCount;
  usageGlance: UsageGlance;
  defaultView: DefaultView;
  usageOrder: string[];
  usageHidden: string[];
  /** the microphone button in the composer and the terminal input line; nothing is recorded until it is pressed */
  voiceInput: VoiceButton;
  voiceLanguage: DictationLanguage;
  voiceEngine: VoiceEngineChoice;
  voicePolishChat: boolean;
  voicePolishTerminal: boolean;
  wrapCode: boolean;
  editTextFiles: boolean;
  reopenFileOnReturn: boolean;
  diffStyle: DiffStyle;
  fileOpen: FilePresentation;
  filesPanel: boolean;
  webLinks: WebLinkTarget;
  reuseExternalLinkTab: boolean;
  /** the desktop app's built-in browser (app/electron/src/browserTabs.ts), which its main process reads from the server's
   *  preferences: off until chosen, and then nothing of it (tabs, profiles, the agents' way in) exists */
  builtInBrowser: boolean;
  /** the sites the built-in browser never loads, with their subdomains, as shared/browser-policy.ts blockedSite keeps them */
  browserBlockedSites: string[];
  /** the mode a Claude Code started from the new workspace, tab and worktree dialogs runs in (lib/agentLaunchMode.ts); default adds no flag */
  claudeLaunchMode: ClaudeLaunchMode;
  /** the same for Codex: a sandbox and approval preset */
  codexLaunchMode: CodexLaunchMode;
  /** the model (`--model`) a Claude Code started from those dialogs is filled in with; "" is its own (lib/agentLaunchMode.ts launchDefaults) */
  claudeLaunchModel: string;
  /** the same for its effort level (`--effort`) */
  claudeLaunchEffort: (typeof CLAUDE_EFFORTS)[number] | "";
  /** the same for Codex's model (`--model`) */
  codexLaunchModel: string;
  /** and Codex's effort (`-c model_reasoning_effort=`) */
  codexLaunchEffort: (typeof CODEX_EFFORTS)[number] | "";
  /** the browser tool each agent this PC's server starts is given (shared/browser-tools.ts); an agent absent gets none */
  agentBrowserTools: BrowserToolChoices;
  /** the browser agents' browser calls drive on the PC: the Ovis one, or the person's own (shared/browser-own.ts) */
  agentBrowser: AgentBrowserChoice;
  agentHarnessTool: HarnessToolSetting;
  /** Settings -> Agents -> pi: a pi this PC's server starts asks before each shell command (server/approvals/pi.ts); off, it gets no approval extension */
  piApprovals: boolean;
  /** Settings -> Permissions: the permission flag each other agent starts with from Ovis (lib/agentLaunchMode.ts AGENT_PERMISSIONS); an agent absent adds none */
  agentPermissions: AgentPermissions;
  /** Settings -> Models: the model and effort each agent other than Claude Code and Codex starts with (lib/agentLaunchMode.ts) */
  agentModels: AgentModels;
}

export const DIFF_STYLES = ["unified", "split"] as const;
export type DiffStyle = (typeof DIFF_STYLES)[number];

/** Raw custom text, key combinations and account keys are never copied. Requiring every other
 * Settings field in the projection makes a new field require an explicit collection decision. */
type TelemetrySourceSettings = Omit<Settings,
  "keyBarExtras" | "keyBarItems" | "keyBarCustomItems" | "keyBarOwnKeys" | "keyBarRevision" | "keyBarCustomStyle" | "shortcutOverrides" | "herdrPrefixKeys" | "terminalFontFamily" | "chatFontFamily" | "uiFontFamily"
  | "quickReplies" | "agentLocks" | "lockedAgents" | "opencodeParentEnds" | "ompHeldFiles" | "restoreReplacedServer" | "restoreLostScreen" | "agentNamedGroups" | "agentGroupNames" | "agentGroupOf" | "usageOrder" | "usageHidden" | "fileOpen" | "filesPanel" | "webLinks" | "reuseExternalLinkTab" | "builtInBrowser" | "browserBlockedSites" | "claudeLaunchMode" | "codexLaunchMode"
  | "claudeLaunchModel" | "claudeLaunchEffort" | "codexLaunchModel" | "codexLaunchEffort" | "agentBrowserTools" | "agentBrowser"
  | "agentHarnessTool" | "piApprovals" | "agentPermissions" | "agentModels"
  | "followHerdrFocus" | "sidebarPeek" | "sidebarBackgroundWorkspaces" | "codexDrag" | "memoryNotes" | "composerArtifacts" | "composerPasteSend" | "composerAttachLongPaste" | "composerBtw" | "composerCloseSkill" | "terminalMirrorWrap" | "sidebarFilter" | "sidebarContext" | "sidebarAgentTree" | "sidebarHideAgentsList" | "sidebarListSwitch" | "sidebarLists" | "foldHelpers" | "pcLoad"
  | "expandThinking" | "foldWork" | "customThemes" | "markdownStyle" | "autoTabNames" | "voiceEngine" | "agentGroups" | "agentGroupSort" | "agentSort" | "terminalImages" | "terminalAttachButton"
  | "terminalKeyboardOnRequest" | "terminalFoldKeyBar" | "chatKeyRow" | "terminalDoubleTapPaste" | "keyBarHaptics" | "terminalSecretField" | "fileFontSize" | "fileFontBase" | "editTextFiles" | "reopenFileOnReturn" | "phoneTabs" | "workingStyle">;

function differsFromDefault(value: unknown, defaultValue: unknown): boolean {
  return JSON.stringify(value) !== JSON.stringify(defaultValue);
}

/** Full allowlisted snapshot. Text and account-key values are only used for safe summaries. */
export function telemetrySettingsSnapshot(settings: Settings): TelemetrySettings & TelemetrySourceSettings {
  return {
    terminalInputMode: settings.terminalInputMode,
    theme: settings.theme,
    density: settings.density,
    sidebarRows: settings.sidebarRows,
    // Waiting first is herdr's workspace order with the waiting agents lifted: reported as that order, so the
    // receiver's schema (shared/telemetry.ts, changed only with its deploy) keeps accepting the snapshot
    agentOrder: settings.agentOrder === "waiting" ? "workspace" : settings.agentOrder,
    agentMarks: settings.agentMarks,
    statusIndicators: settings.statusIndicators,
    palette: settings.palette,
    paletteLight: settings.paletteLight,
    paletteDark: settings.paletteDark,
    terminalFontSize: Math.max(10, settings.terminalFontSize),
    terminalWheelSpeed: settings.terminalWheelSpeed,
    paneClipboard: settings.paneClipboard,
    releasePaneAway: settings.releasePaneAway,
    // 9 and 10px are reported as 11, the receiver's floor, for the same reason
    chatFontSize: settings.chatFontSize === null ? null : Math.max(11, settings.chatFontSize),
    uiFontSize: settings.uiFontSize === null ? null : Math.max(11, settings.uiFontSize),
    chatWidth: settings.chatWidth,
    enterSends: enterSendsOn(settings, coarsePointer()),
    autoSendQueued: settings.autoSendQueued,
    suggestionChip: settings.suggestionChip,
    showThinking: settings.showThinking,
    keepScreenOn: settings.keepScreenOn,
    language: settings.language,
    alertsOn: settings.alertsOn,
    alertInput: settings.alertInput,
    alertDone: settings.alertDone,
    alertInApp: true,
    alertSound: settings.alertSound,
    showQuickReplies: settings.showQuickReplies,
    showUsage: settings.showUsage,
    usageCount: settings.usageCount,
    usageGlance: settings.usageGlance,
    defaultView: settings.defaultView,
    voiceInput: settings.voiceInput,
    voiceLanguage: legacyDictationLanguage(settings.voiceLanguage),
    voicePolishChat: settings.voicePolishChat,
    voicePolishTerminal: settings.voicePolishTerminal,
    wrapCode: settings.wrapCode,
    markdownWidth: "readable",
    diffStyle: settings.diffStyle,
    terminalFontCustom: settings.terminalFontFamily !== DEFAULT_SETTINGS.terminalFontFamily,
    chatFontCustom: settings.chatFontFamily !== DEFAULT_SETTINGS.chatFontFamily,
    shortcutsCustom: differsFromDefault(settings.shortcutOverrides, DEFAULT_SETTINGS.shortcutOverrides),
    keyBarCustom: differsFromDefault(settings.keyBarItems, DEFAULT_SETTINGS.keyBarItems)
      || differsFromDefault(settings.keyBarExtras, DEFAULT_SETTINGS.keyBarExtras),
    quickRepliesCustom: differsFromDefault(settings.quickReplies, DEFAULT_SETTINGS.quickReplies),
    quickReplyCount: settings.quickReplies.length,
    usageHiddenCount: settings.usageHidden.length,
    usageOrderCustom: settings.usageOrder.length > 0,
    darkTheme: settings.darkTheme,
    lightTheme: settings.lightTheme,
  };
}

export const SETTING_SCOPE = {
  theme: "shared", palette: "shared", darkTheme: "shared", lightTheme: "shared", markdownStyle: "shared", language: "shared", sidebarRows: "shared", agentOrder: "shared",
  agentMarks: "shared", agentLocks: "shared", lockedAgents: "shared", opencodeParentEnds: "shared", ompHeldFiles: "shared", restoreReplacedServer: "shared", restoreLostScreen: "shared", agentNamedGroups: "shared", agentGroupNames: "shared", agentGroupOf: "shared", autoSendQueued: "shared", autoTabNames: "shared", showThinking: "shared", quickReplies: "shared", builtInBrowser: "shared", browserBlockedSites: "shared",
  showQuickReplies: "shared", showUsage: "shared", usageCount: "shared",
  usageGlance: "shared", usageOrder: "shared", usageHidden: "shared", defaultView: "device", suggestionChip: "device",
  terminalInputMode: "device", keyBarExtras: "device", keyBarItems: "device", keyBarCustomItems: "device", keyBarOwnKeys: "device", keyBarRevision: "device", keyBarCustomStyle: "device", shortcutOverrides: "device", herdrPrefixKeys: "device", density: "device", phoneTabs: "device",
  terminalFontSize: "device",
  terminalWheelSpeed: "device", terminalFontFamily: "device", paneClipboard: "device", releasePaneAway: "device",
  terminalImages: "device",
  terminalAttachButton: "device",
  terminalKeyboardOnRequest: "device",
  terminalFoldKeyBar: "device",
  chatKeyRow: "device",
  terminalDoubleTapPaste: "device",
  keyBarHaptics: "device",
  terminalSecretField: "device",
  terminalMirrorWrap: "device",
  // a desk that follows herdr's focus must not move a phone open on another pane
  followHerdrFocus: "device",
  codexDrag: "device",
  memoryNotes: "device",
  sidebarPeek: "device",
  sidebarBackgroundWorkspaces: "device",
  chatFontSize: "device", chatFontFamily: "device", fileFontSize: "device", fileFontBase: "device", uiFontSize: "device", uiFontFamily: "device", chatWidth: "device", enterSends: "device",
  expandThinking: "device", foldWork: "device",
  composerArtifacts: "device",
  composerPasteSend: "device",
  composerAttachLongPaste: "device",
  composerBtw: "device",
  // a phone may want the one-tap close a desk does without
  composerCloseSkill: "device",
  sidebarFilter: "device",
  sidebarContext: "device",
  foldHelpers: "device",
  sidebarAgentTree: "device",
  sidebarHideAgentsList: "device",
  sidebarListSwitch: "device",
  sidebarLists: "device",
  pcLoad: "device",
  agentGroups: "device", agentGroupSort: "device", agentSort: "device",
  keepScreenOn: "device", alertsOn: "device", alertInput: "device", alertDone: "device", alertSound: "device",
  paletteLight: "device", paletteDark: "device", statusIndicators: "device", workingStyle: "device",
  voiceInput: "device", voiceLanguage: "device", voiceEngine: "device", voicePolishChat: "device", voicePolishTerminal: "device",
  wrapCode: "device", editTextFiles: "device", reopenFileOnReturn: "device", diffStyle: "device", fileOpen: "device", filesPanel: "device", webLinks: "device", reuseExternalLinkTab: "device",
  claudeLaunchMode: "shared", codexLaunchMode: "shared",
  claudeLaunchModel: "shared", claudeLaunchEffort: "shared", codexLaunchModel: "shared", codexLaunchEffort: "shared",
  agentBrowserTools: "shared",
  agentBrowser: "shared",
  agentHarnessTool: "shared",
  piApprovals: "shared",
  agentPermissions: "shared",
  agentModels: "shared",
  customThemes: "shared",
} as const satisfies Record<keyof Settings, "shared" | "device">;

export function sharedSettings(settings: Settings): Partial<Record<SharedSettingKey, unknown>> {
  return Object.fromEntries(SHARED_SETTING_KEYS.map((key) => [key, settings[key]]));
}

export const DEFAULT_SETTINGS: Settings = {
  terminalInputMode: "auto",
  keyBarExtras: ["alt"],
  keyBarItems: DEFAULT_KEY_BAR_ITEMS,
  keyBarCustomItems: null,
  keyBarOwnKeys: [],
  keyBarRevision: 0,
  keyBarCustomStyle: "full",
  shortcutOverrides: {},
  herdrPrefixKeys: false,
  theme: "system",
  density: "comfortable",
  phoneTabs: "row",
  sidebarRows: "one",
  sidebarFilter: false,
  sidebarContext: false,
  foldHelpers: false,
  sidebarAgentTree: false,
  sidebarHideAgentsList: false,
  sidebarListSwitch: false,
  sidebarLists: "all",
  pcLoad: null,
  agentOrder: "waiting",
  agentGroups: false,
  agentGroupSort: "wait",
  agentSort: { by: "order", reverse: false },
  agentMarks: "color",
  agentLocks: false,
  opencodeParentEnds: false,
  ompHeldFiles: false,
  restoreReplacedServer: false,
  restoreLostScreen: false,
  lockedAgents: [],
  agentNamedGroups: false,
  agentGroupNames: [],
  agentGroupOf: {},
  statusIndicators: "classic",
  workingStyle: "wool",
  palette: DEFAULT_THEME,
  paletteLight: DEFAULT_THEME,
  paletteDark: DEFAULT_THEME,
  darkTheme: DEFAULT_THEME,
  lightTheme: DEFAULT_THEME,
  customThemes: NO_CUSTOM_THEMES,
  markdownStyle: DEFAULT_MARKDOWN_STYLE,
  terminalFontSize: 13,
  terminalWheelSpeed: 1,
  terminalFontFamily: "",
  paneClipboard: true,
  terminalImages: null,
  terminalAttachButton: false,
  terminalKeyboardOnRequest: false,
  terminalFoldKeyBar: false,
  chatKeyRow: false,
  terminalDoubleTapPaste: false,
  keyBarHaptics: false,
  terminalSecretField: null,
  terminalMirrorWrap: null,
  releasePaneAway: false,
  followHerdrFocus: false,
  codexDrag: false,
  memoryNotes: false,
  sidebarPeek: false,
  sidebarBackgroundWorkspaces: false,
  chatFontSize: null,
  fileFontSize: null,
  fileFontBase: null,
  chatFontFamily: "",
  uiFontSize: null,
  uiFontFamily: "",
  chatWidth: "default",
  enterSends: null,
  autoSendQueued: true,
  autoTabNames: true,
  composerArtifacts: false,
  composerPasteSend: false,
  composerAttachLongPaste: true,
  composerBtw: false,
  composerCloseSkill: "",
  suggestionChip: false,
  showThinking: false,
  expandThinking: false,
  foldWork: true,
  keepScreenOn: false,
  language: "system",
  alertsOn: true,
  alertInput: true,
  alertDone: "long",
  alertSound: false,
  quickReplies: ["continue", "yes", "no", "commit and push", "retry"],
  showQuickReplies: false,
  showUsage: false,
  usageCount: "left",
  usageGlance: "session",
  defaultView: "auto",
  usageOrder: [],
  usageHidden: [],
  voiceInput: "off",
  voiceLanguage: "auto",
  voiceEngine: "auto",
  voicePolishChat: true,
  voicePolishTerminal: false,
  wrapCode: false,
  editTextFiles: false,
  reopenFileOnReturn: false,
  diffStyle: "unified",
  fileOpen: "popup",
  filesPanel: false,
  webLinks: "tab",
  reuseExternalLinkTab: false,
  builtInBrowser: false,
  browserBlockedSites: [],
  claudeLaunchMode: "default",
  codexLaunchMode: "default",
  claudeLaunchModel: "",
  claudeLaunchEffort: "",
  codexLaunchModel: "",
  codexLaunchEffort: "",
  agentBrowserTools: {},
  agentBrowser: OVIS_AGENT_BROWSER,
  agentHarnessTool: HARNESS_TOOL_DEFAULT,
  piApprovals: true,
  agentPermissions: {},
  agentModels: {},
};

export const QUICK_REPLIES_MAX = 12;
export const USAGE_KEYS_MAX = 64;

function launchModel(kind: "claude" | "codex", value: unknown): string {
  const model = typeof value === "string" ? value.trim() : "";
  return launchChoiceFault(kind, { model }) === null ? model : "";
}

function usageKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((key): key is string => typeof key === "string" && key.length > 0 && key.length <= 512))].slice(0, USAGE_KEYS_MAX);
}
export const QUICK_REPLY_MAX_CHARS = 200;

function voiceButton(value: unknown): VoiceButton {
  if (value === true) return "on";
  // a saved switch from before the three places: off was the switch's default, and Auto took its place (#559)
  if (value === false) return "auto";
  return VOICE_BUTTONS.includes(value as VoiceButton) ? value as VoiceButton : DEFAULT_SETTINGS.voiceInput;
}

export function wantsVoiceInput(setting: VoiceButton, mode: "chat" | "terminal", phone: boolean): boolean {
  return setting === "on" || (setting === "auto" && mode === "chat" && !phone);
}

export function quickReplyButtons(settings: Settings): string[] {
  return settings.quickReplies.filter((reply) => reply.trim() !== "");
}

export function alertPrefs(settings: Settings, language: Language = resolveLanguage(settings.language)): AlertPrefs {
  return { input: settings.alertInput, done: settings.alertDone, language };
}

export const TERMINAL_FONT_MIN = 9;
export const TERMINAL_FONT_MAX = 22;
export const TERMINAL_WHEEL_SPEED_MIN = 1;
export const TERMINAL_WHEEL_SPEED_MAX = 10;

export const CHAT_FONT_MIN = 9;
export const HISTORY_PROMPTS = 10;

export const CHAT_FONT_MAX = 24;
const BODY_FONT: Record<Density, number> = { comfortable: 14, compact: 13 };

function clampFont(size: number): number {
  return Math.min(TERMINAL_FONT_MAX, Math.max(TERMINAL_FONT_MIN, Math.round(size)));
}

export function uiFontSize(settings: Settings): number {
  return settings.uiFontSize ?? BODY_FONT[settings.density];
}

export function chatFontSize(settings: Settings): number {
  return settings.chatFontSize ?? uiFontSize(settings);
}

export function fileFontSize(settings: Settings): number {
  return settings.fileFontSize ?? chatFontSize(settings);
}

export const CHAT_LANE_MIN = 820;
/** ...or wider than this, in rem: 960px at a 16px root. In rem because Wide is (72rem, styles.css),
 *  so Default stays the narrower of the two at a root font of 11.39px and up; under that the
 *  820px floor wins and is itself wider than Wide (see chatLaneLength). */
export const CHAT_LANE_MAX_REM = 60;
export const CHAT_LANE_RATIO = 0.7143;
export const ROOT_FONT_PX = 16;

function chatLaneFollow(paneWidth: number): number {
  if (!Number.isFinite(paneWidth)) return CHAT_LANE_MIN;
  return Math.max(CHAT_LANE_MIN, Math.round(paneWidth * CHAT_LANE_RATIO));
}

/**
 * A length with no percentage in it: the lane's columns sit in boxes of different widths (the
 * transcript and the composer column inside a gutter, the held list and the menus outside it),
 * and one length is what keeps them equal.
 * The ceiling is left to the stylesheet engine as 60rem, not resolved here: Wide's 72rem follows
 * the root font size the moment it changes, and so must this, or Default would be the wider of
 * the two until the pane was next measured.
 * Where the two ends cross (60rem is under 820px below a 13.67px root) the floor wins: Default is
 * then the same lane as Narrow, never narrower than it, and still no wider than Wide down to an
 * 11.39px root, under which Narrow's own 820px is already wider than Wide's 72rem.
 */
export function chatLaneLength(paneWidth: number): string {
  return `min(max(${CHAT_LANE_MIN}px, ${CHAT_LANE_MAX_REM}rem), ${chatLaneFollow(paneWidth)}px)`;
}

export function chatLaneWidth(paneWidth: number, rootFontPx: number = ROOT_FONT_PX): number {
  const root = Number.isFinite(rootFontPx) && rootFontPx > 0 ? rootFontPx : ROOT_FONT_PX;
  return Math.min(Math.max(CHAT_LANE_MIN, CHAT_LANE_MAX_REM * root), chatLaneFollow(paneWidth));
}

function sanitizeAgentSort(raw: unknown): AgentSort {
  const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return { by: record["by"] === "name" ? "name" : "order", reverse: record["reverse"] === true };
}

/** The longest skill name the Close tab button setting keeps. */
const MAX_SKILL_NAME = 128;

/**
 * The skill name the Close tab button setting holds, also while it is typed: without a leading `/`
 * or `$` (the pane's agent decides its own trigger) and without the characters no skill name has.
 * It is only ever compared with the pane's listed skills, never sent as typed.
 */
export function sanitizeCloseTabSkill(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/^\s*[/$]/, "").replace(/[^\w.:-]/g, "").slice(0, MAX_SKILL_NAME);
}

export function sanitizeSettings(raw: unknown): Settings {
  const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const { theme, darkTheme, lightTheme } = sanitizeAppearance(record);
  const density = record["density"];
  const font = record["terminalFontSize"];
  const chatFont = record["chatFontSize"];
  const keyBarExtras = sanitizeKeyBarExtras(record["keyBarExtras"], DEFAULT_SETTINGS.keyBarExtras);
  const keyBarFallback = Array.isArray(record["keyBarExtras"])
    ? migrateKeyBarItems(keyBarExtras)
    : DEFAULT_KEY_BAR_ITEMS;
  return {
    terminalInputMode: record["terminalInputMode"] === "line" || record["terminalInputMode"] === "direct" ? record["terminalInputMode"] : "auto",
    keyBarExtras,
    keyBarItems: sanitizeKeyBarItems(record["keyBarItems"], keyBarFallback),
    keyBarCustomItems: Array.isArray(record["keyBarCustomItems"]) ? sanitizeKeyBarItems(record["keyBarCustomItems"], []) : null,
    keyBarOwnKeys: sanitizeKeyBarItems(record["keyBarOwnKeys"], []),
    keyBarRevision: sanitizeKeyBarRevision(record["keyBarRevision"]),
    keyBarCustomStyle: record["keyBarCustomStyle"] === "lean" ? "lean" : "full",
    shortcutOverrides: sanitizeShortcutOverrides(record["shortcutOverrides"]),
    herdrPrefixKeys: typeof record["herdrPrefixKeys"] === "boolean" ? record["herdrPrefixKeys"] : DEFAULT_SETTINGS.herdrPrefixKeys,
    theme,
    density: density === "compact" || density === "comfortable" ? density : DEFAULT_SETTINGS.density,
    sidebarRows: record["sidebarRows"] === "one" || record["sidebarRows"] === "two" ? record["sidebarRows"] : DEFAULT_SETTINGS.sidebarRows,
    sidebarFilter: typeof record["sidebarFilter"] === "boolean" ? record["sidebarFilter"] : DEFAULT_SETTINGS.sidebarFilter,
    sidebarContext: typeof record["sidebarContext"] === "boolean" ? record["sidebarContext"] : DEFAULT_SETTINGS.sidebarContext,
    foldHelpers: typeof record["foldHelpers"] === "boolean" ? record["foldHelpers"] : DEFAULT_SETTINGS.foldHelpers,
    sidebarAgentTree: typeof record["sidebarAgentTree"] === "boolean" ? record["sidebarAgentTree"] : DEFAULT_SETTINGS.sidebarAgentTree,
    sidebarHideAgentsList: typeof record["sidebarHideAgentsList"] === "boolean" ? record["sidebarHideAgentsList"] : DEFAULT_SETTINGS.sidebarHideAgentsList,
    sidebarListSwitch: typeof record["sidebarListSwitch"] === "boolean" ? record["sidebarListSwitch"] : DEFAULT_SETTINGS.sidebarListSwitch,
    sidebarLists: record["sidebarLists"] === "all" || record["sidebarLists"] === "workspaces" || record["sidebarLists"] === "agents" ? record["sidebarLists"] : DEFAULT_SETTINGS.sidebarLists,
    pcLoad: typeof record["pcLoad"] === "boolean" ? record["pcLoad"] : null,
    agentOrder: record["agentOrder"] === "waiting" || record["agentOrder"] === "workspace" || record["agentOrder"] === "activity" ? record["agentOrder"] : DEFAULT_SETTINGS.agentOrder,
    agentGroups: typeof record["agentGroups"] === "boolean" ? record["agentGroups"] : DEFAULT_SETTINGS.agentGroups,
    agentGroupSort: AGENT_GROUP_SORTS.includes(record["agentGroupSort"] as AgentGroupSort) ? record["agentGroupSort"] as AgentGroupSort : DEFAULT_SETTINGS.agentGroupSort,
    agentSort: sanitizeAgentSort(record["agentSort"]),
    agentMarks: record["agentMarks"] === "color" || record["agentMarks"] === "mono" ? record["agentMarks"] : DEFAULT_SETTINGS.agentMarks,
    agentLocks: typeof record["agentLocks"] === "boolean" ? record["agentLocks"] : DEFAULT_SETTINGS.agentLocks,
    opencodeParentEnds: typeof record["opencodeParentEnds"] === "boolean" ? record["opencodeParentEnds"] : DEFAULT_SETTINGS.opencodeParentEnds,
    ompHeldFiles: typeof record["ompHeldFiles"] === "boolean" ? record["ompHeldFiles"] : DEFAULT_SETTINGS.ompHeldFiles,
    restoreReplacedServer: typeof record["restoreReplacedServer"] === "boolean" ? record["restoreReplacedServer"] : DEFAULT_SETTINGS.restoreReplacedServer,
    restoreLostScreen: typeof record["restoreLostScreen"] === "boolean" ? record["restoreLostScreen"] : DEFAULT_SETTINGS.restoreLostScreen,
    lockedAgents: Array.isArray(record["lockedAgents"])
      ? [...new Set(record["lockedAgents"].filter((key): key is string => typeof key === "string" && key.length > 0))].slice(0, MAX_PINS)
      : [...DEFAULT_SETTINGS.lockedAgents],
    agentNamedGroups: typeof record["agentNamedGroups"] === "boolean" ? record["agentNamedGroups"] : DEFAULT_SETTINGS.agentNamedGroups,
    agentGroupNames: sanitizeGroupNames(record["agentGroupNames"]),
    agentGroupOf: sanitizeGroupOf(record["agentGroupOf"]),
    phoneTabs: record["phoneTabs"] === "row" || record["phoneTabs"] === "header" ? record["phoneTabs"] : DEFAULT_SETTINGS.phoneTabs,
    statusIndicators: record["statusIndicators"] === "classic" || record["statusIndicators"] === "dots" || record["statusIndicators"] === "symbols" ? record["statusIndicators"] : DEFAULT_SETTINGS.statusIndicators,
    workingStyle: WORKING_STYLES.includes(record["workingStyle"] as WorkingStyle) ? record["workingStyle"] as WorkingStyle : DEFAULT_SETTINGS.workingStyle,
    darkTheme,
    lightTheme,
    customThemes: sanitizeCustomThemes(record["customThemes"]),
    markdownStyle: sanitizeMarkdownStyle(record["markdownStyle"]),
    palette: mirrorPalette(theme, darkTheme, lightTheme),
    paletteLight: lightTheme,
    paletteDark: darkTheme,
    terminalFontSize: typeof font === "number" && Number.isFinite(font) ? clampFont(font) : DEFAULT_SETTINGS.terminalFontSize,
    terminalWheelSpeed: typeof record["terminalWheelSpeed"] === "number" && Number.isFinite(record["terminalWheelSpeed"])
      ? Math.min(TERMINAL_WHEEL_SPEED_MAX, Math.max(TERMINAL_WHEEL_SPEED_MIN, Math.round(record["terminalWheelSpeed"])))
      : DEFAULT_SETTINGS.terminalWheelSpeed,
    chatFontSize: typeof chatFont === "number" && Number.isFinite(chatFont)
      ? Math.min(CHAT_FONT_MAX, Math.max(CHAT_FONT_MIN, Math.round(chatFont)))
      : DEFAULT_SETTINGS.chatFontSize,
    fileFontSize: typeof record["fileFontSize"] === "number" && Number.isFinite(record["fileFontSize"])
      ? Math.min(CHAT_FONT_MAX, Math.max(CHAT_FONT_MIN, Math.round(record["fileFontSize"])))
      : DEFAULT_SETTINGS.fileFontSize,
    fileFontBase: sanitizeFileFontBase(record["fileFontBase"]),
    terminalFontFamily: sanitizeFontFamily(record["terminalFontFamily"]),
    uiFontSize: sanitizeUiFontSize(record["uiFontSize"]),
    uiFontFamily: sanitizeFontFamily(record["uiFontFamily"]),
    paneClipboard: typeof record["paneClipboard"] === "boolean" ? record["paneClipboard"] : DEFAULT_SETTINGS.paneClipboard,
    terminalImages: typeof record["terminalImages"] === "boolean" ? record["terminalImages"] : null,
    terminalAttachButton: record["terminalAttachButton"] === true,
    terminalKeyboardOnRequest: record["terminalKeyboardOnRequest"] === true,
    terminalFoldKeyBar: record["terminalFoldKeyBar"] === true,
    chatKeyRow: record["chatKeyRow"] === true,
    terminalDoubleTapPaste: record["terminalDoubleTapPaste"] === true,
    keyBarHaptics: record["keyBarHaptics"] === true,
    terminalSecretField: typeof record["terminalSecretField"] === "boolean" ? record["terminalSecretField"] : null,
    terminalMirrorWrap: typeof record["terminalMirrorWrap"] === "boolean" ? record["terminalMirrorWrap"] : null,
    releasePaneAway: typeof record["releasePaneAway"] === "boolean" ? record["releasePaneAway"] : DEFAULT_SETTINGS.releasePaneAway,
    followHerdrFocus: typeof record["followHerdrFocus"] === "boolean" ? record["followHerdrFocus"] : DEFAULT_SETTINGS.followHerdrFocus,
    codexDrag: record["codexDrag"] === true,
    memoryNotes: record["memoryNotes"] === true,
    sidebarPeek: record["sidebarPeek"] === true,
    sidebarBackgroundWorkspaces: record["sidebarBackgroundWorkspaces"] === true,
    chatFontFamily: sanitizeFontFamily(record["chatFontFamily"]),
    chatWidth: CHAT_WIDTHS.includes(record["chatWidth"] as ChatWidth) ? record["chatWidth"] as ChatWidth : DEFAULT_SETTINGS.chatWidth,
    enterSends: typeof record["enterSends"] === "boolean" ? record["enterSends"] : null,
    autoSendQueued: typeof record["autoSendQueued"] === "boolean" ? record["autoSendQueued"] : DEFAULT_SETTINGS.autoSendQueued,
    autoTabNames: typeof record["autoTabNames"] === "boolean" ? record["autoTabNames"] : DEFAULT_SETTINGS.autoTabNames,
    composerArtifacts: typeof record["composerArtifacts"] === "boolean" ? record["composerArtifacts"] : DEFAULT_SETTINGS.composerArtifacts,
    composerPasteSend: typeof record["composerPasteSend"] === "boolean" ? record["composerPasteSend"] : DEFAULT_SETTINGS.composerPasteSend,
    composerAttachLongPaste: typeof record["composerAttachLongPaste"] === "boolean" ? record["composerAttachLongPaste"] : DEFAULT_SETTINGS.composerAttachLongPaste,
    composerBtw: typeof record["composerBtw"] === "boolean" ? record["composerBtw"] : DEFAULT_SETTINGS.composerBtw,
    composerCloseSkill: sanitizeCloseTabSkill(record["composerCloseSkill"]),
    suggestionChip: typeof record["suggestionChip"] === "boolean" ? record["suggestionChip"] : DEFAULT_SETTINGS.suggestionChip,
    showThinking: typeof record["showThinking"] === "boolean" ? record["showThinking"] : DEFAULT_SETTINGS.showThinking,
    expandThinking: typeof record["expandThinking"] === "boolean" ? record["expandThinking"] : DEFAULT_SETTINGS.expandThinking,
    foldWork: typeof record["foldWork"] === "boolean" ? record["foldWork"] : DEFAULT_SETTINGS.foldWork,
    keepScreenOn: typeof record["keepScreenOn"] === "boolean" ? record["keepScreenOn"] : DEFAULT_SETTINGS.keepScreenOn,
    language: LANGUAGE_SETTINGS.includes(record["language"] as LanguageSetting) ? record["language"] as LanguageSetting : DEFAULT_SETTINGS.language,
    alertsOn: typeof record["alertsOn"] === "boolean" ? record["alertsOn"] : DEFAULT_SETTINGS.alertsOn,
    alertInput: typeof record["alertInput"] === "boolean" ? record["alertInput"] : DEFAULT_SETTINGS.alertInput,
    alertDone: record["alertDone"] === "off" || record["alertDone"] === "long" || record["alertDone"] === "always" ? record["alertDone"] : DEFAULT_SETTINGS.alertDone,
    alertSound: typeof record["alertSound"] === "boolean" ? record["alertSound"] : DEFAULT_SETTINGS.alertSound,
    quickReplies: Array.isArray(record["quickReplies"])
      ? record["quickReplies"].filter((reply): reply is string => typeof reply === "string").slice(0, QUICK_REPLIES_MAX).map((reply) => cutText(reply, QUICK_REPLY_MAX_CHARS))
      : [...DEFAULT_SETTINGS.quickReplies],
    showQuickReplies: typeof record["showQuickReplies"] === "boolean" ? record["showQuickReplies"] : DEFAULT_SETTINGS.showQuickReplies,
    showUsage: typeof record["showUsage"] === "boolean" ? record["showUsage"] : DEFAULT_SETTINGS.showUsage,
    usageCount: record["usageCount"] === "used" || record["usageCount"] === "left" ? record["usageCount"] : DEFAULT_SETTINGS.usageCount,
    usageGlance: record["usageGlance"] === "week" || record["usageGlance"] === "session" ? record["usageGlance"] : DEFAULT_SETTINGS.usageGlance,
    defaultView: record["defaultView"] === "chat" || record["defaultView"] === "terminal" || record["defaultView"] === "auto" ? record["defaultView"] : DEFAULT_SETTINGS.defaultView,
    usageOrder: usageKeys(record["usageOrder"]),
    usageHidden: usageKeys(record["usageHidden"]),
    voiceInput: voiceButton(record["voiceInput"]),
    voiceLanguage: isDictationLanguage(record["voiceLanguage"]) ? record["voiceLanguage"] : DEFAULT_SETTINGS.voiceLanguage,
    voiceEngine: VOICE_ENGINES.includes(record["voiceEngine"] as VoiceEngineChoice) ? record["voiceEngine"] as VoiceEngineChoice : DEFAULT_SETTINGS.voiceEngine,
    voicePolishChat: typeof record["voicePolishChat"] === "boolean" ? record["voicePolishChat"] : DEFAULT_SETTINGS.voicePolishChat,
    voicePolishTerminal: typeof record["voicePolishTerminal"] === "boolean" ? record["voicePolishTerminal"] : DEFAULT_SETTINGS.voicePolishTerminal,
    wrapCode: typeof record["wrapCode"] === "boolean" ? record["wrapCode"] : DEFAULT_SETTINGS.wrapCode,
    editTextFiles: typeof record["editTextFiles"] === "boolean" ? record["editTextFiles"] : DEFAULT_SETTINGS.editTextFiles,
    reopenFileOnReturn: record["reopenFileOnReturn"] === true,
    diffStyle: DIFF_STYLES.find((style) => style === record["diffStyle"]) ?? DEFAULT_SETTINGS.diffStyle,
    fileOpen: FILE_OPEN_TARGETS.find((target) => target === record["fileOpen"]) ?? DEFAULT_SETTINGS.fileOpen,
    filesPanel: typeof record["filesPanel"] === "boolean" ? record["filesPanel"] : DEFAULT_SETTINGS.filesPanel,
    webLinks: WEB_LINK_TARGETS.find((target) => target === record["webLinks"]) ?? DEFAULT_SETTINGS.webLinks,
    reuseExternalLinkTab: typeof record["reuseExternalLinkTab"] === "boolean" ? record["reuseExternalLinkTab"] : DEFAULT_SETTINGS.reuseExternalLinkTab,
    builtInBrowser: record["builtInBrowser"] === true,
    browserBlockedSites: browserBlockedSites(record["browserBlockedSites"]),
    claudeLaunchMode: CLAUDE_LAUNCH_MODES.find((mode) => mode === record["claudeLaunchMode"]) ?? DEFAULT_SETTINGS.claudeLaunchMode,
    codexLaunchMode: CODEX_LAUNCH_MODES.find((mode) => mode === record["codexLaunchMode"]) ?? DEFAULT_SETTINGS.codexLaunchMode,
    // only a name the agent's launch takes: anything else would start it on a flag nobody chose
    claudeLaunchModel: launchModel("claude", record["claudeLaunchModel"]),
    claudeLaunchEffort: CLAUDE_EFFORTS.find((level) => level === record["claudeLaunchEffort"]) ?? DEFAULT_SETTINGS.claudeLaunchEffort,
    codexLaunchModel: launchModel("codex", record["codexLaunchModel"]),
    codexLaunchEffort: CODEX_EFFORTS.find((level) => level === record["codexLaunchEffort"]) ?? DEFAULT_SETTINGS.codexLaunchEffort,
    agentBrowserTools: browserToolChoices(record["agentBrowserTools"]),
    agentBrowser: agentBrowserChoice(record["agentBrowser"]),
    agentHarnessTool: harnessToolSetting(record["agentHarnessTool"]),
    piApprovals: typeof record["piApprovals"] === "boolean" ? record["piApprovals"] : DEFAULT_SETTINGS.piApprovals,
    agentPermissions: sanitizeAgentPermissions(record["agentPermissions"]),
    agentModels: sanitizeAgentModels(record["agentModels"]),
  };
}

/**
 * Settings → Appearance → Interface font is kept in a key of its own, not in ovis:settings: a tab
 * still on an older version rewrites that record whole on its next save and would erase a field it
 * does not know (docs/development.md, Stored-format changes).
 */
export const UI_FONT_STORAGE_KEY = "ovis:ui-font";
export const MIRROR_WRAP_STORAGE_KEY = "ovis:mirror-wrap";
/** A new key:
 *  the earlier `ovis:sidebar-filter` held the old default (on) on every device that saved any setting, which no
 *  choice can be told from, so it is not read. */
export const SIDEBAR_FILTER_STORAGE_KEY = "ovis:sidebar-filter-shown";
export const PC_LOAD_STORAGE_KEY = "ovis:pc-load";
/** Settings → Appearance → Group agents by state and Within a state, kept in keys of their own for the same reason: an old tab's save drops a field it does not know. */
export const AGENT_GROUPS_STORAGE_KEY = "ovis:agent-groups";
export const AGENT_GROUP_SORT_STORAGE_KEY = "ovis:agent-group-sort";
/** the Agents list header's sort (AgentSort), in a key of its own for the same reason */
export const AGENT_SORT_STORAGE_KEY = "ovis:agent-sort";
export const PHONE_TABS_STORAGE_KEY = "ovis:phone-tabs";
export const WORKING_STYLE_STORAGE_KEY = "ovis:working-style";
/** Settings → Voice input → Speech recognition, in a key of its own: an older tab's whole-record save would put it back on Auto. */
export const VOICE_ENGINE_STORAGE_KEY = "ovis:voice-engine";
/** An old tab can mirror a supported choice, but cannot erase the locale this version picked. */
export const VOICE_LANGUAGE_STORAGE_KEY = "ovis:voice-language";
export const FILE_FONT_SIZE_STORAGE_KEY = "ovis:file-font-size";
export const FILE_FONT_BASE_STORAGE_KEY = "ovis:file-font-base";
export const COMPOSER_ARTIFACTS_STORAGE_KEY = "ovis:composer-artifacts";
export const EXPAND_THINKING_STORAGE_KEY = "ovis:expand-thinking";
export const FOLD_WORK_STORAGE_KEY = "ovis:fold-work";
/** Its own key: up to 0.5.0 every save wrote "ovis:terminal-images",
 *  false included, so a false there was not a choice; a true there was, and is still read. */
export const TERMINAL_IMAGES_STORAGE_KEY = "ovis:terminal-pictures";
const LEGACY_TERMINAL_IMAGES_STORAGE_KEY = "ovis:terminal-images";
export const TERMINAL_ATTACH_BUTTON_STORAGE_KEY = "ovis:terminal-attach-button";
export const TERMINAL_KEYBOARD_ON_REQUEST_STORAGE_KEY = "ovis:terminal-keyboard-on-request";
export const TERMINAL_FOLD_KEY_BAR_STORAGE_KEY = "ovis:terminal-fold-key-bar";
/**
 * The key bar with its panel keys and key sequences, and the custom bar kept aside, in a key of its
 * own: an older tab's sanitizer would drop those entries from the main record and save it back
 * without them. The main record keeps the plain keys and modifiers as that older code's mirror.
 */
export const KEY_BAR_STORAGE_KEY = "ovis:key-bar";
/** the person's own keys, under a key a build from before them never writes: its save of the key bar record cannot drop them */
export const KEY_BAR_OWN_STORAGE_KEY = "ovis:key-bar-own";
/** monotonic revision bumped on each save that changes the key bar or My keys, under its own key so an older tab cannot drop it */
export const KEY_BAR_REVISION_STORAGE_KEY = "ovis:key-bar-revision";
export const CHAT_KEY_ROW_STORAGE_KEY = "ovis:chat-key-row";
export const TERMINAL_DOUBLE_TAP_PASTE_STORAGE_KEY = "ovis:terminal-double-tap-paste";
export const KEY_BAR_HAPTICS_STORAGE_KEY = "ovis:key-bar-haptics";
export const KEY_BAR_CUSTOM_STYLE_STORAGE_KEY = "ovis:key-bar-custom-style";
export const TERMINAL_SECRET_FIELD_STORAGE_KEY = "ovis:terminal-password-field";
export const REUSE_EXTERNAL_LINK_TAB_STORAGE_KEY = "ovis:reuse-external-link-tab";
export const FILES_PANEL_STORAGE_KEY = "ovis:files-panel";
export const COMPOSER_PASTE_SEND_STORAGE_KEY = "ovis:composer-paste-send";
const COMPOSER_ATTACH_LONG_PASTE_STORAGE_KEY = "ovis:composer-attach-long-paste";
export const COMPOSER_BTW_STORAGE_KEY = "ovis:composer-btw";
export const SIDEBAR_CONTEXT_STORAGE_KEY = "ovis:sidebar-context";
export const FOLD_HELPERS_STORAGE_KEY = "ovis:fold-helpers";
export const SIDEBAR_AGENT_TREE_STORAGE_KEY = "ovis:sidebar-agent-tree";
export const SIDEBAR_HIDE_AGENTS_LIST_STORAGE_KEY = "ovis:sidebar-hide-agents-list";
export const SIDEBAR_LIST_SWITCH_STORAGE_KEY = "ovis:sidebar-list-switch";
export const SIDEBAR_LISTS_STORAGE_KEY = "ovis:sidebar-lists";
/**
 * Settings are saved whole, so `enterSends: true` in ovis:settings was written by any change at all,
 * not chosen; only its `false` was a choice (the old default was true), and it counts while this key holds none.
 * The record keeps the boolean an older tab reads and writes (true until chosen), but once this key holds a choice
 * the record never overrides it: a tab still on an older version rewrites the record whole with whatever it loaded,
 * so a value there may be stale, and a choice must not flip back after an unrelated save.
 */
export const ENTER_SENDS_STORAGE_KEY = "ovis:enter-sends";

/** what a tab older than the panel keys, sequences, text keys and key names reads back as it wrote it */
function plainKeyBarItems(items: readonly KeyBarItem[]): KeyBarItem[] {
  return items.filter((item) => (item.type === "key" && item.label === undefined) || item.type === "modifier");
}

function sanitizeKeyBarRevision(raw: unknown): number {
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0 ? raw : 0;
}

function sameKeyBarContent(
  a: Pick<Settings, "keyBarItems" | "keyBarCustomItems" | "keyBarOwnKeys">,
  b: Pick<Settings, "keyBarItems" | "keyBarCustomItems" | "keyBarOwnKeys">,
): boolean {
  return JSON.stringify([a.keyBarItems, a.keyBarCustomItems, a.keyBarOwnKeys])
    === JSON.stringify([b.keyBarItems, b.keyBarCustomItems, b.keyBarOwnKeys]);
}

/**
 * The main record holds a bar (`barInMain`) whose plain keys differ from the mirror this code wrote: an older tab edited
 * the bar, and its edit wins. A main record without one has nothing to say about the bar.
 * A bar not saved since the History key came (no `history` mark) that is one of the fixed layouts gets it (withHistoryKey).
 * A bar no tab of this build wrote (no `controls` mark: an older tab's save drops the mark with the Input line switch,
 * Paste and Attach files, which it draws itself) gets those three where that tab drew them (withControls).
 */
function readKeyBar(fallback: Pick<Settings, "keyBarItems" | "keyBarCustomItems">, barInMain: boolean): Pick<Settings, "keyBarItems" | "keyBarCustomItems" | "keyBarOwnKeys" | "keyBarRevision"> {
  const keyBarOwnKeys = sanitizeKeyBarItems(readStorageJson(KEY_BAR_OWN_STORAGE_KEY), []);
  const keyBarRevision = sanitizeKeyBarRevision(readStorageJson(KEY_BAR_REVISION_STORAGE_KEY));
  const stored = readStorageJson(KEY_BAR_STORAGE_KEY);
  const withAllControls = (items: KeyBarItem[] | null): KeyBarItem[] | null => items === null ? null : withControls(items);
  if (typeof stored !== "object" || stored === null || !Array.isArray((stored as { items?: unknown }).items)) {
    return { keyBarItems: withControls(withHistoryKey(fallback.keyBarItems)), keyBarCustomItems: withAllControls(fallback.keyBarCustomItems), keyBarOwnKeys, keyBarRevision };
  }
  const { keyBarItems, keyBarCustomItems } = sanitizeSettings({ keyBarItems: (stored as { items: unknown }).items, keyBarCustomItems: (stored as { custom?: unknown }).custom });
  const marked = (stored as { history?: unknown }).history === true;
  const controlled = (stored as { controls?: unknown }).controls === true;
  const mirror = plainKeyBarItems(keyBarItems);
  const olderEdit = barInMain && JSON.stringify(mirror) !== JSON.stringify(plainKeyBarItems(fallback.keyBarItems));
  const items = olderEdit ? fallback.keyBarItems : keyBarItems;
  const withHistory = marked ? items : withHistoryKey(items);
  return {
    keyBarItems: controlled && !olderEdit ? withHistory : withControls(withHistory),
    keyBarCustomItems: controlled ? keyBarCustomItems : withAllControls(keyBarCustomItems),
    keyBarOwnKeys,
    keyBarRevision,
  };
}

function readStorageJson(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function readChosen(key: string): boolean | null {
  const value = readStorageJson(key);
  return typeof value === "boolean" ? value : null;
}

function readBool(key: string, fallback: boolean): boolean {
  return readChosen(key) ?? fallback;
}

function sanitizeFileFontBase(value: unknown): FileFontBase | null {
  if (typeof value !== "object" || value === null) return null;
  const { size, chat, ui } = value as Record<string, unknown>;
  const chatSize = (px: unknown): number | null => typeof px === "number" && Number.isFinite(px) ? Math.min(CHAT_FONT_MAX, Math.max(CHAT_FONT_MIN, Math.round(px))) : null;
  const base = { size: chatSize(size), chat: chatSize(chat), ui: sanitizeUiFontSize(ui) };
  return base.size === null || base.chat === null || base.ui === null ? null : { size: base.size, chat: base.chat, ui: base.ui };
}

function readFileFont(): Pick<Settings, "fileFontSize" | "fileFontBase"> {
  const fileFontSize = sanitizeSettings({ fileFontSize: readStorageJson(FILE_FONT_SIZE_STORAGE_KEY) }).fileFontSize;
  const base = sanitizeFileFontBase(readStorageJson(FILE_FONT_BASE_STORAGE_KEY));
  return { fileFontSize, fileFontBase: base !== null && base.size === fileFontSize ? base : null };
}

function readEnterSends(record: boolean | null): boolean | null {
  return readChosen(ENTER_SENDS_STORAGE_KEY) ?? (record === false ? false : null);
}

const SEPARATE_STORAGE_KEYS: readonly (readonly [keyof Settings, string])[] = [
  ["customThemes", CUSTOM_THEMES_STORAGE_KEY],
  ["markdownStyle", MARKDOWN_STYLE_STORAGE_KEY],
  ["voiceEngine", VOICE_ENGINE_STORAGE_KEY],
  ["phoneTabs", PHONE_TABS_STORAGE_KEY],
  ["workingStyle", WORKING_STYLE_STORAGE_KEY],
  ["uiFontFamily", UI_FONT_STORAGE_KEY],
  ["terminalMirrorWrap", MIRROR_WRAP_STORAGE_KEY],
  ["sidebarFilter", SIDEBAR_FILTER_STORAGE_KEY],
  ["pcLoad", PC_LOAD_STORAGE_KEY],
  ["agentGroups", AGENT_GROUPS_STORAGE_KEY],
  ["agentGroupSort", AGENT_GROUP_SORT_STORAGE_KEY],
  ["agentSort", AGENT_SORT_STORAGE_KEY],
  ["fileFontSize", FILE_FONT_SIZE_STORAGE_KEY],
  ["composerArtifacts", COMPOSER_ARTIFACTS_STORAGE_KEY],
  ["expandThinking", EXPAND_THINKING_STORAGE_KEY],
  ["foldWork", FOLD_WORK_STORAGE_KEY],
  ["reuseExternalLinkTab", REUSE_EXTERNAL_LINK_TAB_STORAGE_KEY],
  ["filesPanel", FILES_PANEL_STORAGE_KEY],
  ["composerPasteSend", COMPOSER_PASTE_SEND_STORAGE_KEY],
  ["composerAttachLongPaste", COMPOSER_ATTACH_LONG_PASTE_STORAGE_KEY],
  ["composerBtw", COMPOSER_BTW_STORAGE_KEY],
  ["sidebarContext", SIDEBAR_CONTEXT_STORAGE_KEY],
  ["foldHelpers", FOLD_HELPERS_STORAGE_KEY],
  ["sidebarAgentTree", SIDEBAR_AGENT_TREE_STORAGE_KEY],
  ["sidebarHideAgentsList", SIDEBAR_HIDE_AGENTS_LIST_STORAGE_KEY],
  ["sidebarListSwitch", SIDEBAR_LIST_SWITCH_STORAGE_KEY],
  ["sidebarLists", SIDEBAR_LISTS_STORAGE_KEY],
  ["terminalImages", TERMINAL_IMAGES_STORAGE_KEY],
  ["terminalAttachButton", TERMINAL_ATTACH_BUTTON_STORAGE_KEY],
  ["terminalKeyboardOnRequest", TERMINAL_KEYBOARD_ON_REQUEST_STORAGE_KEY],
  ["terminalFoldKeyBar", TERMINAL_FOLD_KEY_BAR_STORAGE_KEY],
  ["keyBarOwnKeys", KEY_BAR_OWN_STORAGE_KEY],
  ["chatKeyRow", CHAT_KEY_ROW_STORAGE_KEY],
  ["terminalDoubleTapPaste", TERMINAL_DOUBLE_TAP_PASTE_STORAGE_KEY],
  ["keyBarHaptics", KEY_BAR_HAPTICS_STORAGE_KEY],
  ["keyBarCustomStyle", KEY_BAR_CUSTOM_STYLE_STORAGE_KEY],
  ["terminalSecretField", TERMINAL_SECRET_FIELD_STORAGE_KEY],
];

function coarsePointer(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;
}

export function pcLoadOn(settings: Pick<Settings, "pcLoad">, _machines: readonly { state: string }[]): boolean {
  return settings.pcLoad ?? true;
}

export function enterSendsOn(settings: Pick<Settings, "enterSends">, touch: boolean): boolean {
  return settings.enterSends ?? !touch;
}

export function secretFieldOn(settings: Pick<Settings, "terminalSecretField">, touch: boolean): boolean {
  return settings.terminalSecretField ?? touch;
}

export function loadSettings(): Settings {
  const stored = readStoredAppearance(() => window.localStorage);
  const settings = stored.main === null ? { ...DEFAULT_SETTINGS, theme: defaultThemeSetting() } : sanitizeSettings(stored.main.value);
  const main = stored.main?.value;
  const barInMain = typeof main === "object" && main !== null && (Array.isArray((main as Record<string, unknown>)["keyBarItems"]) || Array.isArray((main as Record<string, unknown>)["keyBarExtras"]));
  const merged = stored.themes === null ? settings : sanitizeSettings({ ...settings, ...stored.themes });
  const voiceLanguage = readStorageJson(VOICE_LANGUAGE_STORAGE_KEY);
  const { agentGroups, agentGroupSort, agentSort, phoneTabs, workingStyle, keyBarCustomStyle, voiceEngine, sidebarLists } = sanitizeSettings({
    agentGroups: readStorageJson(AGENT_GROUPS_STORAGE_KEY),
    agentSort: readStorageJson(AGENT_SORT_STORAGE_KEY),
    sidebarLists: readStorageJson(SIDEBAR_LISTS_STORAGE_KEY),
    agentGroupSort: readStorageJson(AGENT_GROUP_SORT_STORAGE_KEY),
    phoneTabs: readStorageJson(PHONE_TABS_STORAGE_KEY),
    workingStyle: readStorageJson(WORKING_STYLE_STORAGE_KEY),
    keyBarCustomStyle: readStorageJson(KEY_BAR_CUSTOM_STYLE_STORAGE_KEY),
    voiceEngine: readStorageJson(VOICE_ENGINE_STORAGE_KEY),
  });
  return {
    ...merged,
    ...readKeyBar(merged, barInMain),
    enterSends: readEnterSends(merged.enterSends),
    uiFontFamily: sanitizeFontFamily(readStorageJson(UI_FONT_STORAGE_KEY)),
    terminalMirrorWrap: readChosen(MIRROR_WRAP_STORAGE_KEY),
    sidebarFilter: readBool(SIDEBAR_FILTER_STORAGE_KEY, DEFAULT_SETTINGS.sidebarFilter),
    pcLoad: readChosen(PC_LOAD_STORAGE_KEY),
    phoneTabs,
    workingStyle,
    voiceEngine,
    voiceLanguage: isDictationLanguage(voiceLanguage) ? voiceLanguage : merged.voiceLanguage,
    agentGroups,
    agentGroupSort,
    agentSort,
    sidebarLists,
    ...readFileFont(),
    composerArtifacts: readBool(COMPOSER_ARTIFACTS_STORAGE_KEY, DEFAULT_SETTINGS.composerArtifacts),
    expandThinking: readBool(EXPAND_THINKING_STORAGE_KEY, DEFAULT_SETTINGS.expandThinking),
    foldWork: readBool(FOLD_WORK_STORAGE_KEY, DEFAULT_SETTINGS.foldWork),
    reuseExternalLinkTab: readBool(REUSE_EXTERNAL_LINK_TAB_STORAGE_KEY, DEFAULT_SETTINGS.reuseExternalLinkTab),
    filesPanel: readBool(FILES_PANEL_STORAGE_KEY, DEFAULT_SETTINGS.filesPanel),
    composerPasteSend: readBool(COMPOSER_PASTE_SEND_STORAGE_KEY, DEFAULT_SETTINGS.composerPasteSend),
    composerAttachLongPaste: readBool(COMPOSER_ATTACH_LONG_PASTE_STORAGE_KEY, DEFAULT_SETTINGS.composerAttachLongPaste),
    composerBtw: readBool(COMPOSER_BTW_STORAGE_KEY, DEFAULT_SETTINGS.composerBtw),
    sidebarContext: readBool(SIDEBAR_CONTEXT_STORAGE_KEY, DEFAULT_SETTINGS.sidebarContext),
    foldHelpers: readBool(FOLD_HELPERS_STORAGE_KEY, DEFAULT_SETTINGS.foldHelpers),
    sidebarAgentTree: readBool(SIDEBAR_AGENT_TREE_STORAGE_KEY, DEFAULT_SETTINGS.sidebarAgentTree),
    sidebarHideAgentsList: readBool(SIDEBAR_HIDE_AGENTS_LIST_STORAGE_KEY, DEFAULT_SETTINGS.sidebarHideAgentsList),
    sidebarListSwitch: readBool(SIDEBAR_LIST_SWITCH_STORAGE_KEY, DEFAULT_SETTINGS.sidebarListSwitch),
    terminalImages: readChosen(TERMINAL_IMAGES_STORAGE_KEY) ?? (readChosen(LEGACY_TERMINAL_IMAGES_STORAGE_KEY) === true ? true : null),
    terminalAttachButton: readBool(TERMINAL_ATTACH_BUTTON_STORAGE_KEY, DEFAULT_SETTINGS.terminalAttachButton),
    terminalKeyboardOnRequest: readBool(TERMINAL_KEYBOARD_ON_REQUEST_STORAGE_KEY, DEFAULT_SETTINGS.terminalKeyboardOnRequest),
    terminalFoldKeyBar: readBool(TERMINAL_FOLD_KEY_BAR_STORAGE_KEY, DEFAULT_SETTINGS.terminalFoldKeyBar),
    chatKeyRow: readBool(CHAT_KEY_ROW_STORAGE_KEY, DEFAULT_SETTINGS.chatKeyRow),
    terminalDoubleTapPaste: readBool(TERMINAL_DOUBLE_TAP_PASTE_STORAGE_KEY, DEFAULT_SETTINGS.terminalDoubleTapPaste),
    keyBarHaptics: readBool(KEY_BAR_HAPTICS_STORAGE_KEY, DEFAULT_SETTINGS.keyBarHaptics),
    keyBarCustomStyle,
    terminalSecretField: readChosen(TERMINAL_SECRET_FIELD_STORAGE_KEY),
    customThemes: sanitizeCustomThemes(readStorageJson(CUSTOM_THEMES_STORAGE_KEY)),
    markdownStyle: savedMarkdownStyle(() => window.localStorage),
  };
}

/**
 * Settings as storage holds them now: another tab's save is in them even before this tab has heard of it.
 * Where storage keeps nothing or throws (private mode), the settings this tab holds.
 */
export function storedSettings(held: Settings): Settings {
  try {
    const hasAny = window.localStorage.getItem(SETTINGS_STORAGE_KEY) !== null
      || window.localStorage.getItem(KEY_BAR_STORAGE_KEY) !== null
      || window.localStorage.getItem(KEY_BAR_OWN_STORAGE_KEY) !== null
      || window.localStorage.getItem(KEY_BAR_REVISION_STORAGE_KEY) !== null
      || window.localStorage.getItem(KEY_BAR_CUSTOM_STYLE_STORAGE_KEY) !== null;
    return hasAny ? loadSettings() : held;
  } catch {
    return held;
  }
}

function writeSettings(settings: Settings): { saved: boolean; keyBarRevision: number } {
  const mirrored = sanitizeSettings(settings);
  try {
    const before = loadSettings();
    const keyBarRevision = sameKeyBarContent(before, mirrored)
      ? Math.max(before.keyBarRevision, mirrored.keyBarRevision)
      : Math.max(before.keyBarRevision, mirrored.keyBarRevision) + 1;
    window.localStorage.setItem(THEMES_STORAGE_KEY, JSON.stringify({
      darkTheme: mirrored.darkTheme, lightTheme: mirrored.lightTheme,
      mirror: { palette: mirrored.palette, paletteDark: mirrored.paletteDark, paletteLight: mirrored.paletteLight },
    }));
    const main: Record<string, unknown> = { ...mirrored, enterSends: mirrored.enterSends ?? true, voiceLanguage: legacyDictationLanguage(mirrored.voiceLanguage) };
    window.localStorage.setItem(VOICE_LANGUAGE_STORAGE_KEY, JSON.stringify(mirrored.voiceLanguage));
    for (const [field, key] of SEPARATE_STORAGE_KEYS) {
      window.localStorage.setItem(key, JSON.stringify(mirrored[field]));
      delete main[field];
    }
    delete main["fileFontBase"];
    // only beside the size it was recorded for: a Reset over another tab's base must not leave that base behind
    window.localStorage.setItem(FILE_FONT_BASE_STORAGE_KEY, JSON.stringify(mirrored.fileFontBase?.size === mirrored.fileFontSize ? mirrored.fileFontBase : null));
    // the earlier key's true would come back under a reset to null
    if (window.localStorage.getItem(LEGACY_TERMINAL_IMAGES_STORAGE_KEY) !== null) window.localStorage.removeItem(LEGACY_TERMINAL_IMAGES_STORAGE_KEY);
    window.localStorage.setItem(ENTER_SENDS_STORAGE_KEY, JSON.stringify(mirrored.enterSends));
    window.localStorage.setItem(KEY_BAR_STORAGE_KEY, JSON.stringify({ items: mirrored.keyBarItems, custom: mirrored.keyBarCustomItems, history: true, controls: true }));
    window.localStorage.setItem(KEY_BAR_REVISION_STORAGE_KEY, JSON.stringify(keyBarRevision));
    main["keyBarItems"] = plainKeyBarItems(mirrored.keyBarItems);
    delete main["keyBarCustomItems"];
    delete main["keyBarRevision"];
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(main));
    return { saved: true, keyBarRevision };
  } catch {
    /* private mode: preferences last for the session */
    return { saved: false, keyBarRevision: mirrored.keyBarRevision };
  }
}

/** false where storage refused the write (private mode, a full quota) */
export function saveSettings(settings: Settings): boolean {
  return writeSettings(settings).saved;
}

type TerminalColors = { background: string; foreground: string; cursor: string; selectionBackground: string };

export function saveBootRows(custom: CustomThemes): void {
  try {
    const rows = bootRows(custom);
    if (Object.keys(rows).length > 0) window.localStorage.setItem(CUSTOM_ROWS_STORAGE_KEY, JSON.stringify(rows));
    else if (window.localStorage.getItem(CUSTOM_ROWS_STORAGE_KEY) !== null) window.localStorage.removeItem(CUSTOM_ROWS_STORAGE_KEY);
  } catch { /* private mode or a full quota */ }
}

export function terminalTheme(theme: ResolvedTheme, palette: Palette = "amber"): TerminalColors {
  return { ...terminalColors(palette, theme) };
}

/** `<meta name="theme-color">` follows the panel surface so the PWA title bar matches. */
export function themeColor(theme: ResolvedTheme, palette: Palette = "amber"): string {
  return themeTableColor(palette, theme);
}

export function applyToDocument(settings: Settings, entry: DrawnTheme, language: Language): void {
  const root = document.documentElement;
  root.lang = LOCALE_TAGS[language];
  applyThemeEntry(root, entry);
  // the boot script's background (src/theme-bootstrap.ts) holds the row's surface until the stylesheet's theme
  // blocks own it; a stylesheet that never loaded leaves the page to it, kept on the row drawn now
  // (an imported row sets --bg itself, so there the stylesheet is told by a token only it sets)
  if (getComputedStyle(root).getPropertyValue(entry.vars === undefined ? "--bg" : "--pdf-page").trim() !== "") root.style.removeProperty("background-color");
  else root.style.backgroundColor = entry.bg;
  root.dataset["density"] = settings.density;
  root.dataset["chatWidth"] = settings.chatWidth;
  root.dataset["marks"] = settings.agentMarks;
  root.dataset["markdownStyle"] = settings.markdownStyle;
  root.dataset["workingStyle"] = settings.workingStyle;
  const uiPx = uiFontSize(settings);
  root.style.setProperty("--ui-scale", String(fontScale(uiPx, BODY_FONT[settings.density])));
  root.style.setProperty("--chat-scale", String(fontScale(chatFontSize(settings), uiPx)));
  root.style.setProperty("--file-scale", String(fontScale(fileFontSize(settings), uiPx)));
  if (settings.fileFontSize === null) root.style.removeProperty("--file-source-scale");
  else {
    const base = settings.fileFontBase?.size === settings.fileFontSize ? settings.fileFontBase : null;
    const scale = base === null ? fontScale(settings.fileFontSize, chatFontSize(settings)) : fontScale(settings.fileFontSize, base.chat) * fontScale(base.ui, uiPx);
    root.style.setProperty("--file-source-scale", String(scale));
  }
  const uiFont = uiFontStack(settings.uiFontFamily, language);
  if (uiFont === null) root.style.removeProperty("--font-ui");
  else root.style.setProperty("--font-ui", uiFont);
  const chatFont = chatFontStack(settings.chatFontFamily);
  if (chatFont === null) root.style.removeProperty("--font-chat");
  else root.style.setProperty("--font-chat", chatFont);
}

interface SettingsContextValue {
  settings: Settings;
  resolvedTheme: ResolvedTheme;
  resolvedEntry: DrawnTheme;
  resolvedLanguage: Language;
  /** this tab's settings as of now, a change React has not drawn yet included: what runs outside a render (a document from the server, a save's answer) judges against this, never against the last render */
  own: () => Settings;
  /** `changed` is called at once after each change to this tab's settings, before React draws it; the result stops it */
  watch: (changed: () => void) => () => void;
  /** a function is handed what is stored now (another tab's saved change included) */
  update: (patch: Partial<Settings> | ((current: Settings) => Partial<Settings>)) => void;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);
const SettingsRefContext = createContext<Readonly<{ current: Settings }> | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  // This tab's settings as of now. `update` and the storage handler advance it at once and then hand it to React to
  // draw: a change is never worked out in an updater, which React runs later, and twice under StrictMode.
  const held = useRef<Settings>(settings);
  const watchers = useRef(new Set<() => void>());
  const advance = useCallback((next: Settings): void => {
    held.current = next;
    setSettings(next);
    for (const changed of [...watchers.current]) changed();
  }, []);
  const stored = useRef<Settings>(settings);
  const [systemDark, setSystemDark] = useState(() => resolveTheme("system") === "dark");

  useEffect(() => {
    const onStorage = (event: StorageEvent): void => {
      if (event.storageArea !== window.localStorage || (event.key !== SETTINGS_STORAGE_KEY && event.key !== ENTER_SENDS_STORAGE_KEY && event.key !== VOICE_ENGINE_STORAGE_KEY && event.key !== VOICE_LANGUAGE_STORAGE_KEY && event.key !== PHONE_TABS_STORAGE_KEY && event.key !== WORKING_STYLE_STORAGE_KEY && event.key !== TERMINAL_SECRET_FIELD_STORAGE_KEY && event.key !== KEY_BAR_STORAGE_KEY && event.key !== KEY_BAR_OWN_STORAGE_KEY && event.key !== KEY_BAR_REVISION_STORAGE_KEY && event.key !== KEY_BAR_CUSTOM_STYLE_STORAGE_KEY && event.key !== SIDEBAR_LISTS_STORAGE_KEY && event.key !== SIDEBAR_LIST_SWITCH_STORAGE_KEY && event.key !== COMPOSER_ATTACH_LONG_PASTE_STORAGE_KEY && event.key !== null)) return;
      // the recognition another tab chose: audio must not keep going where this tab last sent it; the phone's tab
      // placement is the device's, so a tab still open moves its row with the one that changed it; so does where a
      // password is typed. The key bar is the device's as well: a tab still open draws the bar another tab
      // arranged, in the style it chose, and an edit made here is never made on a bar that tab has since changed; the
      // sidebar switch and its lists too, so a tab still open never keeps a choice it would not open with
      const loaded = loadSettings();
      const { shortcutOverrides, enterSends, voiceEngine, voiceLanguage, phoneTabs, workingStyle, terminalSecretField, keyBarCustomStyle, keyBarRevision, sidebarLists, sidebarListSwitch, composerAttachLongPaste } = loaded;
      // the arrays this tab holds stay the same ones while their keys are the same: an unrelated save redraws no bar
      const bar = <K extends "keyBarItems" | "keyBarCustomItems" | "keyBarOwnKeys">(key: K): Settings[K] =>
        JSON.stringify(loaded[key]) === JSON.stringify(held.current[key]) ? held.current[key] : loaded[key];
      const taken = { shortcutOverrides, enterSends, voiceEngine, voiceLanguage, phoneTabs, workingStyle, terminalSecretField, keyBarCustomStyle, keyBarRevision, sidebarLists, sidebarListSwitch, composerAttachLongPaste, keyBarItems: bar("keyBarItems"), keyBarCustomItems: bar("keyBarCustomItems"), keyBarOwnKeys: bar("keyBarOwnKeys") };
      stored.current = { ...stored.current, ...taken };
      advance({ ...held.current, ...taken });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [advance]);

  useEffect(() => {
    const query = window.matchMedia?.(DARK_QUERY);
    if (!query) return;
    const onChange = (event: MediaQueryListEvent): void => setSystemDark(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  const resolvedTheme: ResolvedTheme = settings.theme === "system" ? (systemDark ? "dark" : "light") : settings.theme;

  const resolvedEntry = drawnTheme(settings, resolvedTheme);
  const customKey = useMemo(() => JSON.stringify(settings.customThemes), [settings.customThemes]);
  useEffect(() => saveBootRows(sanitizeCustomThemes(settings.customThemes)), [customKey]);

  const [browserLanguages, setBrowserLanguages] = useState<readonly string[]>(() => (typeof navigator !== "undefined" ? navigator.languages : []));
  useEffect(() => {
    const onChange = (): void => setBrowserLanguages([...navigator.languages]);
    window.addEventListener("languagechange", onChange);
    return () => window.removeEventListener("languagechange", onChange);
  }, []);
  const wantedLanguage = resolveLanguage(settings.language, browserLanguages);
  // another language shows once its dictionary is in, never as a frame of English first; one that cannot be fetched
  // leaves the page in the language it shows (choosing it again tries again)
  const [resolvedLanguage, setResolvedLanguage] = useState<Language>(() => languageLoaded(wantedLanguage) ? wantedLanguage : "en");
  useEffect(() => {
    if (wantedLanguage === resolvedLanguage) return;
    let current = true;
    loadLanguage(wantedLanguage).then(() => { if (current) setResolvedLanguage(wantedLanguage); }, () => undefined);
    return () => { current = false; };
  }, [wantedLanguage, resolvedLanguage]);
  // helpers outside React read this during the same render, so it is set before the children render
  setCurrentLanguage(resolvedLanguage);

  useEffect(() => {
    applyToDocument(settings, resolvedEntry, resolvedLanguage);
  }, [settings, resolvedEntry, resolvedLanguage]);

  const update = useCallback((patch: Partial<Settings> | ((current: Settings) => Partial<Settings>)) => {
    const current = held.current;
    const differs = (key: string, value: unknown, from: Settings): boolean => JSON.stringify(value) !== JSON.stringify(from[key as keyof Settings]);
    const readable = (): boolean => {
      try {
        const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
        if (raw === null) return false;
        JSON.parse(raw);
        return true;
      } catch { return false; }
    };
    const latest = (): Settings => !readable() ? current
      : sanitizeSettings({ ...loadSettings(), ...Object.fromEntries(Object.entries(current).filter(([key, value]) => differs(key, value, stored.current))) });
    const fresh = typeof patch === "function" ? latest() : null;
    const asked = typeof patch === "function" ? patch(fresh ?? current) : patch;
    const next = sanitizeSettings({ ...current, ...asked });
    // What a function answers is about the snapshot it was given: a field it sets is written over a newer value in
    // storage that this tab has not heard of, even when this tab already holds that very value.
    const changed = Object.fromEntries(Object.entries(next).filter(([key, value]) => differs(key, value, current) || differs(key, value, stored.current) || (fresh !== null && key in asked && differs(key, value, fresh))));
    const beforeSave = loadSettings();
    const toSave = sanitizeSettings({ ...beforeSave, ...changed });
    const written = writeSettings(toSave);
    // a save storage refused carries every change it has refused so far: only this change of the tab's own bar counts then
    const keyBarUpdated = written.saved ? !sameKeyBarContent(beforeSave, toSave) : !sameKeyBarContent(current, next);
    const finalNext = keyBarUpdated
      ? { ...next, keyBarRevision: written.saved ? written.keyBarRevision : Math.max(current.keyBarRevision, next.keyBarRevision) + 1 }
      : next;
    if (written.saved) stored.current = finalNext;
    advance(finalNext);
  }, [advance]);
  const own = useCallback((): Settings => held.current, []);
  const watch = useCallback((changed: () => void): (() => void) => {
    watchers.current.add(changed);
    return () => { watchers.current.delete(changed); };
  }, []);

  const value = useMemo(() => ({ settings, resolvedTheme, resolvedEntry, resolvedLanguage, own, watch, update }), [settings, resolvedTheme, resolvedEntry, resolvedLanguage, own, watch, update]);
  return createElement(SettingsRefContext.Provider, { value: held }, createElement(SettingsContext.Provider, { value }, children));
}

export function useSettings(): SettingsContextValue {
  const value = useContext(SettingsContext);
  if (value === null) throw new Error("useSettings needs a SettingsProvider above it");
  return value;
}

const DEFAULT_SETTINGS_REF: Readonly<{ current: Settings }> = { current: DEFAULT_SETTINGS };

/** Stable ref to the latest Settings (for event handlers that do not need to re-render when unrelated settings change). */
export function useSettingsRef(): Readonly<{ current: Settings }> {
  return useContext(SettingsRefContext) ?? DEFAULT_SETTINGS_REF;
}

export const PANE_VIEW_KEY_PREFIX = "ovis:view:";

export function forgetPaneViews(given?: Pick<Storage, "length" | "key" | "removeItem">): number {
  const keys: string[] = [];
  try {
    // inside the try: reading localStorage itself throws where storage is blocked
    const storage = given ?? window.localStorage;
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key?.startsWith(PANE_VIEW_KEY_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    /* private mode: there is nothing remembered to forget */
  }
  return keys.length;
}
import { HARNESS_TOOL_DEFAULT, harnessToolSetting, type HarnessToolSetting } from "../../shared/harness-tool.ts";
