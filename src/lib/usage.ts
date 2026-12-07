import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ProviderUsage, StatuslineState, UsageCredits, UsageProviderId, UsageRecorded, UsageRecorder, UsageReport, UsageWindow } from "../../shared/protocol.ts";
import { isSharedUsageKey, RECORDED_STALE_AFTER_MS } from "../../shared/usage.ts";
import { ApiError, fetchStatusline, fetchUsage, setStatusline } from "./api.ts";
import type { UsageCount, UsageGlance } from "./settings.ts";
import { currentLocale, t } from "./i18n.ts";
import { lastSeen } from "./lastSeen.ts";
import { usePageVisible } from "./visibility.ts";
import { PROVIDER_NAME } from "./usage-provider-names.ts";

export { PROVIDER_NAME } from "./usage-provider-names.ts";

/** The server asks a provider at most every 5 minutes; a minute here only picks that up sooner. */
const POLL_MS = 60_000;
export const HIGH_PERCENT = 80;

export const PROVIDER_MARK: Readonly<Record<UsageProviderId, string>> = {
  claude: "claude", codex: "codex", cursor: "cursor", copilot: "copilot", grok: "grok", antigravity: "agy", opencode: "opencode", devin: "devin", kimi: "kimi",
};

export const WINDOW_LABEL: Readonly<Record<UsageWindow["kind"], string>> = {
  session: "Session",
  day: "Daily",
  week: "Weekly",
  month: "Monthly",
};

export const RECORDER_NAME: Readonly<Record<UsageRecorder, string>> = { omp: "Oh My Pi", gjc: "Gajae Code" };

function recorderName(by: string): string {
  return (RECORDER_NAME as Readonly<Record<string, string | undefined>>)[by] ?? by;
}

export function providerForAgent(agent: string | null | undefined): UsageProviderId | null {
  return (Object.keys(PROVIDER_MARK) as UsageProviderId[]).find((id) => PROVIDER_MARK[id] === agent) ?? null;
}

/**
 * The providers a pi-family harness (gjc, omp, omo, pi) names that only a subscription signs in to:
 * `openai-codex` is ChatGPT's sign-in, `anthropic-subscription` OmO's Claude one (it runs Claude
 * Code). A plain `anthropic` is recorded the same for a Claude sign-in and an API key, so it, like
 * any other provider, is no plan.
 */
const PLAN_PROVIDER: Readonly<Record<string, UsageProviderId>> = { "anthropic-subscription": "claude", "openai-codex": "codex" };

export function planForPane(agent: string | null | undefined, provider: string | null | undefined): UsageProviderId | null {
  return providerForAgent(agent) ?? (provider && Object.hasOwn(PLAN_PROVIDER, provider) ? PLAN_PROVIDER[provider]! : null);
}

export function composerUsage(providers: readonly ProviderUsage[], agent: string | null, order: readonly string[], hidden: readonly string[], provider?: string | null): ProviderUsage | undefined {
  const providerId = planForPane(agent, provider);
  return orderProviders(providers, order).find((usage) => usage.id === providerId && !hidden.includes(usage.key));
}

export function statusWindows(usage: ProviderUsage): UsageWindow[] {
  return (usage.id === "devin" ? ["session", "day", "week"] as const : ["session", "week"] as const)
    .map((kind) => usage.windows.find((window) => window.kind === kind && window.scope === null))
    .filter((window): window is UsageWindow => window !== undefined);
}

export function tightestWindow(usage: ProviderUsage): UsageWindow | null {
  return usage.windows.reduce<UsageWindow | null>((tightest, window) => tightest === null || window.used_percent > tightest.used_percent ? window : tightest, null);
}

export function glanceWindow(usage: ProviderUsage, glance: UsageGlance): UsageWindow | null {
  return usage.windows.find((window) => window.kind === glance && window.scope === null) ?? tightestWindow(usage);
}

export function windowLabel(window: UsageWindow): string {
  const kind = t(WINDOW_LABEL[window.kind]);
  if (window.scope === null) return kind;
  const scope = window.scope === "Other models" ? t("Other models") : window.scope === "Cursor models" ? t("Cursor models") : window.scope;
  return `${kind} · ${scope}`;
}

export function usageName(usage: ProviderUsage): string {
  return usage.account ? `${PROVIDER_NAME[usage.id]} · ${usage.account}` : PROVIDER_NAME[usage.id];
}

/** An account read through the hub: its sign-in lives in the hub, not on this PC. */
export function isHubAccount(usage: ProviderUsage): boolean {
  return usage.key.startsWith(`${usage.id}:cliproxy:`);
}

export function recordedBy(usage: ProviderUsage): string | null {
  return usage.recorded ? t("Recorded by {tool}", { tool: recorderName(usage.recorded.by) }) : null;
}

const LONGEST_STALE_AFTER_MS = Math.max(...Object.values(RECORDED_STALE_AFTER_MS));

/**
 * This device's two clocks, read together. A correction can set the wall clock back or forward; the running one only
 * moves on, but stands still on some devices while they sleep.
 */
export interface DeviceTime {
  readonly wall: number;
  readonly running: number;
}

const deviceTime = (): DeviceTime => ({ wall: Date.now(), running: performance.now() });

export function goneBy(from: DeviceTime, to: DeviceTime): number {
  return Math.max(0, to.wall - from.wall, to.running - from.running);
}

export interface HeldReport {
  readonly report: UsageReport;
  readonly serverTime: string | undefined;
  readonly heardAt: DeviceTime;
}

export function heldReport(held: HeldReport | null, next: UsageReport, heardAt: DeviceTime): HeldReport {
  const { server_time: serverTime, ...said } = next;
  return { report: held !== null && JSON.stringify(held.report) === JSON.stringify(said) ? held.report : said, serverTime, heardAt };
}

function ageWhenHeard(held: HeldReport, checkedAt: string | null, limit: number): number {
  if (checkedAt === null) return 0;
  if (held.serverTime !== undefined) {
    const seen = Date.parse(held.serverTime) - Date.parse(checkedAt);
    return Number.isFinite(seen) ? Math.max(0, seen) : 0;
  }
  const guessed = held.heardAt.wall - Date.parse(checkedAt);
  return guessed >= 0 && guessed <= limit ? guessed : 0;
}

export function agedReport(held: HeldReport, since: number): UsageReport {
  const aged = (usage: ProviderUsage): ProviderUsage => {
    if (!usage.recorded || usage.recorded.stale) return usage;
    const limit = (RECORDED_STALE_AFTER_MS as Readonly<Record<string, number | undefined>>)[usage.recorded.by] ?? LONGEST_STALE_AFTER_MS;
    return ageWhenHeard(held, usage.checked_at, limit) + since > limit ? { ...usage, recorded: { ...usage.recorded, stale: true } } : usage;
  };
  const providers = held.report.providers.map(aged);
  return providers.some((usage, index) => usage !== held.report.providers[index]) ? { ...held.report, providers } : held.report;
}

export function recordedNote(usage: ShownUsage, now: number): readonly string[] | null {
  const readOn = usage.readOn === undefined ? [] : [t("Read on {pc}, {when}", { pc: usage.readOn.pc, when: lastSeen(new Date(usage.readOn.at).toISOString(), now) })];
  if (!usage.recorded) return readOn.length > 0 ? readOn : null;
  const recordedAt = usage.checkedAtOnDevice !== undefined ? new Date(usage.checkedAtOnDevice).toISOString() : usage.checked_at;
  const by = t("Recorded by {tool}, {when}", { tool: recorderName(usage.recorded.by), when: lastSeen(recordedAt, now) });
  return [...readOn, by, ...(usage.recorded.stale ? [t("It may have changed since.")] : [])];
}

/**
 * Whether the server's PC holds a sign-in of this account. Not so for one known only from another tool's record of
 * it: that is the tool's sign-in, and the agent itself is still to be signed in.
 */
export function isSignIn(usage: ProviderUsage): boolean {
  return usage.recorded?.signed_in !== false;
}

export function isCurrent(usage: ShownUsage): boolean {
  return usage.recorded ? !usage.recorded.stale : usage.problem === null || usage.readOn !== undefined;
}

/**
 * An expired sign-in this PC's own CLI can renew in a terminal tab, in the account's own home:
 * Claude's and Codex's, whose CLIs sign in to the home they are given. The other CLIs may keep a
 * sign-in apart from the one read here (Cursor's app, Copilot's editor), and a hub's account signs
 * in in the hub.
 */
export function canSignInAgain(usage: ProviderUsage): boolean {
  return usage.problem === "expired" && (usage.id === "claude" || usage.id === "codex") && !isHubAccount(usage);
}

export function meterPercent(window: UsageWindow, count: UsageCount): number {
  return count === "left" ? Math.round((100 - window.used_percent) * 10) / 10 : window.used_percent;
}

export function weeklyPercentPerDay(window: UsageWindow, now: number): number | null {
  if (window.kind !== "week" || window.resets_at === null) return null;
  const days = (Date.parse(window.resets_at) - now) / 86_400_000;
  if (!Number.isFinite(days) || days <= 0) return null;
  return (100 - window.used_percent) / Math.max(1, days);
}

export function meterText(window: UsageWindow, count: UsageCount): string {
  const value = formatPercent(meterPercent(window, count));
  return count === "left" ? t("{percent} left", { percent: value }) : value;
}

/**
 * A window whose reset time has passed: it has started over since it was read (a reading kept through a failed or
 * expired sign-in, another PC's), so the number read no longer describes it.
 */
export function startedOver(window: UsageWindow, now: number): boolean {
  return window.resets_at !== null && Date.parse(window.resets_at) <= now;
}

/** Label for a window whose reset time passed since it was read (keeps the translation key in the usage dictionary part). */
export function resetSinceReadText(): string {
  return t("Reset since last read");
}

/** the reset as a date and time on this device's clock and in its language */
export function formatResetAt(resetsAt: string | null): string | null {
  const at = resetsAt === null ? NaN : Date.parse(resetsAt);
  return Number.isFinite(at) ? new Intl.DateTimeFormat(currentLocale(), { dateStyle: "medium", timeStyle: "short" }).format(at) : null;
}

export function formatResetIn(resetsAt: string | null, now: number): string | null {
  if (resetsAt === null) return null;
  const minutes = Math.ceil((Date.parse(resetsAt) - now) / 60_000);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  if (minutes < 60) return t("{m}m", { m: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("{h}h {m}m", { h: hours, m: minutes % 60 });
  return t("{d}d {h}h", { d: Math.floor(hours / 24), h: hours % 24 });
}

export function creditsText(credits: UsageCredits): string {
  const locale = currentLocale();
  const money = (amount: number, currency: string): string => {
    try { return new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount); } catch { return `${amount} ${currency}`; }
  };
  if (credits.kind === "balance") {
    if (credits.unlimited) return t("Unlimited");
    if (credits.balance === null) return t("Available");
    return credits.currency === undefined
      ? t("{n} credits", { n: new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(credits.balance) })
      : money(credits.balance, credits.currency);
  }
  if (credits.limit !== null) return `${credits.used === null ? "—" : money(credits.used, credits.currency)} / ${money(credits.limit, credits.currency)}`;
  return credits.used === null ? t("Unlimited") : t("{amount} spent", { amount: money(credits.used, credits.currency) });
}

export function formatPercent(value: number): string {
  return value > 0 && value < 1 ? `${value.toFixed(1)}%` : `${Math.round(value)}%`;
}

export function orderProviders(providers: readonly ProviderUsage[], order: readonly string[] = []): ProviderUsage[] {
  const rank = new Map(order.map((key, index) => [key, index]));
  return [...providers].sort((a, b) => {
    const ranked = [rank.get(a.key), rank.get(b.key)];
    if (ranked[0] !== undefined && ranked[1] !== undefined) return ranked[0] - ranked[1];
    if (ranked[0] !== undefined || ranked[1] !== undefined) return ranked[0] !== undefined ? -1 : 1;
    return 0;
  });
}

export function moveInOrder(shown: readonly string[], saved: readonly string[], key: string, by: -1 | 1): string[] {
  const next = [...shown];
  const from = next.indexOf(key);
  const to = from + by;
  if (from < 0 || to < 0 || to >= next.length) return [...shown, ...saved.filter((known) => !shown.includes(known))];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return [...next, ...saved.filter((known) => !shown.includes(known))];
}

/**
 * An account's numbers as this device last saw them from any PC (#usage-sync): the same account signed in on several PCs
 * is read by each on its own schedule and path, so each PC's page would show its own numbers. `readOn` names the PC a
 * reading shown on another PC's page was made on, and when on this device's clock (`checked_at` is on the PC's, for aging).
 * `checkedAtOnDevice` holds `checked_at` translated onto this device's clock so relative timestamps stay free of PC clock skew.
 */
export type ShownUsage = ProviderUsage & {
  readonly readOn?: { readonly pc: string; readonly at: number };
  readonly checkedAtOnDevice?: number;
};

/** The PC this page is, as its health names it: its relay ID and name. Null until known, or where the PC has no relay ID. */
export interface UsagePc { readonly id: string; readonly name: string }

/** Only the numbers: no account name or sign-in state is kept on the device. */
type KeptUsage = Pick<ProviderUsage, "id" | "plan" | "windows" | "resets" | "credits" | "recorded">;
interface KeptReading { readonly pc: string; readonly name: string; readonly at: number; readonly usage: KeptUsage }

const READINGS_KEY = "ovis.usage.readings";
const KEPT_READINGS = 50;
const KEPT_FOR_MS = 7 * 24 * 60 * 60_000;

let usagePc: UsagePc | null = null;
const pcListeners = new Set<() => void>();

export function setUsagePc(pc: UsagePc | null): void {
  if (usagePc?.id === pc?.id && usagePc?.name === pc?.name) return;
  usagePc = pc;
  for (const listener of pcListeners) listener();
}

function useUsagePc(): UsagePc | null {
  return useSyncExternalStore((listener) => { pcListeners.add(listener); return () => pcListeners.delete(listener); }, () => usagePc);
}

function readStored<T>(key: string): Record<string, T> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(key) ?? "{}");
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, T> : {};
  } catch { return {}; }
}

function writeStored(key: string, value: Record<string, unknown>): void {
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* a page without storage shows each PC's own numbers */ }
}

/** Only an account the PC names by its provider's account ID is the same account on another PC: one keyed by its place (`id@hash`) is not. */
const sharedKey = isSharedUsageKey;

const hasNumbers = (usage: Pick<ProviderUsage, "windows" | "resets" | "credits">): boolean =>
  usage.windows.length > 0 || usage.resets !== undefined || usage.credits !== undefined;

/** When a reading was made, on this device's clock: its age as the PC saw it, back from when the device heard it. */
function readAtOnDevice(held: HeldReport, checkedAt: string): number {
  const read = Date.parse(checkedAt);
  if (held.serverTime === undefined) return read;
  const age = Date.parse(held.serverTime) - read;
  return Number.isFinite(age) ? held.heardAt.wall - Math.max(0, age) : read;
}

function normalizeStoredWindows(held: HeldReport, windows: readonly UsageWindow[]): UsageWindow[] {
  return windows.map((window) => {
    if (window.checked_at === undefined) return window;
    const at = readAtOnDevice(held, window.checked_at);
    return Number.isFinite(at) ? { ...window, checked_at: new Date(at).toISOString() } : window;
  });
}

function deviceWindowAt(window: UsageWindow, parentDeviceAt: number, translate?: (iso: string) => number): number {
  if (window.checked_at === undefined) return parentDeviceAt;
  const parsed = translate ? translate(window.checked_at) : Date.parse(window.checked_at);
  return Number.isFinite(parsed) ? (Number.isFinite(parentDeviceAt) ? Math.min(parsed, parentDeviceAt) : parsed) : parentDeviceAt;
}

function mergeStoredWindows(
  primary: readonly UsageWindow[],
  primaryAt: number,
  secondary: readonly UsageWindow[],
  secondaryAt: number,
  now: number,
  formatAt: (deviceAt: number) => string,
  primaryTranslate?: (iso: string) => number,
  secondaryTranslate?: (iso: string) => number,
): { readonly windows: readonly UsageWindow[]; readonly changed: boolean } {
  const winKey = (w: UsageWindow) => `${w.kind}|${w.scope ?? ""}`;
  const bestByKey = new Map<string, { readonly window: UsageWindow; readonly at: number; readonly fromSecondary: boolean }>();
  const order: string[] = [];
  for (const w of primary) {
    const k = winKey(w);
    bestByKey.set(k, { window: w, at: deviceWindowAt(w, primaryAt, primaryTranslate), fromSecondary: false });
    order.push(k);
  }
  for (const w of secondary) {
    const k = winKey(w);
    const at = deviceWindowAt(w, secondaryAt, secondaryTranslate);
    const current = bestByKey.get(k);
    if (current === undefined) {
      if (w.resets_at !== null && Date.parse(w.resets_at) <= now) continue;
      bestByKey.set(k, { window: w, at, fromSecondary: true });
      order.push(k);
    } else if (at > current.at) {
      bestByKey.set(k, { window: w, at, fromSecondary: true });
    }
  }
  let changed = false;
  const windows = order.map((k): UsageWindow => {
    const entry = bestByKey.get(k)!;
    if (entry.fromSecondary) changed = true;
    const { checked_at: _old, ...plain } = entry.window;
    return Number.isFinite(primaryAt) && Number.isFinite(entry.at) && entry.at < primaryAt
      ? { ...plain, checked_at: formatAt(entry.at) }
      : plain;
  });
  return { windows, changed };
}

/** Keeps this PC's own native readings of shared accounts that are newer than the ones the device holds. */
export function rememberReadings(held: HeldReport, pc: UsagePc, now = Date.now()): void {
  const kept = readStored<KeptReading>(READINGS_KEY);
  for (const usage of held.report.providers) {
    // Never store peer-borrowed server readings (`read_on`) or peer-derived individual windows in browser storage,
    // so revoking or disabling a peer on the server cannot be undone by a cached copy in localStorage.
    if (!sharedKey(usage) || usage.checked_at === null || usage.read_on !== undefined) continue;
    const nativeWindows = usage.windows.filter((window) => window.read_on === undefined);
    if (!hasNumbers({ ...usage, windows: nativeWindows })) continue;
    const at = readAtOnDevice(held, usage.checked_at);
    if (!Number.isFinite(at)) continue;
    const normalizedWindows = normalizeStoredWindows(held, nativeWindows);
    const before = kept[usage.key];
    // Never overwrite a newer reading with an older one, even from the same PC (e.g. after a restart or fallback).
    if (before === undefined || before.at <= at) {
      const mergedWindows = before !== undefined
        ? mergeStoredWindows(normalizedWindows, at, before.usage.windows, before.at, now, (ms) => new Date(ms).toISOString()).windows
        : normalizedWindows;
      kept[usage.key] = {
        pc: pc.id,
        name: pc.name,
        at,
        usage: {
          id: usage.id, plan: usage.plan, windows: mergedWindows,
          ...(usage.resets ? { resets: usage.resets } : {}),
          ...(usage.credits ? { credits: usage.credits } : {}),
          ...(usage.recorded ? { recorded: usage.recorded } : {}),
        },
      };
    } else if (before.at > at) {
      const merged = mergeStoredWindows(before.usage.windows, before.at, normalizedWindows, at, now, (ms) => new Date(ms).toISOString());
      if (merged.changed) {
        kept[usage.key] = { ...before, usage: { ...before.usage, windows: merged.windows } };
      }
    }
  }
  const recent = Object.entries(kept).filter(([, reading]) => now - reading.at <= KEPT_FOR_MS).sort(([, a], [, b]) => b.at - a.at).slice(0, KEPT_READINGS);
  writeStored(READINGS_KEY, Object.fromEntries(recent));
}

/**
 * The record note a borrowed reading shows: the other PC's tool and age, but whether this PC holds a sign-in of the
 * account stays this PC's own (isSignIn, the remove dialog). A record-only row here stays record-only; a signed-in PC
 * borrowing another PC's live API reading drops its own local recorder tag.
 */
function borrowedRecord(own: ProviderUsage, other: KeptUsage): { recorded: UsageRecorded } | null {
  const signedIn = own.recorded?.signed_in ?? true;
  if (other.recorded) return { recorded: { ...other.recorded, signed_in: signedIn } };
  return own.recorded?.signed_in === false ? { recorded: { ...own.recorded, stale: false } } : null;
}

/**
 * The report with each shared account's numbers swapped for a newer reading another PC made of the same account, so
 * every PC's page shows the account's latest numbers (from peer-PC server sync via `read_on`, or from this device's
 * browser storage when `pc` is known). This PC's own problem with its sign-in stays its own.
 */
export function sharedReport(report: UsageReport, held: HeldReport, pc: UsagePc | null): UsageReport {
  const kept = pc === null ? {} : readStored<KeptReading>(READINGS_KEY);
  const toPcClockIso = (deviceAt: number): string => {
    const pcMs = held.serverTime === undefined ? deviceAt : Date.parse(held.serverTime) - (held.heardAt.wall - deviceAt);
    return new Date(pcMs).toISOString();
  };
  const providers = report.providers.map((usage): ShownUsage => {
    const ownAt = usage.checked_at === null ? null : readAtOnDevice(held, usage.checked_at);
    const stored = pc !== null && sharedKey(usage) ? kept[usage.key] : undefined;
    const eligibleStored = stored !== undefined && stored.usage.id === usage.id && hasNumbers(stored.usage) ? stored : undefined;
    const samePc = eligibleStored !== undefined && eligibleStored.pc === pc!.id;
    if (eligibleStored !== undefined && (ownAt === null || ownAt < eligibleStored.at)) {
      const mergedWindows = ownAt !== null && Number.isFinite(ownAt) && usage.windows.length > 0
        ? mergeStoredWindows(
          eligibleStored.usage.windows,
          eligibleStored.at,
          usage.windows,
          ownAt,
          held.heardAt.wall,
          toPcClockIso,
          undefined,
          (iso) => readAtOnDevice(held, iso),
        ).windows
        : eligibleStored.usage.windows.map(({ checked_at, ...w }) =>
          checked_at !== undefined && Date.parse(checked_at) < eligibleStored.at
            ? { ...w, checked_at: toPcClockIso(Date.parse(checked_at)) }
            : w,
        );
      const { resets: _resets, credits: _credits, recorded: _recorded, read_on: _readOn, ...own } = usage;
      return {
        ...own, plan: eligibleStored.usage.plan ?? usage.plan, windows: mergedWindows, checked_at: toPcClockIso(eligibleStored.at),
        ...(eligibleStored.usage.resets ? { resets: eligibleStored.usage.resets } : {}), ...(eligibleStored.usage.credits ? { credits: eligibleStored.usage.credits } : {}),
        ...(borrowedRecord(usage, eligibleStored.usage) ?? {}),
        ...(samePc ? {} : { readOn: { pc: eligibleStored.name, at: eligibleStored.at } }),
        checkedAtOnDevice: eligibleStored.at,
      };
    }
    let nextWindows = usage.windows;
    if (eligibleStored !== undefined && ownAt !== null && Number.isFinite(ownAt) && usage.windows.length > 0) {
      const merged = mergeStoredWindows(
        usage.windows,
        ownAt,
        eligibleStored.usage.windows,
        eligibleStored.at,
        held.heardAt.wall,
        toPcClockIso,
        (iso) => readAtOnDevice(held, iso),
      );
      if (merged.changed) nextWindows = merged.windows;
    }
    const serverReadOn = usage.read_on !== undefined && ownAt !== null && Number.isFinite(ownAt) ? { pc: usage.read_on, at: ownAt } : undefined;
    const deviceAt = ownAt !== null && Number.isFinite(ownAt) && held.serverTime !== undefined ? ownAt : undefined;
    if (nextWindows === usage.windows && serverReadOn === undefined && deviceAt === undefined) return usage;
    return {
      ...usage,
      ...(nextWindows !== usage.windows ? { windows: nextWindows } : {}),
      ...(serverReadOn !== undefined ? { readOn: serverReadOn } : {}),
      ...(deviceAt !== undefined ? { checkedAtOnDevice: deviceAt } : {}),
    };
  });
  return providers.some((usage, index) => usage !== report.providers[index]) ? { ...report, providers } : report;
}

const sameShownReport = (a: UsageReport, b: UsageReport): boolean => {
  if (a === b) return true;
  if (a.providers.length !== b.providers.length || JSON.stringify(a.removed) !== JSON.stringify(b.removed) || JSON.stringify(a.missing_commands) !== JSON.stringify(b.missing_commands)) return false;
  return a.providers.every((left, index) => {
    const right = b.providers[index] as ShownUsage;
    const prev = left as ShownUsage;
    if (prev.readOn?.pc !== right.readOn?.pc) return false;
    if ((prev.readOn === undefined) !== (right.readOn === undefined)) return false;
    if (prev.readOn && right.readOn && Math.abs(prev.readOn.at - right.readOn.at) >= 1_000) return false;
    if ((prev.checkedAtOnDevice === undefined) !== (right.checkedAtOnDevice === undefined)) return false;
    if (prev.checkedAtOnDevice !== undefined && right.checkedAtOnDevice !== undefined && Math.abs(prev.checkedAtOnDevice - right.checkedAtOnDevice) >= 1_000) return false;
    const { readOn: _lr, checkedAtOnDevice: _lc, ...l } = prev;
    const { readOn: _rr, checkedAtOnDevice: _rc, ...r } = right;
    return JSON.stringify(l) === JSON.stringify(r);
  });
};

export function useUsage(enabled: boolean) {
  const pc = useUsagePc();
  const [held, setHeld] = useState<HeldReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [storageVersion, setStorageVersion] = useState(0);
  const [silence, setSilence] = useState<{ readonly since: number; readonly at: DeviceTime; readonly from: DeviceTime }>(() => { const opened = deviceTime(); return { since: 0, at: opened, from: opened }; });
  const visible = usePageVisible();
  const generation = useRef(0);
  const lastReport = useRef<UsageReport | null>(null);

  const load = useCallback(async (refresh: boolean) => {
    const current = ++generation.current;
    setLoading(true);
    const askedAt = deviceTime();
    setSilence((before) => ({ since: Math.max(before.since + Math.max(0, askedAt.running - before.at.running), goneBy(before.from, askedAt)), at: askedAt, from: before.from }));
    try {
      const next = await fetchUsage(refresh);
      if (current === generation.current) { const heardAt = deviceTime(); setHeld((previous) => heldReport(previous, next, heardAt)); setSilence({ since: 0, at: heardAt, from: heardAt }); }
    } catch {}
    finally { if (current === generation.current) setLoading(false); }
  }, []);

  useEffect(() => {
    if (!enabled) { generation.current++; setHeld(null); setLoading(false); lastReport.current = null; return; }
    if (!visible) return;
    void load(false);
    const timer = setInterval(() => void load(false), POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, visible, load]);

  useEffect(() => {
    if (!enabled) return;
    const changed = () => void load(true);
    window.addEventListener("herdr-usage-changed", changed);
    return () => window.removeEventListener("herdr-usage-changed", changed);
  }, [enabled, load]);

  useEffect(() => {
    if (!enabled) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === READINGS_KEY) setStorageVersion((version) => version + 1);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [enabled]);

  const refresh = useCallback(() => { if (enabled) void load(true); }, [enabled, load]);
  useEffect(() => { if (held !== null && pc !== null) rememberReadings(held, pc); }, [held, pc]);
  const report = useMemo(() => {
    if (held === null) { lastReport.current = null; return null; }
    const next = agedReport({ ...held, report: sharedReport(held.report, held, pc) }, silence.since);
    if (lastReport.current !== null && sameShownReport(lastReport.current, next)) return lastReport.current;
    lastReport.current = next;
    return next;
  }, [held, silence.since, pc, storageVersion]);
  return { report, loading, refresh };
}

const STATUSLINE_CHANGED = "herdr-statusline-changed";

export function useStatuslineSwitch(watch: boolean) {
  const [state, setState] = useState<StatuslineState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!watch) return;
    let live = true;
    const read = () => void fetchStatusline().then((next) => { if (live) setState(next); }, () => {});
    read();
    window.addEventListener(STATUSLINE_CHANGED, read);
    return () => { live = false; window.removeEventListener(STATUSLINE_CHANGED, read); };
  }, [watch]);
  const set = useCallback(async (enabled: boolean) => {
    setBusy(true);
    setError(null);
    try {
      setState(await setStatusline(enabled));
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.detail : t("Could not change Claude's status line"));
    } finally {
      setBusy(false);
      window.dispatchEvent(new Event(STATUSLINE_CHANGED));
      window.dispatchEvent(new Event("herdr-usage-changed"));
    }
  }, []);
  return { state, busy, error, set };
}
