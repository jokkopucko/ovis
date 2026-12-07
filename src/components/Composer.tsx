import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { ArrowUp, ClipboardList, ClipboardPaste, FileText, FolderGit2, LoaderCircle, Package, Plus, Puzzle, Square, TriangleAlert, UserRound, X, type LucideIcon } from "lucide-react";

import "./Composer.css";

import type { AgentStatus, ClientRole, ConversationMetadata, PlanSummary, SlashCommand } from "../../shared/protocol.ts";
import { skillSyntax } from "../../shared/skill-syntax.ts";
import { labelledAgent } from "../../shared/supported-agents.ts";
import { useMachineApi, useMachineId } from "../lib/machineContext.tsx";
import { composerDraftKey, composerDrafts, underSendLock } from "../lib/composerDraft.ts";
import { tally, usageCounters, useShownCount } from "../lib/usageCounters.ts";
import { onQuoted } from "../lib/chatQuote.ts";
import { onComposerFiles } from "../lib/browserPick.ts";
import { useMediaQuery } from "../lib/useMediaQuery.ts";
import { commentsWait, holdsQuoteLine, messageWithComments, replyComments, replyCommentsKey, type ReplyComment } from "../lib/replyComments.ts";
import { ReplyCommentsChip, useReplyComments } from "./ReplyComments.tsx";
import { CloseTabButton } from "./CloseTabButton.tsx";
import { closeTabCommand } from "../lib/closeTabSkill.ts";
import { paneStorageId } from "../../shared/machines.ts";
import {
  agentDisplayLabel,
  atSkillCommands,
  atSkillReplacement,
  briefDescription,
  COMMAND_GROUPS,
  commandGroup,
  commandsForTrigger,
  composerModelDraw,
  composerSendShown,
  composerStatusCompact,
  composerStatusHint,
  composerStatusWord,
  type DraftRefusal,
  draftSendNote,
  editBetween,
  followMention,
  followPlace,
  imageMention,
  insertMentionAt,
  mentionWhole,
  type TextEdit,
  MAX_COMPOSER_CHARS,
  mentionPlace,
  namesHiddenCommand,
  placedMention,
  type PlacedMention,
  rankSlashCommands,
  removeMention,
  sendsBarePick,
  slashCommandReplacement,
  submitNote,
  terminalCommand,
  typedTerminalCommand,
} from "../lib/compose.ts";
import { composerFull, formatChars, pasteOverflow } from "../lib/composerLength.ts";
import { countPasteLines, createPastedTextFile, shouldAttachLongPaste } from "../lib/composerLongPaste.ts";
import { normalizeComposerImageFile } from "../lib/composerImageMime.ts";
import { ImageLabels, imageLabel, labelsUpload, type BoxEdit } from "../lib/imageLabels.ts";
import { paneStatus } from "../lib/status.ts";
import { ContextRing } from "./ComposerContextRing.tsx";
import { ModelSwitch, reportedModelName, usePaneModel } from "./ComposerModel.tsx";
import { useFacesArrived } from "../lib/fontFaces.ts";
import { activeTrigger, applyCompletion, type ActiveTrigger } from "../lib/mentions.ts";
import { resolveComposerMenuActiveItemId } from "../lib/composerMenuHighlight.ts";
import { enterSendsOn, quickReplyButtons, useSettings } from "../lib/settings.ts";
import { composerUsage, formatPercent, formatResetIn, HIGH_PERCENT, isCurrent, meterPercent, meterText, planForPane, recordedNote, resetSinceReadText, startedOver, statusWindows, usageName, useUsage, windowLabel } from "../lib/usage.ts";
import { AgentMark } from "./AgentMark.tsx";
import { Artifacts } from "./Artifacts.tsx";
import { ImageLightbox } from "./ImageLightbox.tsx";
import { OmpBtw } from "./OmpBtw.tsx";
import { SideQuestions } from "./SideQuestions.tsx";
import type { GalleryImage } from "../lib/imageViewer.ts";
import { sideQuestionOf, sideQuestions } from "../lib/sideQuestions.ts";
import { BackgroundTasks } from "./BackgroundTasks.tsx";
import { MicButton, VoiceRecordingPill, useDictation } from "./VoiceInput.tsx";
import { usePaneCommands } from "../lib/usePaneCommands.ts";
import { isTaskAgent } from "../../shared/task-agents.ts";
import { useT } from "../lib/i18n.ts";
import { failureReason, offersRetry, uploadFailure, type UserFailure } from "../lib/userError.ts";
import { AttachmentTooLargeError } from "../lib/api.ts";
import { modalOpen } from "../lib/focus.ts";
import { trackAcceptSwipe, type SwipeMove, type SwipeVerdict } from "../lib/swipeAccept.ts";

export interface ComposerProps {
  connected: boolean;
  connectedBefore?: boolean;
  paneId: string;
  /** false: appearing must not take the keyboard (App switched to this pane on its own) */
  autoFocus?: boolean;
  active?: boolean;
  agent: string | null;
  agentStatus?: AgentStatus;
  backgroundTasks?: number;
  plan?: PlanSummary | null;
  backgroundWait?: boolean;
  metadata?: ConversationMetadata | null;
  answerHint?: string | null;
  /** the question card open now: its prompt's id, and the refusal a send gets for a reply that is none of its options, which goes with it */
  card?: { id: string; refusal: string } | null;
  waitingAnswer?: { confirm(): Promise<boolean | string>; cancel(): void } | null;
  /** what the agent suggests typing next (the grey text in Claude's, gjc's or omp's empty input): the placeholder, taken with Tab */
  suggestion?: string | null;
  restored?: string | null;
  greeting?: ReactNode;
  notices?: ReactNode;
  /** the connection's confirmed role; "observe" also for a device that may only watch (PaneTerminal): the composer takes no input */
  role?: ClientRole;
  inert?: boolean;
  onOpenHistory?: () => void;
  onSend: (text: string, clearDraft?: string, sendAnyway?: boolean, agentOnly?: boolean, now?: boolean, hold?: boolean) => boolean | string | DraftRefusal | Promise<boolean | string | DraftRefusal>;
  onClaim?: (delta: 1 | -1) => void;
  onAbort: () => void;
  onUploadImage: (file: File) => Promise<string>;
  /** a masked prompt is on screen now, read at once: what the keyboard commits, a paste or a dictation then is not
   * written to the draft, though React has not taken the composer away yet (src/AGENTS.md) */
  secretUp?: () => boolean;
}

const UPLOADS_AT_ONCE = 3;
const ATTACH_LIMIT = 100;
const PREVIEW_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"] as const;
const SLASH_USAGE_KEY = "ovis:slash-usage";
const COMMIT_WAIT_MS = 300;
export const SOURCE_LABEL: Record<SlashCommand["source"], string> = {
  builtin: "Built in",
  user: "User",
  project: "Project",
  skill: "Skills",
  plugin: "Plugins",
};
const ORIGIN_ICON: Record<NonNullable<SlashCommand["origin"]>, LucideIcon> = { user: UserRound, project: FolderGit2, bundled: Package, plugin: Puzzle };

let attachmentSequence = 0;

type Attachment = {
  id: number;
  file: File;
  previewUrl: string;
  path: string | null;
  state: "uploading" | "ready" | "error" | "no-room";
  missing?: number;
  leftOut: string | null;
};

type PastedAttachmentNote = { readonly pastedAttachment: Attachment; readonly text: string; readonly place: number; readonly lines: number; readonly chars: number };
type UploadFailure = { attachment: Attachment; failure: UserFailure; readonly pastedFallback?: PastedAttachmentNote };
type TooLargePasteNote = { readonly attachment: Attachment; readonly message: string; readonly pastedFallback: PastedAttachmentNote };
type ComposerNote = string | DraftRefusal | UploadFailure | TooLargePasteNote | PastedAttachmentNote;

/** The browser's undo or redo that made the box's input, if one did. */
function undone(event: Event): BoxEdit["history"] {
  const type = "inputType" in event ? event.inputType : undefined;
  return type === "historyUndo" ? "undo" : type === "historyRedo" ? "redo" : undefined;
}

/** The textarea counts each CRLF as one character; upload places index the unmodified draft. */
function draftOffset(text: string, offset: number): number {
  for (let cr = text.indexOf("\r\n"); cr !== -1 && cr < offset; cr = text.indexOf("\r\n", cr + 2)) offset++;
  return offset;
}

function fieldOffset(text: string, offset: number): number {
  return text.slice(0, offset).replace(/\r\n/g, "\n").length;
}

const fieldText = (draft: string): string => draft.replace(/\r\n?/g, "\n");

function readSlashUsage(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SLASH_USAGE_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, number] => typeof entry[1] === "number"),
    );
  } catch {
    return {};
  }
}

export function Composer({
  connected,
  connectedBefore = false,
  paneId,
  autoFocus = true,
  active = true,
  agent,
  agentStatus,
  backgroundTasks = 0,
  plan = null,
  backgroundWait = false,
  metadata,
  answerHint = null,
  card = null,
  waitingAnswer = null,
  suggestion = null,
  restored = null,
  greeting = null,
  notices = null,
  role = "interact",
  inert = false,
  onOpenHistory,
  onSend,
  onClaim,
  onAbort,
  onUploadImage,
  secretUp,
}: ComposerProps) {
  const t = useT();
  const activeRef = useRef(active);
  activeRef.current = active;
  const machineId = useMachineId();
  const { fetchPaneFiles, askSideQuestion, closeSideQuestion } = useMachineApi();
  const { settings, resolvedLanguage } = useSettings();
  const mobile = useMediaQuery("(max-width: 640px), (pointer: coarse)");
  const viewOnly = role === "observe";
  const enterSends = enterSendsOn(settings, useMediaQuery("(pointer: coarse)"));
  const holdShortcutEnabled = settings.shortcutOverrides["hold-message"] !== null;
  // the agent the pane runs, for every decision of its kind; herdr's label is the one shown
  const kind = labelledAgent(agent);
  const usageEnabled = settings.showUsage && !mobile && machineId === "local" && planForPane(kind, metadata?.provider) !== null;
  const { report: usageReport } = useUsage(usageEnabled);
  const usage = useMemo(
    () => usageEnabled && usageReport !== null ? composerUsage(usageReport.providers, kind, settings.usageOrder, settings.usageHidden, metadata?.provider) : undefined,
    [usageEnabled, usageReport, kind, settings.usageOrder, settings.usageHidden, metadata?.provider],
  );
  const usageWindows = useMemo(() => (usage === undefined ? [] : statusWindows(usage)), [usage]);
  const [usageNow, setUsageNow] = useState(() => Date.now());
  useEffect(() => {
    if (!usageEnabled || usageWindows.length === 0) return;
    const now = Date.now();
    // Schedule a wake-up at the soonest upcoming reset deadline (plus a 30s fallback for relative reset countdowns)
    // so an unchanged report object still drops expired percentages once resets_at passes.
    const nextReset = usageWindows
      .map((window) => window.resets_at === null ? NaN : Date.parse(window.resets_at))
      .filter((at) => Number.isFinite(at) && at > now)
      .reduce<number | null>((soonest, at) => soonest === null || at < soonest ? at : soonest, null);
    const delay = nextReset === null ? 30_000 : Math.min(30_000, Math.max(0, nextReset - now));
    const timer = setTimeout(() => setUsageNow(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [usageEnabled, usageWindows, usageNow]);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const measurementRef = useRef<HTMLTextAreaElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const statusRef = useRef<HTMLDivElement | null>(null);
  const hintRef = useRef<HTMLSpanElement | null>(null);
  const [cardWidth, setCardWidth] = useState(0);
  const composingRef = useRef(false);
  useEffect(() => {
    if (autoFocus && !modalOpen()) textareaRef.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attachmentsRef = useRef<Attachment[]>([]);
  const attachmentPreviews = useRef(new Map<number, string>());
  const removedAttachments = useRef(new Set<number>());
  const fileRequest = useRef(0);
  const draftKey = composerDraftKey(paneStorageId(machineId, paneId));
  const subscribeDraft = useCallback(
    (listener: () => void) => composerDrafts.subscribe(draftKey, listener),
    [draftKey],
  );
  const { text: saved, sending } = useSyncExternalStore(subscribeDraft, () => composerDrafts.read(draftKey));
  const draftKeyRef = useRef(draftKey);
  draftKeyRef.current = draftKey;
  /** the draft's images as `[Image #n]` labels (lib/imageLabels.ts): the box shows the label, the saved draft and the send hold the path */
  const images = useRef({ key: draftKey, labels: new ImageLabels(machineId) });
  if (images.current.key !== draftKey) images.current = { key: draftKey, labels: new ImageLabels(machineId) };
  const boxed = useCallback((draft: string) => images.current.labels.box(draft), []);
  /** `from`: the box's text this one was edited from, which with `how` says where its labels went */
  const drafted = useCallback((value: string, from?: string, how?: BoxEdit) => images.current.labels.draft(value, from, how), []);
  const text = useMemo(() => boxed(saved), [boxed, saved, draftKey]);
  // what Send checks against the cap: each image's label goes out as its longer path
  const outgoing = useMemo(() => drafted(text), [drafted, text, saved, draftKey]);
  // each time the terminal disconnects: a send that waited for the lock goes only on the connection it was pressed on (#2369)
  const drops = useRef(0);
  const wasConnected = useRef(connected);
  if (wasConnected.current !== connected) { if (!connected) drops.current++; wasConnected.current = connected; }
  // the box's own writes: its upload places (below) move with them, so they are no replacement
  const setText = useCallback((value: string | ((previous: string) => string), how?: BoxEdit) => composerDrafts.set(draftKey, (previous) => {
    // a field's text has the field's LF lines, and so has its edit: its labels are followed in them
    const from = boxed(typeof value === "string" ? fieldText(previous) : previous);
    return drafted(typeof value === "string" ? value : value(from), from, how);
  }, "box"), [boxed, draftKey, drafted]);
  const commentsKey = replyCommentsKey(paneStorageId(machineId, paneId));
  const comments = useReplyComments(commentsKey);
  const commentsHeld = comments.length > 0 && commentsWait(text, answerHint !== null);
  const reservation = useSyncExternalStore(replyComments.subscribe, replyComments.reservation);
  const free = useMemo(() => replyComments.unreserved(comments), [comments, reservation]);
  const carried: readonly ReplyComment[] = commentsHeld ? [] : free;
  const mounted = useRef(true);
  const openClaims = useRef(new Set<() => void>());
  const [caret, setCaret] = useState(text.length);
  const textRef = useRef(text);
  const caretRef = useRef(caret);
  const [announcement, setAnnouncement] = useState<{ id: number; text: string } | null>(null);
  const announce = useCallback((text: string) => setAnnouncement((previous) => ({ id: (previous?.id ?? 0) + 1, text })), []);
  /** where each file's path goes, by attachment id (#3216): places in `placesText`, moved with each edit this composer makes */
  const places = useRef(new Map<number, number>());
  const placesText = useRef(text);
  /** Places from our own untouched restored fill: they hold only while the cleared box stays empty. */
  const orphans = useRef(new Set<number>());
  /** the draft's replacement count (composerDrafts.replacements) the places were last checked against */
  const replacements = composerDrafts.replacements(draftKey);
  const seenReplacements = useRef(replacements);
  /** each placed path, by attachment id: where it is, followed through every edit, so its tile never claims a path that is gone */
  const placed = useRef(new Map<number, PlacedMention>());
  /** the box's selection as last seen: what the next edit typed or pasted over */
  const selection = useRef({ start: caret, end: caret });
  /** where an IME composition began: a file pasted or picked during one goes before the syllable being composed */
  const compositionStart = useRef(0);
  /** files detached by an edit in the box, by attachment id: the tile, its path as it was in `before`, the text before that edit, and what is left of the path */
  const erased = useRef(new Map<number, { attachment: Attachment; mention: PlacedMention; before: string; remains: PlacedMention | null }>());
  const releasePreview = useCallback((id: number) => {
    const url = attachmentPreviews.current.get(id);
    if (url) URL.revokeObjectURL(url);
    attachmentPreviews.current.delete(id);
  }, []);
  const forgetErased = useCallback(() => {
    for (const id of erased.current.keys()) releasePreview(id);
    erased.current.clear();
  }, [releasePreview]);
  /** one line for assistive tech per file detached from the message: the tile going is what the screen shows */
  const announceDetached = useCallback((gone: readonly Attachment[]) => {
    if (gone.length > 0) announce(gone.map((item) => t("{name} detached from the message", { name: item.file.name })).join(" "));
  }, [announce, t]);
  /**
   * Files detached because a draft written from elsewhere replaced the one they were picked in
   * (#3216): the file is only detached from this message, and goes into no other draft; with no edit
   * here to undo, it is picked again if wanted
   */
  const takeOut = useCallback((ids: readonly number[]) => {
    if (ids.length === 0) return;
    const gone = attachmentsRef.current.filter((item) => ids.includes(item.id));
    for (const id of ids) {
      placed.current.delete(id);
      places.current.delete(id);
      pastedTexts.current.delete(id);
      removedAttachments.current.add(id);
      releasePreview(id);
    }
    setAttachments((current) => current.filter((item) => !ids.includes(item.id)));
    announceDetached(gone);
  }, [announceDetached, releasePreview]);
  /** an orphaned place lasts only while the box is empty: anything written there is a new draft */
  const settleOrphans = useCallback((next: string) => {
    if (next === "") return;
    for (const id of orphans.current) places.current.delete(id);
    orphans.current.clear();
  }, []);
  /**
   * The box's own edit: the places and placed paths move with it. A path it breaks or takes detaches
   * its file (what is left of the path stays as the user's text, untouched); an edit that brings the
   * text back to what it was (an undo), or the path typed whole again, brings the tile back with it.
   */
  const movePlaces = useCallback((edit: TextEdit, next: string, undo = false) => {
    const labels = images.current.labels;
    const before = placesText.current;
    for (const [id, at] of places.current) places.current.set(id, followPlace(at, edit, next));
    const back: { attachment: Attachment; mention: PlacedMention }[] = [];
    for (const [id, out] of erased.current) {
      const remains = out.remains && followMention(out.remains, edit);
      // an image's label typed again by hand is text: only an undo or redo to a text that showed it (lib/imageLabels.ts) brings the image back
      const path = out.attachment.path ?? "";
      const label = labelsUpload(machineId, path) ? (undo && labels.label(next, path)) || null : undefined;
      // where that text showed it, removed with the spaces the box put around it
      if (label) back.push({ attachment: out.attachment, mention: { ...out.mention, start: label.start, end: label.end } });
      else if (label === null) { erased.current.set(id, { ...out, remains }); continue; }
      else if (next === out.before) back.push({ attachment: out.attachment, mention: out.mention });
      else if (remains && mentionWhole(next, remains)) back.push({ attachment: out.attachment, mention: remains });
      else { erased.current.set(id, { ...out, remains }); continue; }
      erased.current.delete(id);
    }
    const broken: Attachment[] = [];
    for (const [id, mention] of placed.current) {
      const moved = followMention(mention, edit);
      if (moved !== null && mentionWhole(next, moved)) { placed.current.set(id, moved); continue; }
      placed.current.delete(id);
      const attachment = attachmentsRef.current.find((item) => item.id === id);
      if (!attachment) continue;
      erased.current.set(id, { attachment, mention, before, remains: moved });
      broken.push(attachment);
    }
    for (const { attachment, mention } of back) placed.current.set(attachment.id, mention);
    if (broken.length > 0 || back.length > 0) {
      setAttachments((current) => [...current.filter((item) => !broken.includes(item)), ...back.map(({ attachment }) => ({ ...attachment, state: "ready" as const }))].sort((a, b) => a.id - b.id));
    }
    announceDetached(broken);
    if (back.length > 0) announce(back.map(({ attachment }) => t("{name} attached", { name: attachment.file.name })).join(" "));
    settleOrphans(next);
    placesText.current = next;
  }, [announce, announceDetached, machineId, settleOrphans, t]);
  /**
   * The draft replaced by a write that is not this box's own edit (another tab, a restored send): no
   * place or placed path points into it any more. Only withdrawing our own untouched restored fill
   * leaves waiting files at the start, and only until the user begins a new draft.
   */
  const dropPlaces = useCallback((next: string, clearedFill = false) => {
    forgetErased();
    takeOut([...placed.current.keys()]);
    // with nothing left to undo, a label whose image the new draft lacks, typed again, is text
    images.current.labels.keepOnly(drafted(next));
    if (clearedFill) for (const id of places.current.keys()) { places.current.set(id, 0); orphans.current.add(id); }
    else { places.current.clear(); orphans.current.clear(); }
    placesText.current = next;
  }, [drafted, forgetErased, takeOut]);
  /**
   * Brings the places up to `current`, the draft as written: the draft store says by its replacement
   * count whether a write from elsewhere replaced it (composerDrafts.replacements); the only other
   * writes are appends after it (a quote, a recovered message), which leave every place where it is.
   */
  const syncPlaces = useCallback((current: string) => {
    const replaced = composerDrafts.replacements(draftKey);
    if (replaced !== seenReplacements.current) {
      seenReplacements.current = replaced;
      dropPlaces(current);
      return;
    }
    if (current === placesText.current) return;
    settleOrphans(current);
    placesText.current = current;
  }, [draftKey, dropPlaces, settleOrphans]);
  /** the box's text replaced whole by this composer: a restored send's fill of a blank box, and the clear of that fill untouched */
  /** `saved`: the draft to keep, when `next` shows its images as labels the box has no edit history for */
  const replaceText = useCallback((next: string, saved?: string) => {
    syncPlaces(textRef.current);
    dropPlaces(next, next === "");
    if (saved === undefined) setText(next);
    else composerDrafts.set(draftKey, saved, "box");
    textRef.current = next;
  }, [draftKey, dropPlaces, setText, syncPlaces]);
  /** the restored text the box was filled with: only that fill is ever cleared, never the user's own typing */
  const filledFrom = useRef<string | null>(null);
  const commands = usePaneCommands(paneId, agent);
  const [files, setFiles] = useState<string[]>([]);
  /** the file list could not be read: said in the menu, never drawn as "no matches" */
  const [filesFailed, setFilesFailed] = useState(false);
  const [slashUsage, setSlashUsage] = useState<Record<string, number>>(readSlashUsage);
  const [, redrawMenu] = useState(0);
  const highlightedItemId = useRef<string | null>(null);
  const highlightedSearchKey = useRef<string | null>(null);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [previewAttachmentId, setPreviewAttachmentId] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [note, setNote] = useState<ComposerNote | null>(null);
  const pastedTextCount = useRef(0);
  const pastedTexts = useRef(new Map<number, PastedAttachmentNote>());
  // the card's own refusal (a reply that is none of its options) is about that card: it goes once the card is answered
  // or another takes its place, and one that comes back after that is not shown. Any other note stays
  const openCard = useRef(card);
  const cardNote = useRef<{ note: string; card: string } | null>(null);
  /** whether a send's answer is shown: `askedOf` is the card open when it was sent */
  const showsAnswer = (result: string, askedOf: typeof card): boolean => {
    const open = openCard.current;
    // its refusal as it was sent, or as the card says it now (the page's language changed while the send waited)
    if (askedOf === null || (result !== askedOf.refusal && !(open?.id === askedOf.id && result === open.refusal))) return true;
    if (open?.id !== askedOf.id) return false;
    cardNote.current = { note: result, card: askedOf.id };
    return true;
  };
  // as it is now: its refusal is in the language the page shows now
  useEffect(() => { openCard.current = card; });
  useEffect(() => {
    const kept = cardNote.current;
    if (kept === null || kept.card === card?.id) return;
    cardNote.current = null;
    setNote((current) => current === kept.note ? null : current);
  }, [card?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- a card is its id
  const quickOpen = settings.showQuickReplies;
  const quickReplies = quickReplyButtons(settings);
  const [boxWidth, setBoxWidth] = useState(0);

  attachmentsRef.current = attachments;
  textRef.current = text;
  caretRef.current = caret;
  const syntax = skillSyntax(kind);
  /** the pane's `@` skills (OpenCode v2), listed with the files; a pane without them keeps the file menu alone */
  const atSkills = useMemo(() => atSkillCommands(commands), [commands]);
  const trigger = useMemo(() => activeTrigger(text, caret, { skills: syntax.skillTriggers.includes("$"), namespaced: syntax.namespaced, atSkills: atSkills.length > 0 }), [atSkills, syntax, caret, text]);
  const terminalTyped = useMemo(() => typedTerminalCommand(commands, text), [commands, text]);
  const uploading = attachments.some((attachment) => attachment.state === "uploading");
  const roomless = attachments.find((attachment) => attachment.state === "no-room");
  const previewAttachments = useMemo(
    () => attachments.filter((attachment) => attachment.previewUrl !== ""),
    [attachments],
  );
  const previewGallery = useMemo<GalleryImage[]>(
    () => previewAttachments.map((attachment) => ({
      src: attachment.previewUrl,
      name: attachment.file.name,
      file: attachment.file.name,
    })),
    [previewAttachments],
  );
  const previewIndex = previewAttachmentId === null
    ? -1
    : previewAttachments.findIndex((attachment) => attachment.id === previewAttachmentId);
  useEffect(() => {
    if (previewAttachmentId !== null && previewIndex < 0) setPreviewAttachmentId(null);
  }, [previewAttachmentId, previewIndex]);
  const agentLabel = agentDisplayLabel(agent);
  const offered = connected && answerHint === null && suggestion !== null ? suggestion : null;
  const offlineSentence = t(connectedBefore ? "Reconnecting…" : "Connecting…");
  const placeholder = !connected
    ? offlineSentence
    : viewOnly
      ? t("View only")
      : answerHint ?? offered ?? t("Message {agent}…", { agent: agentLabel });

  // A cancelled send the agent put back in its input box fills an empty box again — without
  // focus, which would raise a phone's keyboard. When it is gone, only the untouched fill is
  // cleared: text the user typed or edited over it is their own and stays.
  useEffect(() => {
    if (restored !== null) {
      if (restored === filledFrom.current || textRef.current.trim() !== "" || sending) return;
      if (holdsQuoteLine(restored)) composerDrafts.markAgentOnly(draftKey);
      const fill = boxed(restored);
      replaceText(fill, restored);
      caretRef.current = fill.length;
      setCaret(fill.length);
      filledFrom.current = restored;
      return;
    }
    if (filledFrom.current === null) return;
    if (drafted(textRef.current) === filledFrom.current) {
      replaceText("");
      caretRef.current = 0;
      setCaret(0);
    }
    filledFrom.current = null;
  }, [restored]);

  useEffect(() => {
    const request = ++fileRequest.current;
    if (trigger?.kind !== "file") {
      setFiles([]);
      setFilesFailed(false);
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchPaneFiles(paneId, trigger.query, 20)
        .then((next) => {
          if (request === fileRequest.current) { setFiles(next); setFilesFailed(false); }
        })
        .catch(() => {
          if (request === fileRequest.current) { setFiles([]); setFilesFailed(true); }
        });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [paneId, trigger?.kind, trigger?.query]);

  const searchKey = trigger === null ? null : `${trigger.kind}:${trigger.prefix ?? ""}:${trigger.query}`;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const release of [...openClaims.current]) release();
      uploadQueue.current = [];
      waitingMentions.current = [];
      forgetErased();
      for (const url of attachmentPreviews.current.values()) URL.revokeObjectURL(url);
      attachmentPreviews.current.clear();
    };
  }, [forgetErased]);

  // The app's faces swap in after the first paint (fonts/fonts.css, font-display: swap) and are
  // not as wide as the fallback they replace. No box changes size for that, so nothing else
  // would measure again: each face's arrival (lib/fontFaces.ts) renders the composer once more, which sizes the message
  // box (below) and fits the model label (fitStatus) with the face that is drawn.
  const facesLoaded = useFacesArrived();

  const sizeTextarea = useCallback(() => {
    const element = textareaRef.current;
    const measurement = measurementRef.current;
    if (!element || !measurement) return;
    // Measuring the live field at auto height enlarges the transcript and clamps its scroll.
    element.style.height = `${measurement.scrollHeight}px`;
  }, []);

  // A keystroke burst coalesces into one measure per frame: the first character schedules the
  // frame, the rest leave it pending, and the callback clears its own id so the next burst re-arms.
  const sizeFrame = useRef(0);
  useLayoutEffect(() => {
    if (sizeFrame.current !== 0) return;
    sizeFrame.current = requestAnimationFrame(() => {
      sizeFrame.current = 0;
      sizeTextarea();
    });
  }, [sizeTextarea, text]);
  useEffect(() => () => cancelAnimationFrame(sizeFrame.current), []);

  // Rare events (the placeholder showing or hiding, a box width change, a face arriving) resize in
  // the same layout pass: a synchronous measure costs nothing there and avoids a frame of
  // visibly-wrong height. It also drops any pending coalesced frame, which would only re-measure.
  useLayoutEffect(() => {
    cancelAnimationFrame(sizeFrame.current);
    sizeFrame.current = 0;
    sizeTextarea();
  }, [sizeTextarea, text.length === 0 ? placeholder : null, boxWidth, facesLoaded]);

  useEffect(() => {
    const frame = requestAnimationFrame(sizeTextarea);
    return () => cancelAnimationFrame(frame);
  }, [sizeTextarea, settings.chatFontSize, settings.chatFontFamily, settings.uiFontFamily, resolvedLanguage, settings.density]);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setBoxWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const fitStatus = useCallback((): void => {
    const status = statusRef.current;
    if (!status) return;
    // Fitting temporarily exposes hidden labels and unwraps hints. Keep those measurement
    // layouts from moving the focused textarea before the final attributes are restored.
    const surface = surfaceRef.current;
    const rows = surface?.style.gridTemplateRows ?? "";
    if (surface) surface.style.gridTemplateRows = getComputedStyle(surface).gridTemplateRows;
    try {
      status.removeAttribute("data-model");
      status.removeAttribute("data-hint-alone");
      status.removeAttribute("data-meta-empty");
      surface?.removeAttribute("data-step-out");
      const clipped = (selector: string): boolean => {
        const item = status.querySelector<HTMLElement>(selector);
        return item !== null && item.scrollWidth > item.clientWidth;
      };
      // the model's name and the plan mode icon stand whole: while the row cuts the name or pushes the icon out, the rest
      // gives way one step at a time. The level first, then the plan chip's step, its background part and its counts,
      // then the pill's own room (the agent's mark, the gaps); only a name too long for the row alone wraps
      const mode = status.querySelector<HTMLElement>(".composer-mode");
      const short = (): boolean => clipped(".composer-model")
        || (mode !== null && mode.getBoundingClientRect().left < status.getBoundingClientRect().left - 0.5);
      if (composerModelDraw({ modelClipped: clipped(".composer-model"), effortClipped: clipped(".composer-reasoning") }) === "no-effort") {
        status.setAttribute("data-model", "no-effort");
      }
      // the chip gives way only where it shares the row: beside a sentence on a line of its own it takes no room from the name
      const toggle = surface?.querySelector<HTMLElement>(".bg-tasks-toggle")?.getBoundingClientRect();
      const row = status.getBoundingClientRect();
      const chipBeside = toggle !== undefined && toggle.width > 0 && toggle.top < row.bottom && toggle.bottom > row.top;
      const chip: string[] = [];
      for (const part of ["step", "tasks", "counts"] as const) {
        if (!surface || !chipBeside || !short()) break;
        chip.push(part);
        surface.setAttribute("data-step-out", chip.join(" "));
      }
      for (const draw of ["tight", "wrap"] as const) {
        if (!short()) break;
        status.setAttribute("data-model", draw);
      }
      const hint = hintRef.current;
      if (!hint) return;
      const meta = status.querySelector<HTMLElement>(".composer-status-meta")?.getBoundingClientRect();
      if (!meta || meta.width <= 1) status.setAttribute("data-meta-empty", "");
      const line = hint.getBoundingClientRect();
      const beside = meta !== undefined && meta.width > 1 && meta.bottom > line.top && meta.top < line.top + line.height / 2 && meta.right <= line.left + 1;
      if (!beside) status.setAttribute("data-hint-alone", "");
    } finally {
      if (surface) surface.style.gridTemplateRows = rows;
    }
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(fitStatus);
    return () => cancelAnimationFrame(frame);
  }, [fitStatus, settings.uiFontSize, settings.uiFontFamily,
    settings.chatFontSize, settings.chatFontFamily, settings.density]);

  // A resize fits the row on the next frame: marking it inside the observer's own callback can
  // change the card's height there, which the browser reports as a ResizeObserver loop. The status
  // column is watched too: a control beside it (Send for Stop, the mic) narrows it in a card of the
  // same width, and the name it holds is never cut
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    const status = statusRef.current;
    if (!surface) return;
    let frame = 0;
    let width = Math.round(surface.getBoundingClientRect().width);
    let statusWidth = Math.round(status?.getBoundingClientRect().width ?? 0);
    setCardWidth(width);
    const observer = new ResizeObserver(() => {
      const next = Math.round(surface.getBoundingClientRect().width);
      const nextStatus = Math.round(status?.getBoundingClientRect().width ?? 0);
      if (next === width && nextStatus === statusWidth) return;
      statusWidth = nextStatus;
      if (next !== width) {
        width = next;
        setCardWidth(width);
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fitStatus);
    });
    observer.observe(surface);
    if (status) observer.observe(status);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, []);

  const triggerCommands = useMemo(() => (trigger?.kind === "slash" ? commandsForTrigger(commands, kind, trigger) : []), [kind, commands, trigger]);
  const filteredCommands = useMemo(
    () => (trigger?.kind === "slash"
      ? rankSlashCommands(triggerCommands, trigger.query, slashUsage, trigger.start > 0 && text[trigger.start - 1] !== "\n")
      : []),
    [slashUsage, text, trigger, triggerCommands],
  );
  const groupedBySource = trigger?.kind === "slash" && trigger.query === "";
  const orderedCommands = useMemo(
    () => groupedBySource ? COMMAND_GROUPS.flatMap((group) => filteredCommands.filter((command) => commandGroup(command) === group)) : filteredCommands,
    [filteredCommands, groupedBySource],
  );
  const atChoices = useMemo(
    () => (trigger?.kind === "file" ? rankSlashCommands(atSkills, trigger.query, slashUsage, true) : []),
    [atSkills, slashUsage, trigger],
  );
  const choices: readonly (SlashCommand | string)[] = trigger?.kind === "slash" ? orderedCommands : [...atChoices, ...files];
  const menuOpen = !menuDismissed && trigger !== null && choices.length > 0;
  const filesFailedShown = !menuDismissed && trigger?.kind === "file" && filesFailed && files.length === 0 && !menuOpen;
  const slashUnmatched = !menuDismissed && trigger?.kind === "slash" && trigger.query !== "" && choices.length === 0 && triggerCommands.length > 0
    && !namesHiddenCommand(commands, trigger.query, trigger.prefix ?? "/");
  // clamped as the list is drawn, not by an effect after it: a Tab or Enter typed before that
  // effect's render found no row at the old index and did nothing
  const choiceIds = choices.map((choice) => typeof choice === "string" ? `file:${choice}` : `${choice.source}:${choice.name}`);
  const activeItemId = resolveComposerMenuActiveItemId({
    items: choiceIds.map((id) => ({ id })),
    highlightedItemId: searchKey === null ? null : highlightedItemId.current,
    currentSearchKey: searchKey,
    highlightedSearchKey: highlightedSearchKey.current,
  });
  const selectedIndex = activeItemId === null ? 0 : choiceIds.indexOf(activeItemId);
  if (activeItemId !== null && searchKey !== null) {
    highlightedItemId.current = activeItemId;
    highlightedSearchKey.current = searchKey;
  } else {
    highlightedItemId.current = null;
    highlightedSearchKey.current = searchKey;
  }

  const dictation = useDictation({
    mode: "chat",
    // a watch-only composer takes no dictation either: its shortcut would write into the draft
    active: active && !inert && !viewOnly,
    connected,
    phone: mobile,
    polish: settings.voicePolishChat,
    keywords: () => [...(agent ? [agentLabel] : []), ...commands.map((command) => command.name)],
    box: textareaRef,
    read: () => textRef.current,
    // a dictation that does not fit is refused whole: cutting would drop the draft after the caret
    maxLength: MAX_COMPOSER_CHARS,
    write: (value, at) => {
      if (secretUp?.()) return;
      syncPlaces(textRef.current);
      movePlaces(editBetween(placesText.current, value, { caret: at }), value);
      textRef.current = value;
      caretRef.current = at;
      setText(value);
      setCaret(at);
      requestAnimationFrame(() => {
        const element = textareaRef.current;
        if (element) element.selectionStart = element.selectionEnd = at;
      });
    },
    onNote: setNote,
  });

  const pasteCutNote = useRef<string | null>(null);

  /** `history`: the browser's undo or redo that made the edit */
  const syncTextarea = (element: HTMLTextAreaElement, history?: BoxEdit["history"]): void => {
    const { value, selectionStart, selectionEnd } = element;
    // a textarea reports CRLF and CR as LF: a draft that holds them (a pasted clipboard) is not edited by that
    if (viewOnly || value === fieldText(boxed(composerDrafts.read(draftKey).text))) return;
    // the composer still shows while the masked field is not drawn: what was typed or committed there goes nowhere
    if (secretUp?.()) { element.value = fieldText(boxed(composerDrafts.read(draftKey).text)); return; }
    barePick.current = null;
    syncPlaces(textRef.current);
    // The first actual input adopts the field's line endings. Translate the tracked ranges
    // before following the user's edit: normalizing a newline did not replace any prose.
    const raw = placesText.current;
    if (raw.includes("\r")) {
      const range = (mention: PlacedMention, text: string) => ({
        ...mention, start: fieldOffset(text, mention.start), end: fieldOffset(text, mention.end),
      });
      for (const [id, at] of places.current) places.current.set(id, fieldOffset(raw, at));
      for (const [id, mention] of placed.current) placed.current.set(id, range(mention, raw));
      for (const [id, out] of erased.current) erased.current.set(id, {
        ...out, before: fieldText(out.before), mention: range(out.mention, out.before), remains: out.remains && range(out.remains, raw),
      });
      compositionStart.current = fieldOffset(raw, compositionStart.current);
      placesText.current = fieldText(raw);
    }
    const edit = editBetween(placesText.current, value, { caret: selectionStart, selected: selection.current });
    // the labels first: an undo or redo brings back the images of the text it went to
    setText(value, { edit, history });
    movePlaces(edit, value, history !== undefined);
    selection.current = { start: selectionStart, end: selectionEnd };
    textRef.current = value;
    setCaret(selectionStart);
    setMenuDismissed(false);
    setNote((current) => typeof current === "object" && current !== null && "failure" in current ? current : pasteCutNote.current);
  };

  // the box clamps at its cap without a word: the cap is said once, as it is reached, through the
  // polite region (the status line shows it; a line that appears with its words is not announced)
  const wasFull = useRef(false);
  useEffect(() => {
    const full = composerFull(outgoing.length, MAX_COMPOSER_CHARS);
    if (full && !wasFull.current) announce(t("{max}-character limit", { max: formatChars(MAX_COMPOSER_CHARS) }));
    wasFull.current = full;
  }, [announce, t, outgoing]);

  const setTextAndCaret = useCallback((nextText: string, nextCaret: number) => {
    const limitedText = nextText.slice(0, MAX_COMPOSER_CHARS);
    const clampedCaret = Math.min(nextCaret, MAX_COMPOSER_CHARS);
    syncPlaces(textRef.current);
    const edit = editBetween(placesText.current, limitedText, { caret: clampedCaret });
    movePlaces(edit, limitedText);
    textRef.current = limitedText;
    caretRef.current = clampedCaret;
    // committed now and the caret placed in the same task: a placement deferred to the next frame
    // would land on whatever was typed or selected meanwhile, behind a key typed right after a completion
    flushSync(() => {
      setText(limitedText, { edit });
      setCaret(clampedCaret);
      setMenuDismissed(false);
    });
    const element = textareaRef.current;
    if (!element) return;
    element.selectionStart = element.selectionEnd = clampedCaret;
    if (activeRef.current) element.focus();
  }, []);

  // a forward swipe across the empty box takes the suggestion, as Tab does; a phone has no Tab.
  // Not while text is selected: the finger is dragging the selection's handles. A finger that
  // comes down anywhere else, even briefly, ends the stroke: the box never sees its events
  const swipe = useRef<((move: SwipeMove) => SwipeVerdict) | null>(null);
  const stopSwipe = useCallback(() => {
    swipe.current = null;
    document.removeEventListener("touchstart", stopSwipe, { capture: true });
  }, []);
  useEffect(() => stopSwipe, [stopSwipe]);
  const swipeable = offered !== null && text === "" && !viewOnly;
  const swipeAccept = useMemo(() => {
    const follow = (event: React.TouchEvent<HTMLTextAreaElement>, touch: React.Touch | undefined, touches: number) => {
      if (!swipe.current || !touch) return;
      const verdict = swipe.current({ x: touch.clientX, y: touch.clientY, at: event.timeStamp, touches });
      if (verdict === "pending") return;
      stopSwipe();
      if (verdict === "accept" && document.getSelection?.()?.isCollapsed !== false) acceptSuggestionRef.current();
    };
    return {
      onTouchStart: (event: React.TouchEvent<HTMLTextAreaElement>) => {
        stopSwipe();
        const touch = event.touches[0];
        if (!swipeable || event.touches.length !== 1 || !touch || document.getSelection?.()?.isCollapsed === false) return;
        swipe.current = trackAcceptSwipe({ x: touch.clientX, y: touch.clientY, at: event.timeStamp, viewportWidth: window.innerWidth,
          rtl: window.getComputedStyle?.(event.currentTarget).direction === "rtl" });
        document.addEventListener("touchstart", stopSwipe, { capture: true, passive: true });
      },
      onTouchMove: (event: React.TouchEvent<HTMLTextAreaElement>) => follow(event, event.touches[0], event.touches.length),
      // the lift can carry the stroke's last stretch
      onTouchEnd: (event: React.TouchEvent<HTMLTextAreaElement>) => {
        follow(event, event.changedTouches[0], 1);
        stopSwipe();
      },
      onTouchCancel: stopSwipe,
    };
  }, [swipeable, stopSwipe]);

  const acceptSuggestion = useCallback(() => {
    if (viewOnly || offered === null || textRef.current !== "" || composingRef.current) return;
    if (offered.length > MAX_COMPOSER_CHARS) {
      setNote(t("{max}-character limit · {count} over", { max: formatChars(MAX_COMPOSER_CHARS), count: formatChars(offered.length - MAX_COMPOSER_CHARS) }));
      return;
    }
    setTextAndCaret(offered, offered.length);
  }, [offered, setTextAndCaret, viewOnly]);
  const acceptSuggestionRef = useRef(acceptSuggestion);
  acceptSuggestionRef.current = acceptSuggestion;

  useEffect(() => onQuoted(paneStorageId(machineId, paneId), () => {
    const element = textareaRef.current;
    element?.focus({ preventScroll: true });
    const quoted = boxed(composerDrafts.read(draftKey).text);
    setTextAndCaret(quoted, quoted.length);
    if (element) element.scrollTop = element.scrollHeight;
  }), [boxed, draftKey, machineId, paneId, setTextAndCaret]);

  /** the box's selection, or the caret where the box does not hold this text yet */
  const readSelection = useCallback((): { start: number; end: number; direction?: "forward" | "backward" | "none" } => {
    const element = textareaRef.current;
    const draft = textRef.current;
    if (element?.value !== fieldText(draft)) return { start: caretRef.current, end: caretRef.current };
    return { start: draftOffset(draft, element.selectionStart), end: draftOffset(draft, element.selectionEnd), direction: element.selectionDirection };
  }, []);

  // an upload finishes while the user may be typing: its mention goes where it was pasted, picked or
  // dropped (insertMentionAt), and the caret and selection only move along with the text they sit in,
  // without taking focus; a selection that ends at the place keeps its end before the path, so typing
  // over it never deletes the path
  const insertMention = useCallback((next: { text: string; at: number; length: number }, selected: ReturnType<typeof readSelection>): void => {
    const moved = (position: number) => (position >= next.at ? position + next.length : position);
    const start = moved(selected.start);
    const end = selected.start < selected.end && selected.end === next.at ? selected.end : moved(selected.end);
    textRef.current = next.text;
    placesText.current = next.text;
    caretRef.current = start;
    const fieldStart = fieldOffset(next.text, start), fieldEnd = fieldOffset(next.text, end);
    selection.current = { start: fieldStart, end: fieldEnd };
    flushSync(() => {
      setText(next.text);
      setCaret(start);
    });
    textareaRef.current?.setSelectionRange(fieldStart, fieldEnd, selected.direction);
  }, []);

  const uploadQueue = useRef<Attachment[]>([]);
  const uploadsRunning = useRef(0);
  const barePick = useRef<string | null>(null);
  const waitingMentions = useRef<{ id: number; path: string; name: string }[]>([]);
  /** the attachments whose upload has not finished: one picked after them waits, so labels number in pick order */
  const unfinished = useRef(new Set<number>());
  const placeWaitingMentions = useCallback(() => {
    if (waitingMentions.current.length === 0) return;
    syncPlaces(textRef.current);
    // a finished upload whose draft was replaced has no place left: it is detached now, not after
    // whatever the new text waits for (a lone /command, a composition), which would hold Send meanwhile
    const placeless = waitingMentions.current.filter(({ id }) => !places.current.has(id) && !removedAttachments.current.has(id)).map(({ id }) => id);
    if (placeless.length > 0) {
      waitingMentions.current = waitingMentions.current.filter(({ id }) => !placeless.includes(id));
      takeOut(placeless);
    }
    if (composingRef.current || /^\/\S*$/u.test(textRef.current)) return;
    const waiting = waitingMentions.current.sort((a, b) => a.id - b.id);
    waitingMentions.current = [];
    const attached: string[] = [];
    for (const [index, { id, path, name }] of waiting.entries()) {
      if (removedAttachments.current.has(id)) continue;
      // the box shows an image as its label, and the message sends its path (lib/imageLabels.ts); another file goes in as its path
      const labelled = labelsUpload(machineId, path);
      // only a label waits for the uploads picked before it, so labels number in pick order; a path goes in at once
      if (labelled && [...unfinished.current].some((other) => other < id && !removedAttachments.current.has(other))) {
        waitingMentions.current.push(...waiting.slice(index));
        break;
      }
      const place = places.current.get(id);
      const n = labelled ? images.current.labels.next(drafted(textRef.current)) : 0;
      const mention = labelled ? `${imageLabel(n)} ` : imageMention(path);
      /** where this path went in, once it went in */
      let inserted: PlacedMention | undefined;
      // no place: the draft it was pasted in was written over from elsewhere (syncPlaces), and the
      // file stays attached without its path going into the new one
      if (place !== undefined) {
        const selected = readSelection();
        const text = textRef.current;
        const landing = (place: number): number => {
          let at = mentionPlace(text, place);
          if (selected.start < at && at < selected.end) {
            at = selected.start;
            while (at > 0 && /\S/u.test(text[at - 1]!)) at--;
            at = mentionPlace(text, at);
          }
          for (const other of placed.current.values()) if (other.start < at && at < other.end) at = other.start;
          if (selected.start < at && at < selected.end) {
            // The leading /command or an existing path rules out the left edge. Use the right one.
            at = selected.end;
            for (const other of placed.current.values()) if (other.start < at && at < other.end) at = other.end;
            while (/\S/u.test(text[at] ?? " ")) at++;
          }
          return at;
        };
        const next = insertMentionAt(text, mention, landing(place), drafted(text).length - text.length + imageMention(path).length - mention.length);
        // no room for the whole path: this attachment and the ones picked after it stay waiting, in
        // their order, Send stays off, and the next edit of the text tries again (the effect below);
        // a cut path would name a file that is not there, so the tile says how much to cut instead
        if (next.missing !== undefined) {
          const missing = next.missing;
          waitingMentions.current.push(...waiting.slice(index));
          setAttachments((current) => current.map((item) => (item.id === id ? { ...item, state: "no-room", missing } : item)));
          break;
        }
        // the other places move with it; one that lands at the same place (after a leading /command,
        // or at the front of a placed path it is inside) goes after it when picked after it, so a batch
        // keeps its order
        places.current.delete(id);
        orphans.current.delete(id);
        for (const [other, at] of places.current) {
          const lands = landing(at);
          places.current.set(other, lands === next.at ? lands + (other > id ? next.length : 0) : at + (at >= next.at ? next.length : 0));
        }
        const shift: TextEdit = { start: next.at, removed: 0, inserted: next.length };
        for (const [other, earlier] of placed.current) {
          const moved = followMention(earlier, shift);
          if (moved !== null) placed.current.set(other, moved);
        }
        inserted = placedMention(next, mention);
        if (labelled) images.current.labels.place(text, next.text, inserted, path, n);
        insertMention(next, selected);
        placed.current.set(id, inserted);
      }
      // no place: the draft it was picked in was replaced from elsewhere, and it goes into no other one
      if (inserted === undefined) { takeOut([id]); continue; }
      setAttachments((current) => current.map((item) => (item.id === id ? { ...item, path, state: "ready" } : item)));
      attached.push(t("{name} attached", { name }));
    }
    if (attached.length > 0) announce(attached.join(" "));
  }, [announce, drafted, insertMention, machineId, readSelection, syncPlaces, t, takeOut]);

  useEffect(() => {
    if (waitingMentions.current.length === 0) return;
    const frame = requestAnimationFrame(placeWaitingMentions);
    return () => cancelAnimationFrame(frame);
  }, [placeWaitingMentions, replacements, text]);

  useEffect(() => syncPlaces(text), [replacements, syncPlaces, text]);

  const selectCompletion = useCallback(
    (choice: SlashCommand | string, currentTrigger: ActiveTrigger) => {
      const replacement = typeof choice === "string" ? `@${choice} `
        : currentTrigger.kind === "slash" ? slashCommandReplacement(choice, kind, currentTrigger) : atSkillReplacement(choice);
      const completed = applyCompletion(text, currentTrigger, replacement);
      barePick.current = typeof choice !== "string" && currentTrigger.kind === "slash" && sendsBarePick(choice, kind) ? completed.text : null;
      setTextAndCaret(completed.text, completed.caret);
      setMenuDismissed(true);
      if (typeof choice !== "string") {
        if (currentTrigger.kind === "slash") tally(() => usageCounters.paneUse("composer_slash", machineId));
        if (terminalCommand(choice) && choice.name === "resume") onOpenHistory?.();
        const name = choice.name;
        setSlashUsage((current) => {
          const next = { ...current, [name]: (current[name] ?? 0) + 1 };
          try {
            window.localStorage.setItem(SLASH_USAGE_KEY, JSON.stringify(next));
          } catch {
          }
          return next;
        });
      }
    },
    [kind, machineId, onOpenHistory, setTextAndCaret, text],
  );

  const pumpUploads = useCallback(() => {
    while (mounted.current && uploadsRunning.current < UPLOADS_AT_ONCE && uploadQueue.current.length > 0) {
      const attachment = uploadQueue.current.shift()!;
      if (removedAttachments.current.has(attachment.id)) continue;
      uploadsRunning.current += 1;
      void normalizeComposerImageFile(attachment.file)
        .then((preview) => {
          if (!mounted.current || removedAttachments.current.has(attachment.id)) return;
          if (preview !== attachment.file && !attachmentPreviews.current.has(attachment.id)) {
            const previewUrl = URL.createObjectURL(preview);
            attachmentPreviews.current.set(attachment.id, previewUrl);
            setAttachments((current) => current.map((item) => item.id === attachment.id ? { ...item, previewUrl } : item));
          }
          // If JPEG preparation fails, it must still have the original file and type.
          return onUploadImage(preview.type === "image/jpeg" ? attachment.file : preview);
        })
        .then(
          (path) => {
            unfinished.current.delete(attachment.id);
            if (path === undefined || !mounted.current || removedAttachments.current.has(attachment.id)) return;
            waitingMentions.current.push({ id: attachment.id, path, name: attachment.file.name });
            placeWaitingMentions();
          },
          (error: unknown) => {
            if (!mounted.current || removedAttachments.current.has(attachment.id)) return;
            setAttachments((current) =>
              current.map((item) => (item.id === attachment.id ? { ...item, state: "error" } : item)),
            );
            const pastedFallback = pastedTexts.current.get(attachment.id);
            if (error instanceof AttachmentTooLargeError) {
              const message = attachment.leftOut ? `${error.message} ${attachment.leftOut}` : error.message;
              setNote(pastedFallback !== undefined ? { attachment, message, pastedFallback } : message);
              return;
            }
            const failure = uploadFailure(error);
            setNote(pastedFallback !== undefined ? { attachment, failure, pastedFallback } : { attachment, failure });
          },
        )
        .finally(() => {
          uploadsRunning.current -= 1;
          // a failed upload holds back no file picked after it
          if (unfinished.current.delete(attachment.id) && mounted.current) placeWaitingMentions();
          pumpUploads();
        });
    }
  }, [onUploadImage, placeWaitingMentions]);

  /** where a paste or pick is made: the caret or the selection's start, or where an IME composition still in progress began */
  const placeHere = useCallback(() => (composingRef.current ? compositionStart.current : readSelection().start), [readSelection]);

  /** `place`: where in the text the paste, pick or drop was made, which its paths go to */
  const uploadImages = useCallback(
    (incoming: readonly File[], place: number): readonly Attachment[] => {
      const images = incoming.slice(0, ATTACH_LIMIT);
      if (images.length === 0) return [];

      const leftOut = images.length < incoming.length
        ? t("Only the first {count} of {total} files were taken.", { count: images.length, total: incoming.length })
        : null;
      const added = images.map<Attachment>((file) => {
        const id = ++attachmentSequence;
        const previewUrl = (PREVIEW_TYPES as readonly string[]).includes(file.type) ? URL.createObjectURL(file) : "";
        if (previewUrl) attachmentPreviews.current.set(id, previewUrl);
        return {
          id,
          file,
          previewUrl,
          path: null,
          state: "uploading",
          leftOut,
        };
      });
      syncPlaces(textRef.current);
      for (const { id } of added) { places.current.set(id, place); unfinished.current.add(id); }
      setAttachments((current) => [...current, ...added]);
      setNote(leftOut);
      uploadQueue.current.push(...added);
      pumpUploads();
      return added;
    },
    [pumpUploads, syncPlaces, t],
  );

  useEffect(() => {
    if (viewOnly) return;
    return onComposerFiles(paneStorageId(machineId, paneId), (files) => {
      uploadImages(files, textRef.current.length);
    });
  }, [machineId, paneId, uploadImages, viewOnly]);

  const retryUpload = useCallback((attachment: Attachment) => {
    setNote(pastedTexts.current.get(attachment.id) ?? null);
    setAttachments((current) => current.map((item) => (item.id === attachment.id ? { ...item, state: "uploading" } : item)));
    unfinished.current.add(attachment.id);
    uploadQueue.current.push(attachment);
    pumpUploads();
  }, [pumpUploads]);

  const removeAttachment = useCallback((attachment: Attachment) => {
    syncPlaces(textRef.current);
    // only the path this upload put in, where it is now: a copy the user typed stays
    const inserted = placed.current.get(attachment.id);
    removedAttachments.current.add(attachment.id);
    places.current.delete(attachment.id);
    placed.current.delete(attachment.id);
    pastedTexts.current.delete(attachment.id);
    releasePreview(attachment.id);
    setAttachments((current) => current.filter((item) => item.id !== attachment.id));
    setNote((current) => typeof current === "object" && current !== null
      && ((("failure" in current || "message" in current) && current.attachment.id === attachment.id) || ("pastedAttachment" in current && current.pastedAttachment.id === attachment.id))
      ? null : current);
    if (inserted) {
      setText((current) => {
        const { text: next, edit } = removeMention(current, inserted, [...placed.current.values()]);
        movePlaces(edit, next);
        textRef.current = next;
        caretRef.current = Math.min(caretRef.current, next.length);
        return next;
      });
    } else {
      // removing a path that had no room leaves the text as it was, so the paths waiting behind it
      // would wait for the next edit: try them now
      placeWaitingMentions();
    }
    // its label, typed again, is text: only after the write above, which still reads the draft with it
    const path = attachmentsRef.current.find((item) => item.id === attachment.id)?.path ?? attachment.path;
    if (path !== null) images.current.labels.forget(path);
  }, [movePlaces, placeWaitingMentions, releasePreview, setText, syncPlaces]);

  /** `clearDraft`: the terminal draft a DraftRefusal named, which the user asked to clear and send over;
   * `sendAnyway`: the user saw the box a DraftRefusal showed and sends over it; `now`: Ctrl+Enter; `hold`: Alt+Enter. */
  const send = useCallback((clearDraft?: string, sendAnyway = false, now = false, hold = false): boolean => {
    if (composingRef.current) return false;
    if (viewOnly || !connected || uploading || roomless || sending || (text.trim().length === 0 && carried.length === 0)) return false;
    if (terminalTyped?.name === "resume" && onOpenHistory) { setMenuDismissed(true); onOpenHistory(); return true; }
    // `/btw <question>` asks beside the conversation and never enters it; OMP answers its own /btw in its terminal
    const side = agent !== null && kind !== "omp" ? sideQuestionOf(text) : null;
    if (side !== null) {
      if (carried.length > 0 || attachments.length > 0) { setNote(t("A side question can't carry files or comments.")); return false; }
      if (!side) { setNote(t("Write your question after /btw.")); return false; }
      sideQuestions.ask(paneStorageId(machineId, paneId), side, (question, signal, thread) => askSideQuestion(paneId, question, signal, thread),
        (thread) => { closeSideQuestion(thread).catch((error: unknown) => console.error("side question close", error)); });
      replaceText("");
      setCaret(0);
      caretRef.current = 0;
      setNote(null);
      return true;
    }
    // the pick alone, unchanged: its space only closed the menu here, and OpenCode would send `/new ` as a prompt
    const picked = carried.length === 0 && text === barePick.current && /^\/\S+ $/u.test(text);
    // the draft as saved, each image's label as its path: what the agent and the transcript read
    const draft = drafted(text);
    const message = carried.length > 0 ? messageWithComments(carried, draft) : picked ? draft.trimEnd() : draft;
    if (message.length > MAX_COMPOSER_CHARS) {
      setNote(carried.length > 0 ? t("Too long with the comments: remove a comment or shorten the message.")
        : t("{max}-character limit · {count} over", { max: formatChars(MAX_COMPOSER_CHARS), count: formatChars(message.length - MAX_COMPOSER_CHARS) }));
      return false;
    }
    const sentComments = carried;
    /** what the box showed, which the acknowledgement takes out of it; `draft` is the same text as saved */
    const sent = text;
    const sentAttachments = attachments;
    let sendId: number | undefined;
    const askedOf = openCard.current;
    const settle = (result: boolean | string | DraftRefusal): void => {
      if (result === true) {
        try {
          usageCounters.paneUse("chat_send", machineId);
          if (hold) tally(() => usageCounters.paneUse("composer_hold", machineId));
        } catch (error) { console.error("usage counts", error); }
      }
      // a send for a pane another herdr has replaced since leaves the new pane's box alone (#1608)
      // the places as they are now: the acknowledgement below is this box's own edit, and moves them
      if (result === true && mounted.current) syncPlaces(textRef.current);
      const acknowledged = result === true ? composerDrafts.settle(draftKey, draft, sendId) : null;
      if (result === true && sentComments.length > 0) replyComments.removeSent(commentsKey, sentComments);
      if (!mounted.current) return;
      if (typeof result === "string" && !showsAnswer(result, askedOf)) return;
      if (typeof result !== "boolean") setNote(result);
      if (acknowledged === null) return;
      const { text: left, edited } = acknowledged;
      // a sent image's label typed again is text
      if (!edited) images.current.labels.keepOnly(left);
      const rest = boxed(left);
      // the sent prefix left the box: the places after it move back with the rest (unless another tab
      // wrote the draft meanwhile, which syncPlaces counts as a replacement); an edited draft stays as it was
      if (composerDrafts.replacements(draftKey) !== seenReplacements.current) syncPlaces(rest);
      if (!edited) {
        const sentIds = new Set(sentAttachments.map(({ id }) => id));
        for (const id of sentIds) {
          releasePreview(id);
          places.current.delete(id);
          placed.current.delete(id);
          pastedTexts.current.delete(id);
        }
        forgetErased();
        movePlaces({ start: 0, removed: sent.length, inserted: 0 }, rest);
        setAttachments((current) => current.filter(({ id }) => !sentIds.has(id)));
      }
      setCaret(rest.length);
      textRef.current = rest;
      caretRef.current = rest.length;
      setNote(edited ? t("Sent as it was. Your changes made while it was sending stayed here and were not sent.") : null);
    };
    const ended = (): void => { composerDrafts.end(draftKey, sendId); replyComments.release(sentComments); };
    const pressedOn = drops.current;
    const claim = (): boolean => {
      if (!mounted.current || !connectedRef.current || drops.current !== pressedOn || draftKeyRef.current !== draftKey) return false;
      const waiting = new Set(replyComments.read(commentsKey).map((item) => item.id));
      if (!sentComments.every((item) => waiting.has(item.id)) || !composerDrafts.claim(draftKey, draft)) return false;
      sendId = composerDrafts.sendOf(draftKey);
      replyComments.reserve(sentComments);
      dictation.forget();
      try {
        // a message with comments goes only to an agent: a shell would read `> quote` as a redirect
        const agentOnly = sentComments.length > 0 || composerDrafts.isAgentOnly(draftKey);
        const result = now ? onSend(message, clearDraft, sendAnyway, agentOnly, true)
          : hold ? onSend(message, clearDraft, sendAnyway, agentOnly, false, true)
          : agentOnly ? onSend(message, clearDraft, sendAnyway, true) : onSend(message, clearDraft, sendAnyway);
        if (!(result instanceof Promise)) { settle(result); ended(); return true; }
        void result.then(settle).catch(() => { if (mounted.current) setNote(t("Not confirmed. Check the terminal before sending again.")); }).finally(ended);
      } catch {
        ended();
        if (mounted.current) setNote(t("Not confirmed. Check the terminal before sending again."));
      }
      return true;
    };
    onClaim?.(1);
    const release = (): void => {
      if (!openClaims.current.delete(release)) return;
      onClaim?.(-1);
    };
    openClaims.current.add(release);
    return underSendLock(draftKey, () => {
      try { return claim(); } finally { release(); }
    });
  }, [agent, askSideQuestion, attachments, boxed, closeSideQuestion, carried, commentsKey, connected, dictation.forget, draftKey, drafted, forgetErased, kind, machineId, movePlaces, onClaim, onOpenHistory, onSend, paneId, releasePreview, replaceText, roomless, sending, syncPlaces, t, terminalTyped, text, uploading, viewOnly]);
  /** a side question's answer put in the box, quoted, after what is there: the person sends it, or not */
  const addToMessage = useCallback((quoted: string) => {
    const current = textRef.current.trimEnd();
    const next = current ? `${current}\n\n${quoted}` : quoted;
    // never cut: a side conversation that does not fit whole leaves the box as it was
    if (next.length > MAX_COMPOSER_CHARS) { setNote(t("The side conversation does not fit in the box")); return; }
    setTextAndCaret(next, next.length);
    // quoted lines go to an agent only: a shell would read `> quote` as a redirect
    composerDrafts.markAgentOnly(draftKey);
    textareaRef.current?.focus({ preventScroll: true });
  }, [draftKey, setTextAndCaret, t]);
  const sendRef = useRef(send);
  sendRef.current = send;
  const connectedRef = useRef(connected);
  connectedRef.current = connected;

  // A Send tapped while the keyboard still composes the last word (Gboard composes every word,
  // CJK IMEs an open syllable) finishes that word and sends once it commits. The button keeps
  // focus (above), so nothing in the tap commits the word: a blur does (Chrome ends the
  // composition on a focus change and fires compositionend at once), and the refocus inside the
  // same gesture keeps the keyboard up. A keyboard that still does not commit by the tap's
  // deadline gets the tap withdrawn with a note, so a later commit never sends on its own.
  const commitWait = useRef<{ timer: ReturnType<typeof setTimeout> | null; deadline: number } | null>(null);
  const clearCommitWait = useCallback(() => {
    if (commitWait.current?.timer != null) clearTimeout(commitWait.current.timer);
    commitWait.current = null;
  }, []);
  useEffect(() => clearCommitWait, [clearCommitWait]);
  // a drop withdraws the tap: a quick reconnect inside the wait must not send it after all
  useEffect(() => {
    if (connected || commitWait.current === null) return;
    clearCommitWait();
    setNote(t("Not sent: the terminal is disconnected."));
  }, [clearCommitWait, connected, t]);
  const awaitCommit = useCallback((current: { timer: ReturnType<typeof setTimeout> | null; deadline: number }) => {
    if (current.timer !== null) clearTimeout(current.timer);
    current.timer = null;
    const left = current.deadline - Date.now();
    if (left <= 0) { commitWait.current = null; setNote(t("Finish the word, then send.")); return; }
    setNote(t("Finishing the word…"));
    current.timer = setTimeout(() => {
      if (commitWait.current !== current) return;
      commitWait.current = null;
      setNote(t("Finish the word, then send."));
    }, left);
  }, [t]);
  const sendTapped = useCallback(() => {
    // only a tap on a live connection waits for the commit: the wait ends with that connection
    if (!composingRef.current || !connected) { clearCommitWait(); send(); return; }
    clearCommitWait();
    const tapped = { timer: null, deadline: Date.now() + COMMIT_WAIT_MS };
    commitWait.current = tapped;
    const element = textareaRef.current;
    if (element !== null && document.activeElement === element) {
      element.blur();
      element.focus({ preventScroll: true });
    }
    // committed inside the tap (Chrome, Gboard): compositionend already queued the send, no note
    if (composingRef.current && commitWait.current === tapped) awaitCommit(tapped);
  }, [awaitCommit, clearCommitWait, connected, send]);
  const sendCommitted = useCallback(() => {
    const current = commitWait.current;
    if (current === null) return;
    if (composingRef.current) { awaitCommit(current); return; }
    clearCommitWait();
    setNote(null);
    if (!sendRef.current() && textRef.current.trim().length > 0) {
      setNote(connectedRef.current ? t("Not sent. Send it again.") : t("Not sent: the terminal is disconnected."));
    }
  }, [awaitCommit, clearCommitWait, t]);

  const sendBeside = useCallback((deliver: () => ReturnType<typeof onSend>, draft?: string) => {
    if (!connected || sending) return;
    if (draft === undefined) setNote(null);
    const askedOf = openCard.current;
    const settle = (result: boolean | string | DraftRefusal): void => {
      if (!mounted.current) return;
      if (draft !== undefined) { if (result === true) setNote(null); else if (result !== false) setNote(draftSendNote(result, draft)); return; }
      if (typeof result === "string" && !showsAnswer(result, askedOf)) return;
      if (typeof result !== "boolean") setNote(typeof result === "string" ? result : "plain" in result && result.plain === true ? result.note : submitNote("input_draft", result.note));
    };
    const unconfirmed = (): void => {
      const note = t("Not confirmed. Check the terminal before sending again.");
      if (mounted.current) setNote(draft === undefined ? note : draftSendNote(note, draft));
    };
    const pressedOn = drops.current;
    underSendLock(draftKey, () => {
      if (!mounted.current || !connectedRef.current || drops.current !== pressedOn || draftKeyRef.current !== draftKey) return;
      if (!composerDrafts.begin(draftKey)) return;
      const sendId = composerDrafts.sendOf(draftKey);
      try {
        const result = deliver();
        if (!(result instanceof Promise)) { settle(result); composerDrafts.end(draftKey, sendId); return; }
        void result.then(settle).catch(unconfirmed).finally(() => composerDrafts.end(draftKey, sendId));
      } catch {
        composerDrafts.end(draftKey, sendId);
        unconfirmed();
      }
    });
  }, [connected, draftKey, sending]);
  const sendQuick = useCallback((reply: string) => sendBeside(() => onSend(reply)), [onSend, sendBeside]);
  const sendDraft = useCallback((draft: string) => sendBeside(() => onSend(draft, draft), draft), [onSend, sendBeside]);

  /**
   * Paste and send (#2493): this device's clipboard is read on the press, never the PC's, and its text goes into the
   * empty box and out through Send, so it is queued, refused or kept exactly as a typed message would be. A read that
   * answers after the pane, the connection or the box changed sends nothing; nothing is cut to fit or retried.
   */
  const [pasteReading, setPasteReading] = useState(false);
  const pasteReadingRef = useRef(false);
  /** each change of the box's text: a read that answers after any edit (typed and cleared too) sends nothing */
  const textEdits = useRef({ text, count: 0 });
  if (textEdits.current.text !== text) textEdits.current = { text, count: textEdits.current.count + 1 };
  const pasted = useRef<{ key: string; text: string } | null>(null);
  useEffect(() => {
    const waiting = pasted.current;
    if (waiting === null) return;
    pasted.current = null;
    if (waiting.key === draftKey && waiting.text === saved) send();
  }, [draftKey, saved, send]);
  /**
   * Puts `message` into the empty box of `key` and sends it through Send, as Paste and send and the Close tab
   * button do; false when the box holds a draft, also one another tab stored and this one has not heard of yet.
   */
  const fillAndSend = useCallback((key: string, message: string): boolean => {
    composerDrafts.refresh(key);
    const stored = composerDrafts.read(key);
    if (stored.text !== "" || stored.sending) return false;
    textRef.current = message;
    caretRef.current = message.length;
    pasted.current = { key, text: message };
    composerDrafts.set(key, message, "replace");
    setCaret(message.length);
    return true;
  }, []);
  const pasteAndSend = useCallback(() => {
    if (pasteReadingRef.current || composingRef.current) return;
    if (!connected || sending || textRef.current !== "" || attachmentsRef.current.length > 0) return;
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (typeof clipboard?.readText !== "function") { setNote(t("Paste is not available here. Use the keyboard's own paste in the message box.")); return; }
    const key = draftKey;
    const pressedOn = drops.current;
    const editsAt = textEdits.current.count;
    const here = (): boolean => mounted.current && draftKeyRef.current === key;
    pasteReadingRef.current = true;
    setPasteReading(true);
    setNote(null);
    clipboard.readText().then((clip) => {
      if (!here()) return;
      if (clip.trim().length === 0) { setNote(t("Nothing to paste: the clipboard is empty.")); return; }
      if (clip.length > MAX_COMPOSER_CHARS) { setNote(t("The clipboard holds more than a message's {max} characters. Nothing was sent.", { max: formatChars(MAX_COMPOSER_CHARS) })); return; }
      if (!connectedRef.current || drops.current !== pressedOn || composingRef.current || textRef.current !== ""
        || textEdits.current.count !== editsAt || attachmentsRef.current.length > 0 || secretUp?.()) return;
      fillAndSend(key, clip);
    }, () => {
      if (here()) setNote(t("The clipboard could not be read. Use the keyboard's own paste in the message box."));
    }).finally(() => {
      pasteReadingRef.current = false;
      if (mounted.current) setPasteReading(false);
    });
  }, [connected, draftKey, fillAndSend, secretUp, sending, t]);

  /** the Close tab button's send: only into the empty box, as a typed message, while nothing else is under way */
  const sendCloseTab = useCallback((message: string): boolean => {
    if (!connected || sending || secretUp?.() || composingRef.current || textRef.current !== "" || attachmentsRef.current.length > 0) return false;
    return fillAndSend(draftKey, message);
  }, [connected, draftKey, fillAndSend, secretUp, sending]);
  const closeCommand = useMemo(() => closeTabCommand(commands, settings.composerCloseSkill), [commands, settings.composerCloseSkill]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      // an IME keeps its keys; WebKit can send the committing Enter after compositionend, as key code 229
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      if (menuOpen && trigger) {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const direction = event.key === "ArrowDown" ? 1 : -1;
          const nextIndex = (selectedIndex + direction + choices.length) % choices.length;
          redrawMenu((count) => count + 1);
          highlightedItemId.current = choiceIds[nextIndex] ?? null;
          highlightedSearchKey.current = searchKey;
          return;
        }
        // AltGr (Ctrl+Alt on Windows) or Cmd+Option with Enter picks nothing: the box keeps the key, as it sends nothing (#3460)
        const altModEnter = event.key === "Enter" && event.altKey && (event.ctrlKey || event.metaKey);
        if ((event.key === "Enter" && !altModEnter) || (event.key === "Tab" && !event.shiftKey)) {
          event.preventDefault();
          const choice = choices[selectedIndex];
          if (choice !== undefined) selectCompletion(choice, trigger);
          return;
        }
        if (event.key === "Tab" && event.shiftKey) {
          setMenuDismissed(true);
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          setMenuDismissed(true);
          return;
        }
      }
      if (event.key === "Escape" && trigger && !menuDismissed) {
        setMenuDismissed(true);
        return;
      }
      if (event.key === "Escape" && connected && agentStatus === "working" && (textRef.current.trim().length > 0 || carried.length > 0)) {
        event.preventDefault();
        onAbort();
        return;
      }
      if (event.key === "Tab" && !event.shiftKey && offered !== null && textRef.current === "") {
        event.preventDefault();
        acceptSuggestion();
        return;
      }
      const altEnter = event.key === "Enter" && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      const hold = altEnter && !mobile && holdShortcutEnabled;
      const shouldSend = !altEnter && event.key === "Enter" && (enterSends
        ? !event.shiftKey && !event.metaKey && !event.ctrlKey
        // not with Alt: Windows reports AltGr as Ctrl+Alt, and Cmd+Option is no send either (#3460)
        : (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey);
      if (waitingAnswer !== null && textRef.current === "") {
        if (event.key === "Escape") {
          event.preventDefault();
          waitingAnswer.cancel();
          return;
        }
        if (shouldSend) {
          event.preventDefault();
          if (!event.repeat) sendBeside(waitingAnswer.confirm);
          return;
        }
      }
      // Claude Code's own key for this during a turn: Ctrl+Enter sends now. Not Cmd on a Mac, and only while
      // Enter sends: with it off, Mod+Enter is the plain send (#2596)
      const sendNow = enterSends && event.key === "Enter" && event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
      if (!shouldSend && !sendNow && !hold) return;
      event.preventDefault();
      send(undefined, false, sendNow, hold);
    },
    [acceptSuggestion, agentStatus, carried.length, choices, connected, holdShortcutEnabled, menuDismissed, menuOpen, mobile, offered, onAbort, selectCompletion, selectedIndex, send, sendBeside, setTextAndCaret, enterSends, trigger, waitingAnswer],
  );

  const pasteAttachmentAsText = useCallback((entry: PastedAttachmentNote) => {
    syncPlaces(textRef.current);
    const placedNow = placed.current.get(entry.pastedAttachment.id);
    const pendingPlace = places.current.get(entry.pastedAttachment.id);
    const insertAt = placedNow === undefined ? pendingPlace ?? entry.place
      : removeMention(textRef.current, placedNow, [...placed.current.values()]).edit.start;
    removeAttachment(entry.pastedAttachment);
    const current = textRef.current;
    const at = Math.min(Math.max(0, insertAt), current.length);
    const budget = Math.max(0, MAX_COMPOSER_CHARS - drafted(current).length);
    const over = Math.max(0, entry.text.length - budget);
    const chunk = entry.text.slice(0, budget);
    const next = current.slice(0, at) + chunk + current.slice(at);
    setTextAndCaret(next, at + chunk.length);
    if (over > 0) {
      setNote(t("{count} characters of the paste did not fit: a message holds {max}.", { count: formatChars(over), max: formatChars(MAX_COMPOSER_CHARS) }));
    } else {
      setNote(null);
    }
    textareaRef.current?.focus();
  }, [drafted, removeAttachment, setTextAndCaret, syncPlaces, t]);

  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const box = event.currentTarget;
      const images = Array.from(event.clipboardData.items)
        .filter((item) => item.kind === "file")
        .map((item) => item.getAsFile())
        .filter((file): file is File => file !== null);
      if (images.length > 0) {
        event.preventDefault();
        void uploadImages(images, placeHere());
        return;
      }
      const pasted = event.clipboardData.getData("text");
      if (settings.composerAttachLongPaste && !viewOnly && !secretUp?.() && shouldAttachLongPaste(pasted)) {
        event.preventDefault();
        const selected = readSelection();
        const start = composingRef.current ? compositionStart.current : selected.start;
        const end = composingRef.current ? start : selected.end;
        if (end > start) {
          const current = textRef.current;
          setTextAndCaret(current.slice(0, start) + current.slice(end), start);
        }
        const file = createPastedTextFile(pasted, ++pastedTextCount.current);
        const [attached] = uploadImages([file], start);
        if (attached) {
          const entry: PastedAttachmentNote = {
            pastedAttachment: attached,
            text: pasted,
            place: start,
            lines: countPasteLines(pasted),
            chars: pasted.length,
          };
          pastedTexts.current.set(attached.id, entry);
          setNote(entry);
        }
        return;
      }
      const over = pasteOverflow(box.value, box.selectionStart, box.selectionEnd, pasted, MAX_COMPOSER_CHARS);
      if (over > 0) {
        // the box cuts the paste itself; the change event it fires would clear a note, so this one is kept for it
        const cut = t("{count} characters of the paste did not fit: a message holds {max}.", { count: formatChars(over), max: formatChars(MAX_COMPOSER_CHARS) });
        pasteCutNote.current = cut;
        setNote(cut);
        setTimeout(() => { pasteCutNote.current = null; }, 0);
      }
    },
    [placeHere, readSelection, secretUp, setTextAndCaret, settings.composerAttachLongPaste, t, uploadImages, viewOnly],
  );

  const onDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragging(false);
      // a drop names no place in the text: its paths go to the start, and follow the edits made meanwhile as a paste's do
      void uploadImages(Array.from(event.dataTransfer.files), 0);
    },
    [uploadImages],
  );

  const isWorking = agentStatus === "working";
  const shownStatus = paneStatus({ agent_status: agentStatus, ...(backgroundWait ? { background_wait: true as const } : {}) });
  const statusCompact = composerStatusCompact(cardWidth);
  const sendShown = sending || carried.length > 0 || composerSendShown({ working: isWorking, text });
  useShownCount("composer", true, machineId);
  useShownCount("composer_stop", !sendShown, machineId);
  useShownCount("composer_voice", dictation.shown, machineId);
  useShownCount("composer_paste_send", settings.composerPasteSend && !viewOnly, machineId);
  useShownCount("composer_quick_reply", quickOpen && quickReplies.length > 0, machineId);
  useShownCount("composer_suggestion", settings.suggestionChip && offered !== null && text === "", machineId);
  const dictating = dictation.voice.state === "starting" || dictation.voice.state === "recording";
  useEffect(() => { if (dictating) tally(() => usageCounters.paneUse("composer_voice", machineId)); }, [dictating, machineId]);
  const hint = composerStatusHint({ uploading, connected, text: outgoing, noRoom: roomless !== undefined });
  const paneModel = usePaneModel(paneId, agent, metadata, !viewOnly && agent !== null, agentStatus);
  const { model: shownModel, effort: shownEffort } = paneModel.shown;
  const listedModel = paneModel.state?.models.find((choice) => choice.id === shownModel);
  const model = !shownModel ? null : listedModel ? { text: listedModel.label, named: listedModel.label !== shownModel } : reportedModelName(shownModel, paneModel.state?.models ?? []);
  // a pane whose agent names nothing yet still shows the pill where there is something to say of its model (a read that
  // failed, or why it is picked in its terminal) or something to pick (its agent listed choices)
  const modelShown = Boolean(shownModel || shownEffort || paneModel.trouble || paneModel.state);
  const { usageActiveLimit, usageDetail, usageCaption, usageRecorded, usageAccessible } = useMemo(() => {
    const now = usageNow;
    const activeLimit = usageWindows.find((window) => !startedOver(window, now));
    const detail = usageWindows.map((window) => {
      const reset = formatResetIn(window.resets_at, now);
      if (startedOver(window, now)) return `${windowLabel(window)} — · ${resetSinceReadText()}`;
      return `${windowLabel(window)} ${meterText(window, settings.usageCount)}${reset ? ` · ${t("Resets in {time}", { time: reset })}` : ""}`;
    }).join("\n");
    const caption = activeLimit === undefined ? "" : `${activeLimit.kind === "session" ? "5h" : windowLabel(activeLimit)} ${formatPercent(meterPercent(activeLimit, settings.usageCount))}`;
    const recorded = usage === undefined ? null : recordedNote(usage, now);
    const accessible = usage === undefined ? "" : `${t("Subscription usage")}: ${usageName(usage)}, ${recorded ? `${recorded.join(", ")}, ` : ""}${detail.replaceAll("\n", ", ")}`;
    return { usageActiveLimit: activeLimit, usageDetail: detail, usageCaption: caption, usageRecorded: recorded, usageAccessible: accessible };
  }, [usageWindows, usage, usageNow, settings.usageCount, resolvedLanguage, t]);
  const hintText = hint === null ? null
    : hint === "no-room" ? t("{max}-character limit · {count} over", { max: formatChars(MAX_COMPOSER_CHARS), count: formatChars(roomless?.missing ?? 0) })
    : hint === "near-limit" ? composerFull(outgoing.length, MAX_COMPOSER_CHARS) ? t("{max}-character limit", { max: formatChars(MAX_COMPOSER_CHARS) }) : t("{count} characters left", { count: MAX_COMPOSER_CHARS - outgoing.length })
    : hint === "uploading" ? t("Uploading file…") : offlineSentence;
  const failed = note !== null && typeof note === "object" && "failure" in note ? note : null;
  const pastedNote = note !== null && typeof note === "object" && "pastedAttachment" in note ? note : null;
  const pastedTile = pastedNote === null ? undefined : attachments.find(({ id }) => id === pastedNote.pastedAttachment.id);
  const pastedFallback = failed?.pastedFallback;
  const failedReason = failed === null ? null : failureReason(failed.failure);
  const shownDetail = failed === null ? null
    : failed.failure.cause !== null || (failed.failure.detail !== null && failedReason !== failed.failure.detail)
      ? failed.failure.detail
      : null;
  const noteLine = note === null ? null : typeof note === "string" ? note : "failure" in note
    ? [failedReason === null ? t("{name} could not be attached", { name: note.attachment.file.name }) : t("{name} could not be attached: {reason}", { name: note.attachment.file.name, reason: failedReason }), note.attachment.leftOut].filter((part) => part !== null).join(" ")
    : "message" in note ? note.message
    : "pastedAttachment" in note
      ? pastedTile === undefined ? null
        : pastedTile.state === "uploading" ? t("Uploading file…")
        : note.lines === 1
          ? t("Attached 1 line ({chars} chars) as {name}.", { chars: formatChars(note.chars), name: pastedTile.file.name })
          : t("Attached {lines} lines ({chars} chars) as {name}.", { lines: formatChars(note.lines), chars: formatChars(note.chars), name: pastedTile.file.name })
    : note.note;
  useLayoutEffect(fitStatus, [fitStatus, agent, shownModel, shownEffort, paneModel.state !== null, metadata?.permission_mode,
    metadata?.context?.window, mobile, usageCaption, usage?.problem, hintText, dictation.shown, backgroundTasks,
    plan?.done, plan?.total, plan?.current, statusCompact, facesLoaded, t]);
  const menuId = `composer-menu-${paneId}`;
  const menuClose = (
    <button type="button" className="composer-menu-close" aria-label={t("Close suggestions")} title={t("Close suggestions")}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => { setMenuDismissed(true); if (event.detail === 0) textareaRef.current?.focus({ preventScroll: true }); }}>
      <X aria-hidden="true" />
    </button>
  );
  // the arrow keys move the selection, not the focus (it stays in the box), so the browser does not scroll to it
  useEffect(() => {
    if (menuOpen) document.getElementById(`${menuId}-${selectedIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [menuOpen, menuId, selectedIndex, choices]);

  const modelInner = (
    <>
      {/* a name where one is known for certain, or the agent lists the model by one (reportedModelName); any other id is drawn as received, in the identifier face */}
      <span className={`composer-model${model ? model.named ? "" : " is-id" : " is-none"}`} title={shownModel ?? t("Model not available")}>{model?.text ?? t("Model —")}</span>
      {/* behind a name the id as received is still read; a touch cannot reach the title */}
      {model?.named && <span className="composer-model-id visually-hidden">{shownModel}</span>}
      {/* no level recorded: nothing is drawn for it, no dot and no dash; the sentence is still read */}
      <span className={`composer-reasoning${shownEffort ? "" : " visually-hidden"}`} title={shownEffort ? t("Reasoning effort: {effort}", { effort: shownEffort }) : t("Reasoning effort not available")}>
        <span className="composer-reasoning-full visually-hidden">{t("Reasoning {effort}", { effort: shownEffort ?? "—" })}</span>
        {shownEffort && <>
          <span className="composer-reasoning-dot" aria-hidden="true">·</span>
          <span className="composer-reasoning-short" aria-hidden="true">{shownEffort}</span>
        </>}
      </span>
    </>
  );

  return (
    <div className={`composer${notices ? " has-notices" : ""}`} role="group" aria-label={t("Message composer")} data-dictating={dictation.voice.state !== "idle" ? "" : undefined} inert={inert || undefined}>
      {greeting}
      {notices}
      {/* no Tab key on a phone: the suggestion can be a chip there that fills the box, when Settings asks for it; a tap
          on the grey words in the box only focuses it, so the tap that starts the user's own reply never takes it */}
      {settings.suggestionChip && offered !== null && text === "" && (
        <div className="composer-quick composer-suggestion-row">
          <button type="button" className="composer-quick-reply composer-suggestion" title={t("Use the suggestion")} onClick={() => { tally(() => usageCounters.paneUse("composer_suggestion", machineId)); acceptSuggestion(); }}>
            <span aria-hidden="true">↹ </span>{offered}
          </button>
        </div>
      )}

      {quickOpen && quickReplies.length > 0 && (
        <div className="composer-quick" role="group" aria-label={t("Quick replies")}>
          {quickReplies.map((reply, index) => (
            <button
              key={`${index}:${reply}`}
              type="button"
              className="composer-quick-reply"
              title={t("Send “{reply}”", { reply })}
              disabled={viewOnly || !connected || sending}
              onClick={() => { tally(() => usageCounters.paneUse("composer_quick_reply", machineId)); sendQuick(reply); }}
            >
              {reply}
            </button>
          ))}
        </div>
      )}

      <ReplyCommentsChip comments={comments} storageKey={commentsKey} waiting={commentsHeld} />

      {/* why the message in the box did not go: on the box's top edge, read with it, its one way on beside it */}
      {note !== null && noteLine !== null && (
        <div className={`composer-note${pastedNote !== null ? " is-info" : ""}`} role={pastedNote !== null ? "status" : "alert"}>
          {pastedNote !== null ? <FileText className="composer-note-icon" aria-hidden="true" /> : <TriangleAlert className="composer-note-icon" aria-hidden="true" />}
          <div className="composer-note-text">
            {noteLine}
            {failed !== null && (failed.failure.advice !== null || shownDetail !== null) && <details className="composer-note-details">
              <summary>{t("Details")}</summary>
              {failed.failure.advice !== null && <p>{failed.failure.advice}</p>}
              {shownDetail !== null && <code>{shownDetail}</code>}
            </details>}
          </div>
          {/* the draft named above, never what has replaced it since: the server checks; a box it could
              not tell empty, sent over only in the same Claude terminal the refusal was for */}
          {typeof note === "object" && ("failure" in note
            ? (offersRetry(note.failure) || pastedFallback !== undefined) && <div className="composer-note-actions">
              {offersRetry(note.failure) && <button type="button" className="composer-note-action" disabled={!connected} onClick={() => retryUpload(note.attachment)}>{t("Try again")}</button>}
              {pastedFallback !== undefined && <button type="button" className="composer-note-action" onClick={() => pasteAttachmentAsText(pastedFallback)}>{t("Paste as text")}</button>}
            </div>
            : "message" in note
              ? <button type="button" className="composer-note-action" onClick={() => pasteAttachmentAsText(note.pastedFallback)}>{t("Paste as text")}</button>
            : "pastedAttachment" in note
              ? <button type="button" className="composer-note-action" onClick={() => pasteAttachmentAsText(note)}>{t("Paste as text")}</button>
            : <div className="composer-note-actions">
              {"draft" in note && <button type="button" className="composer-note-action" disabled={!connected || sending} onClick={() => sendDraft(note.draft)}>{t("Send it")}</button>}
              <button type="button" className="composer-note-action" disabled={!connected || uploading || roomless !== undefined || sending || (text.trim().length === 0 && carried.length === 0)}
                onClick={() => "draft" in note ? send(note.draft) : send(undefined, true)}>{"draft" in note ? t("Clear it and send") : t("Send anyway")}</button>
            </div>)}
        </div>
      )}

      <SideQuestions paneId={paneId} readOnly={viewOnly} onAddToMessage={addToMessage} />

      <div
        ref={surfaceRef}
        className={`composer-surface${dragging ? " is-dragging" : ""}`}
        data-compact={statusCompact ? "" : undefined}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={onDrop}
      >
        {menuOpen && trigger && (
          <div className="menu composer-menu">
            {menuClose}
            <div id={menuId} className="composer-menu-list" role="listbox" aria-label={t(trigger.kind === "slash" ? "Slash commands" : atSkills.length > 0 ? "Skills and files" : "Files")}>
            {(() => {
                const groupLabel = (group: ReturnType<typeof commandGroup>): string => {
                  switch (group) {
                    case "skill-user": return t("Your skills");
                    case "skill-project": return t("Project skills");
                    case "skill-bundled": return t("Built-in skills");
                    case "skill-plugin": return t("Plugin skills");
                    case "terminal": return t("Terminal commands");
                    default: return t(SOURCE_LABEL[group]);
                  }
                };
                const ownerLabel = (origin: NonNullable<SlashCommand["origin"]>): string => {
                  switch (origin) {
                    case "user": return t("Your skill");
                    case "project": return t("Project skill");
                    case "bundled": return t("Built-in skill");
                    case "plugin": return t("Plugin skill");
                  }
                };
                const row = (command: SlashCommand, index: number, prefix: string, withSource: boolean) => {
                  const description = briefDescription(command.description);
                  const owner = command.origin === undefined ? null : ownerLabel(command.origin);
                  const Owner = command.origin === undefined ? null : ORIGIN_ICON[command.origin];
                  return (
                    <button
                      id={`${menuId}-${index}`}
                      key={`${command.source}:${command.name}`}
                      type="button"
                      className="menu-item"
                      role="option"
                      aria-selected={index === selectedIndex}
                      data-origin={command.origin}
                      data-terminal={terminalCommand(command) ? "" : undefined}
                      title={command.description.trim() !== "" ? command.description : undefined}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => selectCompletion(command, trigger)}
                    >
                      {Owner !== null && <Owner aria-hidden="true" />}
                      <span className="menu-item-main">{prefix}{command.name}</span>
                      {terminalCommand(command) && <span className="badge composer-menu-badge">{t("Terminal")}</span>}
                      {owner !== null && <span className="visually-hidden">{owner}</span>}
                      <span className="menu-item-hint">{withSource && owner === null ? `${t(SOURCE_LABEL[command.source])}${description ? " · " : ""}` : ""}{description}</span>
                    </button>
                  );
                };
                if (trigger.kind === "file") {
                  return <>
                    {atChoices.length > 0 && (
                      <div className="composer-menu-group">
                        <div className="menu-heading">{t("Skills")}</div>
                        {atChoices.map((command, index) => row(command, index, "@", false))}
                      </div>
                    )}
                    {(files.length > 0 || filesFailed) && (
                      <div className="composer-menu-group">
                        <div className="menu-heading">{t("Files")}</div>
                        {files.map((file, index) => (
                          <button
                            id={`${menuId}-${atChoices.length + index}`}
                            key={file}
                            type="button"
                            className="menu-item"
                            role="option"
                            aria-selected={atChoices.length + index === selectedIndex}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => selectCompletion(file, trigger)}
                          >
                            <span className="menu-item-main">{file}</span>
                          </button>
                        ))}
                        {filesFailed && files.length === 0 && <p className="chat-inline-state chat-inline-error">{t("Couldn't load suggestions. Keep typing to try again.")}</p>}
                      </div>
                    )}
                  </>;
                }
                const slashPrefix = (command: SlashCommand): string => syntax.skillTriggers.includes(trigger.prefix ?? "/") ? trigger.prefix ?? command.trigger ?? "/" : command.trigger ?? "/";
                if (!groupedBySource) return <div className="composer-menu-group">{orderedCommands.map((command, index) => row(command, index, slashPrefix(command), true))}</div>;
                return COMMAND_GROUPS.map((group) => {
                  const rows = orderedCommands.filter((command) => commandGroup(command) === group);
                  if (rows.length === 0) return null;
                  return (
                    <div className="composer-menu-group" key={group}>
                      <div className="menu-heading">{groupLabel(group)}</div>
                      {rows.map((command) => row(command, orderedCommands.indexOf(command), slashPrefix(command), false))}
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        )}

        {filesFailedShown && (
          <div className="menu composer-menu">
            {menuClose}
            <div className="composer-menu-group">
              <div className="menu-heading">{t("Files")}</div>
              <p className="chat-inline-state chat-inline-error">{t("Couldn't load suggestions. Keep typing to try again.")}</p>
            </div>
          </div>
        )}

        {slashUnmatched && (
          <div className="menu composer-menu">
            {menuClose}
            <div className="composer-menu-group">
              <div className="menu-heading">{t("Slash commands")}</div>
              <p className="chat-inline-state" role="status">{t("No command matches. Keep typing, or change the word.")}</p>
            </div>
          </div>
        )}

        {/* mounted before anything settles: a live region that appears with its text is not read */}
        <p className="visually-hidden" role="alert">{filesFailedShown ? t("Couldn't load suggestions. Keep typing to try again.") : null}</p>
        <p className="visually-hidden" aria-live="polite">{announcement && <span key={announcement.id}>{announcement.text}</span>}</p>

        {attachments.length > 0 && (
          <div className="composer-attachments" aria-label={t("Attached files")}>
            {attachments.map((attachment) => {
              const ready = attachment.state === "ready";
              const attachedWord = t("Attached");
              return (
                <div
                  className={`composer-attachment is-${attachment.state}`}
                  data-kind={attachment.previewUrl ? "image" : "file"}
                  key={attachment.id}
                >
                  {attachment.previewUrl ? (
                    <button
                      type="button"
                      className="composer-attachment-preview"
                      aria-label={ready
                        ? `${t("Preview {file}", { file: attachment.file.name })} (${attachedWord})`
                        : t("Preview {file}", { file: attachment.file.name })}
                      title={ready ? `${attachment.file.name} · ${attachedWord}` : attachment.file.name}
                      onClick={() => setPreviewAttachmentId(attachment.id)}
                    >
                      <img src={attachment.previewUrl} alt={attachment.file.name} />
                    </button>
                  ) : (
                    <span
                      className="composer-attachment-file"
                      title={ready ? `${attachment.file.name} · ${attachedWord}` : attachment.file.name}
                      aria-label={ready ? `${attachment.file.name} (${attachedWord})` : attachment.file.name}
                    >
                      <FileText aria-hidden="true" />
                      <span>{attachment.file.name}</span>
                    </span>
                  )}
                  {!ready && (
                    <span className="composer-attachment-state">
                      {/* a tile that failed or has no room shows the glyph alone: the line above or below the box
                          already says what happened, once */}
                      {attachment.state === "no-room" || attachment.state === "error"
                        ? <><TriangleAlert aria-hidden="true" /><span className="visually-hidden">{t(attachment.state === "error" ? "Failed" : "No room")}</span></>
                        : t("Uploading")}
                    </span>
                  )}
                  <button
                    type="button"
                    className="composer-attachment-remove"
                    aria-label={t("Remove {file}", { file: attachment.file.name })}
                    onClick={() => removeAttachment(attachment)}
                  >
                    <X aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <textarea
          ref={textareaRef}
          onCompositionStart={() => {
            composingRef.current = true;
            compositionStart.current = readSelection().start;
          }}
          onCompositionEnd={(event) => {
            composingRef.current = false;
            // Some commits change the DOM value without delivering an input event.
            syncTextarea(event.currentTarget);
            const waiting = commitWait.current;
            if (waiting !== null) {
              if (waiting.timer !== null) clearTimeout(waiting.timer);
              waiting.timer = null;
              // WebKit updates the value with an input event after compositionend: send the committed word
              setTimeout(sendCommitted);
            }
            // after the input that commits the candidate, which WebKit sends after compositionend, and
            // in a frame, after the caret of dictation held through the composition has landed
            setTimeout(() => requestAnimationFrame(() => { if (mounted.current) placeWaitingMentions(); }), 0);
          }}
          className="composer-text"
          rows={1}
          maxLength={MAX_COMPOSER_CHARS}
          value={fieldText(text)}
          placeholder={placeholder}
          aria-label={t("Message")}
          aria-controls={menuOpen ? menuId : undefined}
          aria-expanded={menuOpen}
          aria-activedescendant={menuOpen ? `${menuId}-${selectedIndex}` : undefined}
          spellCheck
          autoCapitalize="sentences"
          autoCorrect="on"
          disabled={viewOnly || undefined}
          // stays editable while the socket reconnects (sending waits for it): a phone's
          // dictation keyboard opens its own app and comes back, the socket may drop meanwhile,
          // and a disabled box would lose its focus and the dictated text with it
          onPaste={onPaste}
          onKeyDown={onKeyDown}
          {...swipeAccept}
          onClick={(event) => {
            setCaret(event.currentTarget.selectionStart);
            setMenuDismissed(false);
          }}
          onKeyUp={(event) => setCaret(event.currentTarget.selectionStart)}
          onSelect={(event) => {
            selection.current = { start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd };
          }}
          // React's onChange can omit an input whose value its tracker already saw.
          onInput={(event) => syncTextarea(event.currentTarget, undone(event.nativeEvent))}
          onChange={(event) => syncTextarea(event.currentTarget, undone(event.nativeEvent))}
        />
        <textarea
          ref={measurementRef}
          className="composer-measure"
          rows={1}
          value={text}
          placeholder={placeholder}
          readOnly
          tabIndex={-1}
          aria-hidden="true"
        />

        <div className="composer-controls composer-controls-left">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              const picked = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              void uploadImages(picked, placeHere());
            }}
          />
          <button
            type="button"
            className="icon-button composer-attach"
            aria-label={t("Attach files")}
            title={t("Attach files")}
            disabled={viewOnly || !connected || uploading}
            onClick={() => { tally(() => usageCounters.paneUse("composer_attach", machineId)); fileInputRef.current?.click(); }}
          >
            <Plus aria-hidden="true" />
          </button>
          {/* only once this device named the skill (Settings → Chat → Composer) and the pane's agent lists it */}
          {closeCommand !== null && !viewOnly && <CloseTabButton command={closeCommand} onSend={sendCloseTab}
            disabled={!connected || sending || uploading || agentStatus === "working" || text !== "" || attachments.length > 0} />}
          {/* only once this device turned it on (Settings → Chat → Composer): the composer's row stays minimal */}
          {settings.composerPasteSend && !viewOnly && (
            <button
              type="button"
              className="icon-button composer-paste-send"
              aria-label={t("Paste and send")}
              title={t("Paste and send")}
              aria-busy={pasteReading || undefined}
              disabled={!connected || sending || uploading || pasteReading || text !== "" || attachments.length > 0}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => { tally(() => usageCounters.paneUse("composer_paste_send", machineId)); pasteAndSend(); }}
            >
              <ClipboardPaste aria-hidden="true" />
            </button>
          )}
          {dictation.shown && <MicButton dictation={dictation} disabled={viewOnly} />}
          <BackgroundTasks paneId={paneId} count={backgroundTasks} omo={kind === "omo"} subagents={kind === "claude" || kind === "opencode" || isTaskAgent(kind)} plan={plan} agentStatus={agentStatus} backgroundWait={backgroundWait} />
          {agent === "claude" && <Artifacts paneId={paneId} status={agentStatus} />}
          {agent === "omp" && <OmpBtw paneId={paneId} />}
        </div>
        {/* between the two control groups of the card's last row. The agent's name, its separator and the
            state word are read, not drawn: the mark and the header name the agent, and Stop, the live row and
            the prompt card say the state. All state words stay available to assistive tech only.
            The model's name is never cut: where the row is short, the rest gives way to it (fitStatus marks data-model) */}
        <div ref={statusRef} className="composer-status" role="status" aria-live={active ? undefined : "off"} data-status={shownStatus}
          data-offline={connected ? undefined : ""} data-hint={hint ?? undefined}>
          {/* everything but the sentence: one row that never wraps, also where the sentence takes a line of its own */}
          <span className="composer-status-meta">
            <span className="composer-agent-label visually-hidden">{agentLabel}</span>
            <span className="composer-status-separator visually-hidden" aria-hidden="true">·</span>
            <strong className="visually-hidden">{t(composerStatusWord(shownStatus))}</strong>
            {/* the mark, the model, the level and the context ring as one quiet pill. Nothing to press but the model where
                its agent takes a change from here (ComposerModel.tsx), and on a touch screen the ring, which shows its
                number (ComposerContextRing.tsx). A pane that names no model draws no pill
                (.is-bare): the mark, a level if it has one, and the ring stand in the row as they are */}
            <span className={`composer-pill${shownModel ? "" : " is-bare"}`}>
              {agent && <AgentMark agent={agent} size={14} />}
              {modelShown && <ModelSwitch control={paneModel}>{modelInner}</ModelSwitch>}
              {/* plan mode (Claude Code's, or a Codex Ovis started) is the one mode the pill marks: in words on a desktop, as an
                  icon on a phone, where the row has no room for them; every other mode draws nothing */}
              {metadata?.permission_mode === "plan" && (mobile
                ? <span className="composer-mode" role="img" aria-label={t("Plan mode")} title={t("Plan mode")}>
                  <ClipboardList aria-hidden="true" />
                </span>
                : <span className="composer-mode is-text">
                  <span className="composer-reasoning-dot" aria-hidden="true">·</span>{t("Plan mode")}
                </span>)}
              {metadata?.context && <ContextRing context={metadata.context} pressable={mobile} />}
              {usage !== undefined && isCurrent(usage) && usageActiveLimit !== undefined && <span
                className={`composer-usage${usageActiveLimit.used_percent >= HIGH_PERCENT ? " is-high" : ""}${usage.recorded ? " is-recorded" : ""}`}
                title={`${usageName(usage)}${usageRecorded ? `\n${usageRecorded.join("\n")}` : ""}\n${usageDetail}`}
              >
                <span aria-hidden="true">{usageCaption}</span>
                <span className="visually-hidden">{usageAccessible}</span>
              </span>}
            </span>
            {/* the chip is a button in the left controls; its count is still said here, where a change is announced */}
            {backgroundTasks > 0 && <span className="composer-task-count visually-hidden">{t(backgroundTasks === 1 ? "{n} background task" : "{n} background tasks", { n: backgroundTasks })}</span>}
          </span>
          {hintText !== null && (
            <span ref={hintRef} className={`composer-status-hint${hint === "no-room" ? " is-over" : ""}`} title={hintText}>
              <span className="composer-status-hint-dot" aria-hidden="true">· </span>{hintText}
            </span>
          )}
        </div>
        <div className="composer-controls composer-controls-right">
          {!sendShown ? (
            <button
              type="button"
              className="composer-action composer-stop"
              aria-label={t("Stop agent")}
              title={t("Stop agent")}
              disabled={viewOnly || !connected}
              // focus stays in the text box, as for Send: this button turns into a disabled Send in
              // the same node when the turn stops, and a focused node that is disabled drops focus
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => { tally(() => usageCounters.paneUse("composer_stop", machineId)); onAbort(); }}
            >
              <Square aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className="composer-action composer-send"
              aria-label={t("Send message")}
              title={sending ? t("Sending…") : t("Send message")}
              aria-busy={sending || undefined}
              disabled={viewOnly || !connected || uploading || roomless !== undefined || sending || (text.trim().length === 0 && carried.length === 0)}
              // focus stays in the text box: leaving it closes the soft keyboard and moves the button
              // out from under the tap before the click lands
              onPointerDown={(event) => event.preventDefault()}
              onClick={sendTapped}
            >
              {sending ? <LoaderCircle className="composer-send-progress" aria-hidden="true" /> : <ArrowUp aria-hidden="true" />}
            </button>
          )}
        </div>
      </div>
      {/* above the whole composer: inside the surface it would cover the text being dictated */}
      {dictation.shown && <VoiceRecordingPill dictation={dictation} align="start" />}
      {previewIndex >= 0 && (
        <ImageLightbox
          images={previewGallery}
          index={previewIndex}
          filmstrip
          onClose={() => setPreviewAttachmentId(null)}
        />
      )}
    </div>
  );
}
