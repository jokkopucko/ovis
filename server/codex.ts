/** Native Codex rollouts contain both display events and model context. */
import { constants as sqliteConstants, Database } from "bun:sqlite";
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, realpathSync, statSync } from "node:fs";
import { open, stat } from "node:fs/promises";
import { homedir } from "node:os";
import nodePath, { isAbsolute, join, type PlatformPath } from "node:path";
import { pathToFileURL } from "node:url";
import { parseMarkdown, shownText, type InlineNode } from "../shared/markdown.ts";
import type { ConversationPart, ConversationTurn, HerdrPane } from "../shared/protocol.ts";
import { patchFiles, patchText } from "../shared/patch.ts";
import { processStartedAt, processStartIdentity, processStartLowerBound, processStartUpperBound } from "./process-start.ts";
import { envEntry, psEnvironmentLine, readLinuxEnviron } from "./process-env.ts";
import { CODEX_TOOL_IMAGE_REF, codexImageParts, codexOutputPictures } from "./codex-images.ts";
import { codexReadCall, codexReadSkills, selectedSkill } from "./skill-activity.ts";
import { trimOutput } from "./tool-output.ts";
import type { TranscriptParser } from "./transcript-records.ts";
import { ConversationReadPending, type FileIdentity, openBound, readBound } from "./conversation-shared.ts";
import type { AgentInfo } from "../shared/herdr-api.generated.ts";
import { agentGet, HerdrError, paneGet, paneProcessInfo, paneRead, sessionSnapshot, type ProcessInfo } from "./herdr/client.ts";
import { kiroCodexProcess, kiroNested, kiroWrapper } from "./kiro-terminal.ts";
import { resolveAgent } from "./pane-context.ts";
import { FOOTER, MODEL_ROW } from "./codex-steering.ts";
import { codexStartScreenUnused } from "./start-screen.ts";
import { launchFolder, servedConversations } from "./approvals/codex.ts";
import { codexAppServerSocket, type CodexConversationMode, isCodexExecutable, optionValue } from "./codex-executable.ts";
import { tmuxCodexProcess, tmuxWrapper } from "./tmux-terminal.ts";
import { codexUnixPeer } from "./codex-unix-peer.ts";
import { descriptorTargets, sameDescriptors, socketInodes } from "./unix-peer.ts";
import { windowsHeldFile } from "./windows-held-file.ts";
import { recentProcessTable } from "./gjc-runtime.ts";
import { descendantProcesses, type ProcessRow } from "./windows-processes.ts";

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
const string = (value: unknown): string => typeof value === "string" ? value : "";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function contextOnly(text: string): boolean {
  const value = text.trim();
  return (/^# AGENTS\.md instructions(?: for [^\r\n]+)?\r?\n\s*<INSTRUCTIONS>[\s\S]*<\/INSTRUCTIONS>(?:\s*<environment_context>[\s\S]*<\/environment_context>)?$/.test(value))
    || /^<(environment_context|permissions instructions|turn_aborted|subagent_notification)>[\s\S]*<\/\1>$/.test(value);
}

/**
 * An answer to Codex's queued questions (request_user_input_async) reaches the model as
 * a user message: a JSON list of {answer, question, questionItemId} inside
 * `<send_user_message_question_reply>`.
 */
function questionReply(text: string): string | null {
  const match = text.trim().match(/^<send_user_message_question_reply>\s*([\s\S]*?)\s*<\/send_user_message_question_reply>$/);
  if (!match) return null;
  try {
    const items: unknown = JSON.parse(match[1]!);
    if (!Array.isArray(items)) return null;
    const answers = items.map((item) => string(record(item).answer).trim()).filter(Boolean);
    return answers.length > 0 ? answers.join("\n") : null;
  } catch {
    return null;
  }
}

/** The questions of a request_user_input(_async) call: `title` (async) or `question` (plan mode). */
function questionTitles(args: RecordValue): string[] {
  return Array.isArray(args.questions)
    ? args.questions.map((question) => string(record(question).title) || string(record(question).question)).filter(Boolean)
    : [];
}

export function codexOutputText(value: unknown): string {
  return contentText(value);
}

function contentText(value: unknown, user = false): string {
  if (typeof value === "string") return user && contextOnly(value) ? "" : value;
  if (!Array.isArray(value)) return "";
  return value.flatMap((raw, index) => {
    const part = record(raw);
    const previousType = string(record(value[index - 1]).type);
    const nextType = string(record(value[index + 1]).type);
    const text = string(part.text);
    const imageEnvelope = user && part.type === "input_text"
      && ((/^<image name=\[Image #\d+\](?: path="[^"\r\n]+")?>$/.test(text) && ["input_image", "local_image"].includes(nextType))
        || (text === "</image>" && ["input_image", "local_image"].includes(previousType)));
    if (imageEnvelope) return [];
    return ["input_text", "output_text", "text", "summary_text"].includes(string(part.type))
      && typeof part.text === "string" && !(user && contextOnly(part.text)) ? [part.text] : [];
  }).join("\n");
}

function entries(text: string): RecordValue[] {
  return text.split("\n").flatMap((line) => {
    try { return [record(JSON.parse(line))]; } catch { return []; }
  });
}

function withoutMemoryCitations(text: string): string {
  const opening = "<oai-mem-citation>";
  const closing = "</oai-mem-citation>";
  if (!text.includes(opening)) return text.trimEnd();

  type Line = { kind: "line"; index: number; quoteDepth: number; indent: number; listIndent?: number; blank: boolean };
  type Token = Line | { kind: "fence"; index: number; marker: string; info: string; line: Line }
    | { kind: "ticks"; index: number; size: number } | { kind: "citation"; index: number };
  const tokens: Token[] = [];
  const quote = /[ \t]*>[ \t]?/y;
  for (const match of text.matchAll(/([^\r\n]*)(?:\r\n?|\n|$)/g)) {
    const source = match[1]!;
    let offset = 0;
    let quoteDepth = 0;
    quote.lastIndex = 0;
    while (quote.exec(source)) { offset = quote.lastIndex; quoteDepth++; }
    const indent = /^[ \t]*/.exec(source.slice(offset))![0].length;
    const content = source.slice(offset + indent);
    const list = /^(?:[-+*]|\d+[.)])[ \t]+/.exec(content);
    const line: Line = { kind: "line", index: match.index!, quoteDepth, indent,
      ...(list ? { listIndent: indent + list[0].length } : {}), blank: content.trim() === "" };
    tokens.push(line);
    const body = content.slice(list?.[0].length ?? 0);
    const marker = /^(`{3,}|~{3,})/.exec(body)?.[0];
    const info = marker ? body.slice(marker.length) : "";
    // A backtick fence's info string cannot contain backticks.
    if (marker && (marker[0] !== "`" || !info.includes("`"))) tokens.push({ kind: "fence",
      index: match.index! + offset + indent + (list?.[0].length ?? 0), marker, info, line });
    for (const token of source.matchAll(/`+|<oai-mem-citation>/g)) {
      tokens.push(token[0] === opening ? { kind: "citation", index: match.index! + token.index! }
        : { kind: "ticks", index: match.index! + token.index!, size: token[0].length });
    }
  }
  const closes = new Map<number, number>();
  const pairs: number[] = [];
  // Index matching runs once: unmatched delimiters must not repeatedly scan the tail.
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i]!;
    if (token.kind !== "ticks") {
      if (token.kind === "line") closes.clear();
      continue;
    }
    let backslashes = 0;
    for (let at = token.index - 1; at >= 0 && text[at] === "\\"; at--) backslashes++;
    const length = token.size - (backslashes % 2);
    pairs[i] = length > 0 ? closes.get(length) ?? -1 : -1;
    // Inside a code span a backslash does not escape its closing backticks.
    closes.set(token.size, i);
  }
  const parts: string[] = [];
  const listIndents: number[] = [];
  let quoteDepth = 0;
  let kept = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.kind === "line") {
      if (token.quoteDepth !== quoteDepth) { listIndents.length = 0; quoteDepth = token.quoteDepth; }
      if (token.blank) continue;
      while (listIndents.length > 0 && listIndents.at(-1)! > token.indent) listIndents.pop();
      if (token.listIndent !== undefined) listIndents.push(token.listIndent);
      continue;
    }
    if (token.kind === "fence") {
      const within = token.line.listIndent ?? listIndents.at(-1) ?? 0;
      const indent = token.line.listIndent === undefined ? token.line.indent - within : 0;
      if (indent < 0 || indent > 3) continue;
      // An unfinished fence remains code until its quote/list container ends.
      for (i++; i < tokens.length; i++) {
        const end = tokens[i]!;
        if (end.kind === "line" && (end.quoteDepth < token.line.quoteDepth
          || (within > 0 && end.quoteDepth === token.line.quoteDepth && !end.blank && end.indent < within))) { i--; break; }
        if (end.kind === "fence" && end.line.quoteDepth === token.line.quoteDepth && end.marker[0] === token.marker[0]
          && end.marker.length >= token.marker.length && /^[ \t]*$/.test(end.info)) {
          while (i + 1 < tokens.length && tokens[i + 1]!.kind !== "line") i++;
          break;
        }
      }
      continue;
    }
    const pair = pairs[i];
    if (pair !== undefined && pair >= 0) { i = pair; continue; }
    if (token.kind !== "citation") continue;
    parts.push(text.slice(kept, token.index));
    const close = text.indexOf(closing, token.index + opening.length);
    kept = close === -1 ? text.length : close + closing.length;
    while (i + 1 < tokens.length && tokens[i + 1]!.index < kept) i++;
  }
  parts.push(text.slice(kept));
  return parts.join("").trimEnd();
}


/**
 * Whether a Codex tool output says the call failed. Codex records no flag: its command
 * runner writes the exit code into the output, and a script or patch its own verdict. A
 * script that completed is judged as a whole, however its commands went.
 */
export function codexCallFailed(output: string): boolean {
  const head = output.slice(0, 2000);
  if (/^Script completed\b/m.test(head)) return false;
  if (/^Script failed\b/m.test(head) || /apply_patch verification failed/.test(head)) return true;
  const code = /^(?:Process exited with code|Exit code:) (\d+)$/m.exec(head) ?? /"exit_code":\s*(\d+)/.exec(head);
  return code !== null && code[1] !== "0";
}

interface CodexParseState {
  turns: ConversationTurn[];
  tools: Map<string, Extract<ConversationPart, { kind: "tool" }>>;
  messages: { role: string; text: string; source: string; ts: string; paired: boolean; part: Extract<ConversationPart, { kind: "text" }>; turn: ConversationTurn }[];
  startedAt?: string;
  skillEvents?: Set<string>;
  activeTurnId?: string;
}

export function createCodexTranscriptParser(state: CodexParseState = { turns: [], tools: new Map(), messages: [] }): TranscriptParser {
  const { turns, tools, messages } = state;
  const assistant = (ts: string): ConversationTurn => {
    let turn = turns.at(-1);
    if (turn?.role !== "assistant") {
      turn = { role: "assistant", ts: state.startedAt || ts || null, parts: [] };
      turns.push(turn);
    }
    if (ts) turn.end_ts = ts;
    return turn;
  };
  const message = (role: "user" | "assistant", text: string, source: string, ts: string, phase?: "commentary" | "final_answer", images: ConversationPart[] = []): void => {
    const body = role === "user" ? questionReply(text) ?? text
      : withoutMemoryCitations(text);
    if (!body.trim() && images.length === 0) return;
    const duplicate = messages.slice(-8).reverse().find((other) => !other.paired && other.role === role && other.text === body
      && other.source !== source && (other.ts === ts || Math.abs(Date.parse(other.ts) - Date.parse(ts)) <= 1000));
    if (duplicate) {
      duplicate.paired = true;
      if (phase) duplicate.part.phase = phase;
      if (images.length > 0 && (source === "event" || !duplicate.turn.parts.some((part) => part.kind === "image"))) {
        duplicate.turn.parts = [...images, ...duplicate.turn.parts.filter((part) => part.kind !== "image")];
      }
      return;
    }
    const part: Extract<ConversationPart, { kind: "text" }> = { kind: "text", text: body, ...(phase ? { phase } : {}) };
    const turn = role === "user" ? { role, ts: ts || null, parts: [...images, ...(body.trim() ? [part] : [])] } : assistant(ts);
    if (role === "user") turns.push(turn);
    else turn.parts.push(part);
    messages.push({ role, text: body, source, ts, paired: false, part, turn });
    if (messages.length > 8) messages.shift();
  };

  const write = (text: string): void => {
    for (const entry of entries(text)) {
      const payload = record(entry.payload);
      const ts = string(entry.timestamp);
      if (entry.type === "event_msg") {
        if (payload.type === "item_completed" && (!state.activeTurnId || !payload.turn_id || payload.turn_id === state.activeTurnId)) {
          const item = record(payload.item);
          const id = string(item.id);
          const skills = codexReadSkills(item);
          if (id && skills.length > 0 && !state.skillEvents?.has(id)) {
            (state.skillEvents ??= new Set()).add(id);
            if (state.skillEvents.size > 512) state.skillEvents.delete(state.skillEvents.values().next().value!);
            for (const skill of skills) {
              const turn = assistant(ts);
              const existing = [...turn.parts].reverse().find((part) => part.kind === "tool" && part.skill?.path === skill.path);
              if (existing?.kind === "tool" && existing.skill) existing.skill.status = skill.status;
              else turn.parts.push({ kind: "skill", skill });
            }
          }
        }
        if (payload.type === "task_started") {
          state.startedAt = string(payload.started_at) || ts;
          state.activeTurnId = string(payload.turn_id) || undefined;
        }
        // a turn that failed (a usage limit, a refused request) records why on its end, and nothing else: no answer
        // of the turn read as running only, as its items are (a sub-agent's turn ends in its own record)
        const ownTurn = !payload.turn_id || (state.activeTurnId ? payload.turn_id === state.activeTurnId : !payload.root_turn_id || payload.turn_id === payload.root_turn_id);
        const failure = payload.type === "task_complete" && ownTurn
          ? string(record(payload.error).message) : "";
        if (failure) assistant(ts).parts.push({ kind: "text", text: `Error: ${failure}`, failed: true });
        if (payload.type === "task_complete" || payload.type === "turn_aborted") {
          const turn = turns.at(-1);
          if (turn?.role === "assistant" && ts) turn.end_ts = ts;
          state.startedAt = undefined;
          // the person's own turn is the root one, whichever turn a sub-agent's task_started made active (a sub-agent's
          // root_turn_id names the parent's); a record without both ids falls back to the active turn
          const personTurn = payload.turn_id && payload.root_turn_id ? payload.turn_id === payload.root_turn_id : ownTurn;
          if (payload.type === "turn_aborted" && payload.reason === "interrupted" && personTurn) {
            turns.push({ role: "user", ts: ts || null, parts: [{ kind: "notice", text: "Stopped", source: "stopped" }] });
          }
        }
        if (payload.type === "user_message" && (!payload.kind || payload.kind === "plain")) {
          message("user", contentText(payload.message, true), "event", ts, undefined, codexImageParts(entry));
        }
        if (payload.type === "agent_message") {
          message("assistant", contentText(payload.message), "event", ts,
            payload.phase === "commentary" || payload.phase === "final_answer" ? payload.phase : undefined);
        }
        continue;
      }
      if (entry.type !== "response_item") continue;
      if (payload.type === "message") {
        if (payload.role === "user") {
          const content = Array.isArray(payload.content) ? payload.content : [{ type: "input_text", text: payload.content }];
          const skills = content.flatMap((block) => {
            const skill = selectedSkill(string(record(block).text));
            return skill ? [skill] : [];
          });
          const visible = content.filter((block) => !selectedSkill(string(record(block).text)));
          message("user", contentText(visible, true), "response", ts, undefined, codexImageParts(entry));
          for (const skill of skills) {
            const turn = assistant(ts);
            if (!turn.parts.some((part) => part.kind === "skill" && part.skill.name === skill.name && part.skill.path === skill.path)) turn.parts.push({ kind: "skill", skill });
          }
        } else if (payload.role === "assistant") {
          const body = contentText(payload.content);
          if (payload.channel === "analysis") {
            if (body.trim()) assistant(ts).parts.push({ kind: "thinking", text: body });
          } else if (!payload.recipient || payload.recipient === "all") {
            message("assistant", body, "response", ts,
              payload.phase === "commentary" || payload.phase === "final_answer" ? payload.phase : undefined);
          }
        }
      } else if (payload.type === "reasoning") {
        const body = contentText(payload.summary);
        if (body.trim()) assistant(ts).parts.push({ kind: "thinking", text: body });
      } else if (payload.type === "function_call" || payload.type === "custom_tool_call") {
        const name = string(payload.name) || "tool";
        const raw = payload.type === "function_call" ? payload.arguments : payload.input;
        let args = record(raw);
        if (typeof raw === "string") { try { args = record(JSON.parse(raw)); } catch {} }
        const patch = typeof raw === "string" ? patchText(raw) : null;
        const summary = patch !== null && patchFiles(patch).length > 0 ? patchFiles(patch).join(", ")
          : /^request_user_input/.test(name) && questionTitles(args).length > 0
          ? questionTitles(args).join(" · ")
          : [args.cmd, args.command, args.file_path, args.path, args.pattern, args.description, args.url].find((v) => typeof v === "string");
        const part: Extract<ConversationPart, { kind: "tool" }> = {
          kind: "tool", name, summary: (string(summary) || name).slice(0, 120),
          input: Object.keys(args).length ? JSON.stringify(args, null, 2) : string(raw), output: "",
        };
        const skill = codexReadCall(name, args);
        if (skill) part.skill = skill;
        if (typeof payload.call_id === "string" && payload.call_id.length > 0) { part.call_id = payload.call_id; part.state = "pending"; }
        assistant(ts).parts.push(part);
        if (typeof payload.call_id === "string") tools.set(payload.call_id, part);
      } else if (payload.type === "function_call_output" || payload.type === "custom_tool_call_output") {
        const tool = tools.get(string(payload.call_id));
        if (!tool) continue;
        const output = contentText(payload.output);
        trimOutput(tool, output, string(payload.call_id));
        if (codexCallFailed(output)) tool.error = true;
        const pictures = codexOutputPictures(payload.output).map(({ mediaType }, index) => ({ media_type: mediaType, ref: `codex-tool:${string(payload.call_id)}:${index}` }))
          .filter(({ ref }) => CODEX_TOOL_IMAGE_REF.test(ref));
        if (pictures.length > 0) tool.images = pictures;
        if (tool.skill) tool.skill.status = tool.error ? "failed" : "loaded";
        // done, outcome unknown: Codex records no failure flag, and the output text is no verdict
        delete tool.state;
        tools.delete(string(payload.call_id));
        const turn = turns.at(-1);
        if (turn?.role === "assistant" && ts) turn.end_ts = ts;
      }
    }
  };
  return {
    write,
    snapshot(tail = ""): ConversationTurn[] {
      if (tail.trim()) {
        const preview = createCodexTranscriptParser(structuredClone(state));
        preview.write(tail);
        return preview.snapshot();
      }
      return structuredClone(turns.filter((turn) => turn.parts.length > 0));
    },
  };
}

export function parseCodexTranscript(text: string, maxTurns = 100): ConversationTurn[] {
  const parser = createCodexTranscriptParser();
  parser.write(text);
  return parser.snapshot().slice(-maxTurns);
}

export class CodexStoreChanged extends Error {}

/**
 * Codex's store (state_5.sqlite), read-only and never written. With a side file beside it (-wal, -shm or
 * -journal) a Codex holds it, and it opens read-only as before. Without one, a WAL-mode store may not open
 * read-only at all (macOS's SQLite will not make the -shm it asks for, #2444), but every row is in the file
 * then: it opens immutable, so SQLite reads it without side files or locks. Such a read holds only while no
 * Codex writes: `settled`, called after the last query and before anything read is used, throws
 * CodexStoreChanged when the file changed (its identity, size, modification or change time) or a side file
 * appeared, and the caller falls back. Coarse timestamps can hide a same-size rewrite within one tick: the
 * limit, as for the session stores (server/session-history.ts).
 */
export function openCodexStore(home: string): { db: Database; immutable: boolean; settled: () => void } {
  const named = join(home, "state_5.sqlite");
  // the store itself, links resolved: its side files lie beside it, not beside a link to it, and it is
  // opened by that path. One that will not resolve is opened read-only by its name, as before (never immutable)
  let store: string;
  try { store = realpathSync(named); } catch { return { db: new Database(named, { readonly: true, create: false }), immutable: false, settled: () => {} }; }
  const before = statSync(store, { bigint: true });
  // still the store read: a link re-pointed since it was resolved names another store now
  const same = () => {
    let now: string;
    try { now = realpathSync(named); } catch { return false; }
    const stat = statSync(now, { bigint: true, throwIfNoEntry: false });
    return now === store && stat !== undefined && stat.dev === before.dev && stat.ino === before.ino;
  };
  const held = () => ["-wal", "-shm", "-journal"].some((suffix) => existsSync(store + suffix));
  if (held()) {
    return {
      db: new Database(store, { readonly: true, create: false }),
      immutable: false,
      settled: () => { if (!same()) throw new CodexStoreChanged("Codex's store was moved while it was read"); },
    };
  }
  const db = new Database(`${pathToFileURL(store).href}?immutable=1`, sqliteConstants.SQLITE_OPEN_READONLY | sqliteConstants.SQLITE_OPEN_URI);
  return {
    db,
    immutable: true,
    settled: () => {
      const now = statSync(store, { bigint: true, throwIfNoEntry: false });
      if (now === undefined || !same() || held() || now.size !== before.size
        || now.mtimeNs !== before.mtimeNs || now.ctimeNs !== before.ctimeNs) throw new CodexStoreChanged("Codex's store changed while it was read");
    },
  };
}

const storeUnchanged = (opened: ReturnType<typeof openCodexStore> | undefined): boolean => {
  if (opened?.immutable !== true) return true;
  try { opened.settled(); return true; } catch { return false; }
};

export const defaultCodexHome = (): string => process.env["CODEX_HOME"] || join(homedir(), ".codex");

const processHomes = new Map<string, { home: string | null; at: number }>();
/**
 * A visible chat reads its conversation up to every 2 s while the transcript changes, the
 * conversation monitor re-resolves its file every 5 s, and macOS reads the environment with
 * a `ps` spawn: a process's environment does not change, so its answer is kept. A pid
 * reused by another process carries other arguments or comes after this; ponytail: a
 * reused pid with the same argv inside it reads the old store until it runs out.
 */
const PROCESS_HOME_TTL_MS = 30_000;

export async function processCodexHome(pid: number, argv: readonly string[] = []): Promise<string | null> {
  const key = `${pid}\0${argv.join("\0")}`;
  const known = processHomes.get(key);
  if (known && Date.now() - known.at < PROCESS_HOME_TTL_MS) return known.home ?? openProcessCodexHome(pid);
  const home = await readProcessCodexHome(pid);
  processHomes.delete(key);
  processHomes.set(key, { home, at: Date.now() });
  if (processHomes.size > 256) processHomes.delete(processHomes.keys().next().value!);
  return home ?? openProcessCodexHome(pid);
}

function openProcessCodexHome(pid: number): string | null {
  if (process.platform !== "linux") return null;
  try {
    const named = readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").find((entry) => entry.startsWith("CODEX_HOME="))?.slice(11);
    if (named) return null;
    const directory = `/proc/${pid}/fd`;
    const descriptors = readdirSync(directory);
    if (descriptors.length > 512) return null;
    const paths: string[] = [];
    const locks: { path: string; id: string }[] = [];
    for (const fd of descriptors) {
      const link = `${directory}/${fd}`;
      let path: string;
      let held;
      try {
        path = readlinkSync(link);
        held = statSync(link, { bigint: true });
      } catch { continue; } // A descriptor may close while enumerating it.
      const lockId = nodePath.basename(nodePath.dirname(path)) === "thread-writer-locks"
        ? WRITER_LOCK.exec(nodePath.basename(path))?.[1] : undefined;
      if (!isAbsolute(path) || (nodePath.basename(path) !== "state_5.sqlite" && !path.endsWith(".jsonl") && !lockId)) continue;
      const current = statSync(path, { bigint: true });
      // A resumed Codex may close its database. Its matching exclusive writer lock
      // still proves ownership; merely having the lock file open does not.
      const ownsLock = lockId !== undefined && readFileSync(`/proc/${pid}/fdinfo/${fd}`, "utf8").split("\n")
        .some((line) => new RegExp(`^lock:\\s+\\d+: FLOCK\\s+ADVISORY\\s+WRITE\\s+${pid}\\s+[0-9a-fA-F]+:[0-9a-fA-F]+:${held.ino}\\s+0\\s+EOF\\s*$`).test(line));
      let stillHeld: boolean;
      try { stillHeld = readlinkSync(link) === path; } catch { continue; } // Closed while inspecting it.
      if (held.isFile() && held.dev === current.dev && held.ino === current.ino && stillHeld) {
        paths.push(path);
        if (ownsLock) locks.push({ path, id: lockId! });
      }
    }
    const homes = new Set<string>();
    for (const path of paths) {
      if (nodePath.basename(path) !== "state_5.sqlite") continue;
      const home = realpathSync(nodePath.dirname(path));
      if (paths.some((file) => file.endsWith(".jsonl") && codexRolloutPath(file, home) !== null)) homes.add(home);
    }
    for (const lock of locks) {
      const canonical = realpathSync(lock.path);
      const home = nodePath.dirname(nodePath.dirname(canonical));
      if (nodePath.basename(nodePath.dirname(canonical)) !== "thread-writer-locks"
        || nodePath.basename(canonical) !== `${lock.id}.lock`) continue;
      if (paths.some((file) => {
        if (!file.endsWith(".jsonl")) return false;
        const rollout = codexRolloutPath(file, home);
        return rollout !== null && string(record(rolloutMetaLine(rollout)?.payload).id).toLowerCase() === lock.id.toLowerCase();
      })) homes.add(home);
    }
    return homes.size === 1 ? [...homes][0]! : null;
  } catch { return null; }
}

async function readProcessCodexHome(pid: number): Promise<string | null> {
  let home: string | null = null;
  try {
    if (process.platform === "linux") {
      const entries = await readLinuxEnviron(pid);
      home = entries ? envEntry(entries, "CODEX_HOME") : null;
    } else if (process.platform === "darwin") {
      // the environment follows the arguments, space-separated: the last match is the
      // environment's, and its value runs to the next `NAME=` (a path may hold spaces).
      // ponytail: a value holding ` NAME=` is cut there, and with none in the environment an
      // argument spelled CODEX_HOME=/path would be taken. /proc on Linux has neither problem
      home = codexHomeInPsLine((await psEnvironmentLine(pid)) ?? "");
    }
  } catch { home = null; }
  return home !== null && (await isCodexHomeDir(home)) ? home : null;
}

/**
 * The store a process's Codex writes to, only as far as its environment tells it for certain
 * (#1191): the CODEX_HOME directory it names, else .codex in the HOME it names, or null. Null
 * covers an environment that cannot be read (another user's process, a gone one, Windows), a
 * CODEX_HOME that is relative or no directory (Codex places one itself, while paneCodexHome falls
 * back to the default store for it), no HOME or a relative one, and on macOS a command line that
 * spells CODEX_HOME= or HOME= itself, which `ps -E` cannot tell from the environment. Never this
 * server's own home: the pane's Codex may run with another HOME.
 */
async function certainProcessCodexHome(pid: number, argv: readonly string[]): Promise<string | null> {
  let named: string | null = null;
  let home: string | null = null;
  try {
    if (process.platform === "linux") {
      const environment = await readLinuxEnviron(pid);
      if (environment === null) return null;
      named = envEntry(environment, "CODEX_HOME") ?? "";
      home = envEntry(environment, "HOME");
    } else if (process.platform === "darwin" && !argv.some((word) => word.includes("HOME="))) {
      // ps draws another user's process without its environment, and then names no HOME either
      const line = await psEnvironmentLine(pid);
      if (line !== null) {
        named = codexHomeInPsLine(line) ?? "";
        home = [...line.matchAll(/(?:^|\s)HOME=(.*?)(?=\s+[A-Za-z_][A-Za-z0-9_]*=|\s*$)/g)].at(-1)?.[1] ?? null;
      }
    }
  } catch { return null; }
  if (named === null) return null;
  // Codex reads an empty CODEX_HOME as none, and then keeps its store in the HOME it runs with
  if (named === "") return home !== null && isAbsolute(home) ? join(home, ".codex") : null;
  return (await isCodexHomeDir(named)) ? named : null;
}

/** An absolute path to a directory that is there: `ps` cannot tell an argument from the environment, a store can be checked. */
async function isCodexHomeDir(home: string): Promise<boolean> {
  if (!isAbsolute(home)) return false;
  try { return (await stat(home)).isDirectory(); } catch { return false; }
}

/**
 * CODEX_HOME in one `ps -E -o command=` line: the environment follows the arguments,
 * space-separated, so the last assignment is taken and its value runs to the next `NAME=`
 * (a path may hold spaces). A value holding ` NAME=` is cut there; an argument spelled
 * `CODEX_HOME=/path` is taken when the environment has none, which the directory check above
 * narrows. /proc on Linux has neither problem.
 */
export function codexHomeInPsLine(text: string): string | null {
  return [...text.matchAll(/(?:^|\s)CODEX_HOME=(.*?)(?=\s+[A-Za-z_][A-Za-z0-9_]*=|\s*$)/g)].at(-1)?.[1] || null;
}

/**
 * A launcher can start Codex with its own CODEX_HOME (a
 * harness keeps one per profile), so a single store for the whole server misses those panes:
 * an explicit `configured` store wins, then the pane's Codex process's own, then the default.
 */
export async function paneCodexHome(paneId: string, configured?: string): Promise<string> {
  return (await paneCodexHomePlaced(paneId, configured)).home;
}

export async function paneCodexHomePlaced(paneId: string, configured?: string, known?: ProcessInfo | null): Promise<{ home: string; placed: boolean }> {
  if (configured) return { home: configured, placed: true };
  try {
    // the first Codex listed decides, with or without a home of its own: a child or wrapper it
    // started with another CODEX_HOME writes to a store that is not this pane's conversation
    const [first] = (await codexProcessesOf(paneId, known)).list;
    if (first !== undefined) return { home: (await processCodexHome(first.pid, first.argv)) ?? defaultCodexHome(), placed: true };
  } catch {}
  return { home: defaultCodexHome(), placed: false };
}

function rolloutMetaLine(path: string): RecordValue | null {
  // refused where a read bound the path to another file (openBound)
  const fd = openBound(path);
  try {
    const buffer = Buffer.alloc(256 * 1024);
    const length = readSync(fd, buffer, 0, buffer.length, 0);
    const end = buffer.subarray(0, length).indexOf(0x0a);
    if (end === -1 && length === buffer.length) throw new Error("rollout header longer than the read");
    const header = record(JSON.parse(buffer.subarray(0, end === -1 ? length : end).toString("utf8")));
    return header.type === "session_meta" ? header : null;
  } finally { closeSync(fd); }
}

function rolloutHeader(path: string): RecordValue | null {
  const header = rolloutMetaLine(path);
  return header === null ? null : record(header.payload);
}

/**
 * The thread UUID a canonical rollout name carries: `rollout-<time>-<thread>.jsonl`, or a
 * paginated rollout's `rollout-<time>-<thread>_<segment>.jsonl` (Codex 0.156).
 */
const ROLLOUT_NAME = /^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?\.jsonl$/i;

/** The thread a rollout file's name carries (ROLLOUT_NAME), in lower case, or null for another name. */
export function rolloutThread(path: string): string | null {
  return ROLLOUT_NAME.exec(nodePath.basename(path))?.[1]?.toLowerCase() ?? null;
}

/**
 * Whether a rollout's session_meta payload makes it an interactive conversation of its own: the
 * one rule the live chat (codexRolloutPath) and the session history apply. Interactive is a TUI's
 * (`cli`) or an editor's (`vscode`) thread; an older Codex wrote no source, thread_source or
 * session_id, and such a header still counts. A child names its parent (`parent_thread_id`, a
 * subagent source object, `thread_source` other than `user`, `agent_role`) and is never one, even
 * when its own id matches its file.
 *
 * `id` and `session_id` (the root session, which is the thread itself unless it is a child,
 * openai/codex#29327), when present (null included), must be strings that name the same thread, and with a
 * canonical file name that file's UUID, in any letter case. This proves the file is the thread it
 * says, not that a self-consistent child is a parent. A name without a UUID, or a header without
 * ids, has nothing to contradict.
 */
export function interactiveCodexRollout(payload: unknown, fileName: string): boolean {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return false;
  const meta = payload as RecordValue;
  const present = (value: unknown) => value !== undefined && value !== null;
  if (present(meta.source) && meta.source !== "cli" && meta.source !== "vscode") return false;
  if (present(meta.thread_source) && meta.thread_source !== "user") return false;
  if (present(meta.parent_thread_id) || present(meta.agent_role)) return false;
  // a child marker may be null; an identity that is there must name a thread
  const ids = [meta.id, meta.session_id].filter((id) => id !== undefined);
  if (ids.some((id) => typeof id !== "string")) return false;
  const key = (id: string) => UUID.test(id) ? id.toLowerCase() : id;
  const named = ROLLOUT_NAME.exec(fileName)?.[1]?.toLowerCase();
  return (ids as string[]).every((id) => key(id) === (named ?? key(ids[0] as string)));
}

/**
 * A Windows path without the `\\?\` prefix that Codex on Windows stores in `threads` (`cwd`,
 * `rollout_path`), as Rust's canonical paths carry it: `\\?\D:\x` is `D:\x` and
 * `\\?\UNC\host\share` is `\\host\share` (#518). Any other path, `\\?\Volume{…}\` included, is
 * returned as it is: without its prefix it would read as a relative path.
 */
export function withoutVerbatimPrefix(path: string): string {
  if (!path.startsWith("\\\\?\\")) return path;
  const rest = path.slice(4);
  if (/^UNC\\/i.test(rest)) return `\\\\${rest.slice(4)}`;
  return /^[A-Za-z]:\\/.test(rest) ? rest : path;
}

/** The `cwd` values Codex may have stored for a directory: as given, and on Windows also with `\\?\`. */
export function storedCwds(cwd: string): [string, string] {
  const plain = withoutVerbatimPrefix(cwd);
  if (/^[A-Za-z]:\\/.test(plain)) return [plain, `\\\\?\\${plain}`];
  if (/^\\\\[^\\?.]/.test(plain)) return [plain, `\\\\?\\UNC\\${plain.slice(2)}`];
  return [cwd, cwd];
}

/**
 * A Windows cwd in one spelling for every way Codex and herdr may write it: without `\\?\` and
 * with an upper-case drive letter (`d:\work` and `\\?\D:\work` are `D:\work`). The rest is
 * compared as it is: a Windows directory can be case-sensitive, and nothing short of the file
 * system tells `app` from `App`, so a cwd stored in another letter case finds nothing (#587).
 */
export function directoryKey(cwd: string): string {
  const plain = withoutVerbatimPrefix(cwd);
  return /^[a-z]:\\/.test(plain) ? plain[0]!.toUpperCase() + plain.slice(1) : plain;
}

export function sameDirectory(left: string, right: string): boolean {
  if (directoryKey(left) === directoryKey(right)) return true;
  if (process.platform !== "win32") return false;
  try {
    // bigint: a Windows file ID is 64-bit, and two of them can round to one number
    const a = statSync(left, { bigint: true });
    const b = statSync(right, { bigint: true });
    return a.isDirectory() && b.isDirectory() && a.dev === b.dev && a.ino === b.ino;
  } catch { return false; }
}

export function codexPeersIn(panes: readonly HerdrPane[], paneId: string, cwd: string): HerdrPane[] {
  return panes.filter((pane) => pane.pane_id !== paneId && resolveAgent(pane).agent === "codex"
    && pane.cwd != null && sameDirectory(pane.cwd, cwd));
}

/**
 * Codex's `WHERE` condition for the threads of a directory, and its parameters: each spelling
 * `storedCwds` gives, with the drive letter in either case. Exact comparisons, so the lookup
 * stays on Codex's own binary cwd index.
 */
export function storedCwdCondition(cwd: string): { where: string; params: string[] } {
  // Windows resolves an existing directory to its on-disk casing. Herdr may report the
  // shell's spelling while Codex stores the canonical spelling in its binary cwd index.
  // Keep both: the original is needed when Codex recorded it before a rename or via a link.
  let canonical = cwd;
  if (process.platform === "win32") {
    try { canonical = realpathSync.native(cwd); } catch {}
  }
  const params = [...new Set([cwd, canonical].flatMap((path) => storedCwds(path)).flatMap((spelling) => {
    const drive = /^((?:\\\\\?\\)?)([A-Za-z])(:\\.*)$/s.exec(spelling);
    return drive ? [`${drive[1]}${drive[2]!.toUpperCase()}${drive[3]}`, `${drive[1]}${drive[2]!.toLowerCase()}${drive[3]}`] : [spelling];
  }))];
  return { where: `cwd IN (${params.map(() => "?").join(", ")})`, params };
}

/**
 * Whether the canonical `file` lies inside the canonical store `root`. Either may carry the
 * Windows `\\?\` prefix without the other (a prefixed CODEX_HOME, #587), or its drive letter in
 * another case: it is not another root. Past the drive letter the comparison is exact, as
 * `directoryKey` has it: a case-sensitive directory's `Sessions` is not `sessions`.
 */
export function rolloutInsideStore(root: string, file: string, paths: PlatformPath = nodePath): boolean {
  const key = (path: string) => directoryKey(paths.normalize(withoutVerbatimPrefix(path)));
  const base = key(root);
  const inside = base.endsWith(paths.sep) ? base : `${base}${paths.sep}`;
  const path = key(file);
  return path.length > inside.length && path.startsWith(inside);
}

function storeRolloutPath(path: string, codexHome: string): string | null {
  try {
    const canonical = realpathSync(withoutVerbatimPrefix(path));
    if (!rolloutInsideStore(realpathSync(join(codexHome, "sessions")), canonical) || !canonical.endsWith(".jsonl")) return null;
    return statSync(canonical).isFile() ? canonical : null;
  } catch { return null; }
}

/**
 * Whether a thread row names a rollout Codex compressed (0.171's age-based worker, `rollout/compress`): its `.jsonl.zst`
 * inside the store, or the `.jsonl` it was made from, gone, with that `.zst` beside it (Codex updates the row later).
 * Codex makes a compressed rollout plain again before it appends to it, so no running Codex writes one: it is no pane's
 * conversation, and a folder's list of threads is not the less complete for it.
 */
function compressedRollout(path: string, codexHome: string): boolean {
  try {
    const plain = withoutVerbatimPrefix(path).replace(/\.zst$/, "");
    if (!plain.endsWith(".jsonl") || existsSync(plain)) return false;
    // the row's own folder inside the store, and there a regular file Codex wrote (no link out of or into it) that
    // opens as a zstd frame
    const zst = join(realpathSync(nodePath.dirname(plain)), `${nodePath.basename(plain)}.zst`);
    if (!rolloutInsideStore(realpathSync(join(codexHome, "sessions")), zst) || !lstatSync(zst).isFile()) return false;
    const magic = Buffer.alloc(4);
    const fd = openSync(zst, "r");
    try { readSync(fd, magic, 0, 4, 0); } finally { closeSync(fd); }
    // Codex makes it plain again before it appends to it: a `.jsonl` back since the first look is a live rollout
    return magic.equals(ZSTD_MAGIC) && !existsSync(plain);
  } catch { return false; }
}
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

/** File access is constrained by canonical paths, including symlink targets. */
export function codexRolloutPath(path: string, codexHome: string): string | null {
  try {
    const canonical = storeRolloutPath(path, codexHome);
    if (canonical === null) return null;
    const header = rolloutMetaLine(canonical);
    // A child Codex can be in the foreground process group too. Its rollout
    // is not the conversation of the parent TUI.
    if (header === null || !interactiveCodexRollout(header.payload, nodePath.basename(canonical))) return null;
    return canonical;
  } catch (error) {
    // another file than the one the read is bound to: pending, not a file that is no rollout
    if (error instanceof ConversationReadPending) throw error;
    return null;
  }
}

export function readRange(path: string, start: number, end: number): string {
  // refused where a read bound the path to another file (openBound)
  const fd = openBound(path);
  try {
    const buffer = Buffer.alloc(Math.max(0, end - start));
    const length = readSync(fd, buffer, 0, buffer.length, start);
    const text = buffer.subarray(0, length).toString("utf8");
    return start > 0 ? text.slice(text.indexOf("\n") + 1) : text;
  } finally { closeSync(fd); }
}

export interface QueuedQuestion { key: string; title: string; options: string[] }

const QUESTION_SCAN_BYTES = 4 * 1024 * 1024;
const questionScans = new Map<string, { ino: number; size: number; cut: boolean; asked: QueuedQuestion[]; answered: Set<string> }>();

/**
 * The questions a rollout asked with request_user_input_async and holds no answer for,
 * oldest first. A question skipped in the TUI leaves no record, so a caller takes as
 * many of the newest as the TUI shows waiting. Only bytes appended since the last call
 * are read (the first call reads the last 4MB, without blocking), and only lines naming
 * the tool parsed.
 */
export function unansweredCodexQuestions(path: string): Promise<QueuedQuestion[]> {
  const running = questionScansInFlight.get(path);
  if (running) return running;
  const scan = scanQuestions(path).finally(() => questionScansInFlight.delete(path));
  questionScansInFlight.set(path, scan);
  return scan;
}

const questionScansInFlight = new Map<string, Promise<QueuedQuestion[]>>();

async function scanQuestions(path: string): Promise<QueuedQuestion[]> {
  const stat = statSync(path);
  const known = questionScans.get(path);
  const scan = known && known.ino === stat.ino && stat.size >= known.size
    ? { ...known, asked: [...known.asked], answered: new Set(known.answered) }
    : { ino: stat.ino, size: Math.max(0, stat.size - QUESTION_SCAN_BYTES), cut: stat.size > QUESTION_SCAN_BYTES, asked: [] as QueuedQuestion[], answered: new Set<string>() };
  if (stat.size > scan.size) {
    const bytes = Buffer.from(await Bun.file(path).slice(scan.size, stat.size).arrayBuffer());
    const end = bytes.lastIndexOf(0x0a) + 1;
    let text = bytes.subarray(0, end).toString("utf8");
    if (scan.cut && end > 0) { text = text.slice(text.indexOf("\n") + 1); scan.cut = false; }
    for (const line of text.split("\n")) {
      if (!line.includes("request_user_input_async")) continue;
      let entry: RecordValue;
      try { entry = record(JSON.parse(line)); } catch { continue; }
      if (entry.type !== "response_item") continue;
      const payload = record(entry.payload);
      if (payload.type === "function_call" && payload.name === "request_user_input_async") {
        let args: RecordValue = {};
        try { args = record(JSON.parse(string(payload.arguments))); } catch { continue; }
        const questions = Array.isArray(args.questions) ? args.questions.map(record) : [];
        questions.forEach((question, index) => scan.asked.push({
          key: `${string(payload.call_id)}:${index}`,
          title: string(question.title) || string(question.question),
          options: Array.isArray(question.options)
            ? question.options.map((option) => typeof option === "string" ? option : string(record(option).label)).filter(Boolean)
            : [],
        }));
      } else if (payload.type === "message" && payload.role === "user") {
        const reply = contentText(payload.content).trim().match(/^<send_user_message_question_reply>\s*([\s\S]*?)\s*<\/send_user_message_question_reply>$/);
        let items: unknown = [];
        try { items = JSON.parse(reply?.[1] ?? "[]"); } catch { continue; }
        for (const item of Array.isArray(items) ? items : []) {
          // questionItemId: ["request_user_input_async", call id, question index]
          let id: unknown;
          try { id = JSON.parse(string(record(item).questionItemId)); } catch { continue; }
          if (Array.isArray(id) && typeof id[1] === "string" && Number.isInteger(id[2])) scan.answered.add(`${id[1]}:${id[2]}`);
        }
      }
    }
    scan.size += end;
  }
  questionScans.delete(path);
  questionScans.set(path, scan);
  if (questionScans.size > 16) questionScans.delete(questionScans.keys().next().value!);
  return scan.asked.filter((question) => !scan.answered.has(question.key));
}

const readdir = (path: string): string[] => { try { return readdirSync(path); } catch { return []; } };

export interface HistorySegment { path: string; end: number; identity?: FileIdentity }

const historyChains = new Map<string, { chain: HistorySegment[]; complete: boolean; at: number; live: FileIdentity | undefined }>();
const INCOMPLETE_CHAIN_MS = 30_000;

export function forgetHistoryChains(): void {
  historyChains.clear();
}

export function forgetHistoryChain(path: string): void {
  historyChains.delete(path);
}

export function forgetCodexStateFor(path: string): void {
  historyChains.delete(path);
  questionScans.delete(path);
  questionScansInFlight.delete(path);
}

export function forgetAllCodexState(): void {
  historyChains.clear();
  questionScans.clear();
  questionScansInFlight.clear();
  linesBeforeCut.clear();
}

const linesBeforeCut = new Map<string, number>();

function countLines(path: string, end: number): number {
  const stat = statSync(path);
  const key = `${stat.dev}:${stat.ino}:${end}`;
  const known = linesBeforeCut.get(key);
  if (known !== undefined) return known;
  const fd = openBound(path);
  let lines = 0;
  try {
    const buffer = Buffer.alloc(16 * 1024 * 1024);
    for (let offset = 0; offset < end;) {
      const length = readSync(fd, buffer, 0, Math.min(buffer.length, end - offset), offset);
      if (length === 0) break;
      for (let index = buffer.indexOf(0x0a, 0); index !== -1 && index < length; index = buffer.indexOf(0x0a, index + 1)) lines += 1;
      offset += length;
    }
  } finally { closeSync(fd); }
  linesBeforeCut.set(key, lines);
  if (linesBeforeCut.size > 256) linesBeforeCut.delete(linesBeforeCut.keys().next().value!);
  return lines;
}

function byteAt(path: string, offset: number): number | null {
  const fd = openBound(path);
  try {
    const buffer = Buffer.alloc(1);
    return readSync(fd, buffer, 0, 1, offset) === 1 ? buffer[0]! : null;
  } finally { closeSync(fd); }
}

function firstOrdinal(header: RecordValue): number {
  const ordinal = record(header.history_base).end_ordinal_exclusive;
  return typeof ordinal === "number" && Number.isSafeInteger(ordinal) && ordinal > 0 ? ordinal : 0;
}

/**
 * Does `path` hold a cut at (ordinal, byte)? Every record is one line and a rollout's
 * ordinals start at its own first ordinal, so the cut must end a line with exactly
 * `ordinal - first` lines before it (checked on a three-rollout Codex 0.156 chain
 * against the turn offsets in its thread_history_1.sqlite).
 */
function holdsCut(path: string, ordinal: number, end: number): boolean {
  let header: RecordValue | null;
  try { header = rolloutHeader(path); } catch (error) { if (error instanceof ConversationReadPending) throw error; return false; }
  if (header === null) return false;
  const lines = ordinal - firstOrdinal(header);
  if (lines <= 0 || (statSync(path, { throwIfNoEntry: false })?.size ?? 0) < end || byteAt(path, end - 1) !== 0x0a) return false;
  return countLines(path, end) === lines;
}

/** Every rollout of a thread: rollout-<time>-<thread>.jsonl and its rollout-<time>-<thread>_<segment>.jsonl. */
function threadRollouts(home: string, threadId: string): string[] {
  const sessions = join(home, "sessions");
  return readdir(sessions).flatMap((year) => readdir(join(sessions, year)).flatMap((month) =>
    readdir(join(sessions, year, month)).flatMap((day) => readdir(join(sessions, year, month, day))
      .filter((name) => name.endsWith(`-${threadId}.jsonl`) || name.includes(`-${threadId}_`))
      .map((name) => join(sessions, year, month, day, name)))));
}

/**
 * Paginated rollouts (Codex 0.156) do not copy history. A backtrack or fork starts
 * a new file whose session_meta.history_base names what it continues by thread,
 * ordinal and byte: the same thread before a backtrack, the parent after a fork.
 * The bytes past that cut are the turns the backtrack discarded. A thread can have
 * several rollouts (one per backtrack) and a later backtrack can cut into any of
 * them, so the one that continues is the one that holds the cut (holdsCut), never
 * guessed from names or sizes. A chain that stops at a cut no file holds shows
 * less history rather than the wrong one, and is looked up again next time.
 */
function historyChain(path: string, home: string): HistorySegment[] {
  const now = statSync(path, { throwIfNoEntry: false });
  const live = now === undefined ? undefined : { dev: now.dev, ino: now.ino };
  const cached = historyChains.get(path);
  const same = cached?.live !== undefined && cached.live.dev === live?.dev && cached.live.ino === live.ino;
  if (cached && same && (cached.complete || Date.now() - cached.at < INCOMPLETE_CHAIN_MS)) return cached.chain;
  const remember = (chain: HistorySegment[], complete: boolean): HistorySegment[] => {
    historyChains.delete(path);
    historyChains.set(path, { chain, complete, at: Date.now(), live });
    if (historyChains.size > 64) historyChains.delete(historyChains.keys().next().value!);
    return chain;
  };
  const chain: HistorySegment[] = [];
  let current = path;
  for (let depth = 0; depth < 32; depth++) {
    let base: RecordValue;
    // an earlier rollout's header is read from the file it was when it was weighed below
    const weighed = chain.at(-1);
    try { base = record((weighed?.identity ? readBound([[current, weighed.identity]], () => rolloutHeader(current)) : rolloutHeader(current))?.history_base); }
    catch (error) { if (error instanceof ConversationReadPending) throw error; return remember(chain, false); }
    const threadId = string(base.thread_id);
    const ordinal = base.end_ordinal_exclusive;
    const end = base.end_byte_offset;
    if (Object.keys(base).length === 0) return remember(chain, true);
    if (!UUID.test(threadId) || typeof ordinal !== "number" || !Number.isSafeInteger(ordinal)
      || typeof end !== "number" || !Number.isSafeInteger(end) || end <= 0) return remember(chain, false);
    // Each candidate is weighed as the file its path names now: an open finding another there (a folder
    // swapped in around it) leaves the chain unresolved and unremembered, pending (openBound).
    const holders = threadRollouts(home, threadId).flatMap((candidate) => {
      let identity: FileIdentity, canonical: string;
      try { identity = statSync(candidate); canonical = realpathSync(candidate); } catch { return []; }
      return readBound([[candidate, identity], [canonical, identity]], () => {
        const resolved = codexRolloutPath(candidate, home);
        return resolved !== null && resolved !== current && !chain.some((segment) => segment.path === resolved)
          && holdsCut(resolved, ordinal, end) ? [{ path: resolved, identity }] : [];
      });
    });
    if (holders.length !== 1) return remember(chain, false);
    chain.push({ path: holders[0]!.path, end, identity: { dev: holders[0]!.identity.dev, ino: holders[0]!.identity.ino } });
    current = holders[0]!.path;
  }
  return remember(chain, false);
}

function liveChain(path: string, home: string): HistorySegment[] {
  const chain = historyChain(path, home);
  if (chain.every((segment) => {
    const now = statSync(segment.path, { throwIfNoEntry: false });
    return now !== undefined && now.dev === segment.identity?.dev && now.ino === segment.identity.ino;
  })) return chain;
  forgetHistoryChain(path);
  return historyChain(path, home);
}

function chainComplete(path: string, home: string): boolean {
  liveChain(path, home);
  return historyChains.get(path)?.complete === true;
}

export function codexHistorySegments(path: string, home = defaultCodexHome()): HistorySegment[] {
  return [...liveChain(path, home)].reverse().concat({ path, end: statSync(path).size });
}

/**
 * A rollout can reach hundreds of MB while the chat
 * shows only its latest turns, so nothing before the budget is read.
 */
export function codexHistoryTail(path: string, budget: number, home = defaultCodexHome()): string {
  const chunks: string[] = [];
  let remaining = budget;
  for (const segment of [{ path, end: statSync(path).size }, ...liveChain(path, home)]) {
    if (remaining <= 0) break;
    const start = Math.max(0, segment.end - remaining);
    chunks.unshift(readRange(segment.path, start, segment.end));
    remaining -= segment.end - start;
  }
  return chunks.join("\n");
}

const normalizeDisplay = (text: string): string => text.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");

const promptKey = (text: string): string => text.normalize("NFKC").replace(/^\s*\u203a/, "").replace(/\s+/g, "");

/**
 * One whose markdown Codex renders its own way (code, emphasis, links) is not found that way, and the
 * terminal stands in rather than a guess at how it rendered.
 */
const markedDisplay = (text: string): string => text.normalize("NFKC").replace(/\s+/g, "");

/** A tool's call as Codex titles it: a "•" line it starts with what it did or does. */
const CODEX_TOOL_CALL = /^\u2022 (?:Ran|You ran|Called|Explored|Searched|Waited|Running|Calling|Exploring|Searching|Waiting)(?:\s|$)/;

/**
 * A Codex screen cut at what was typed and what tools did: each prompt (a line Codex starts with
 * "›", a prompt sent or the input box, or an indented "↳", a message queued to be sent), each tool
 * call Codex shows (a "•" line it starts with what it did or does: "Ran", "You ran", "Called",
 * "Explored", "Searched", "Waited", "Running" and so on) and each tool's output (an indented "└"), with
 * the indented and blank lines each wraps onto, and the stretches between them. Neither a prompt nor a
 * tool's call or output is evidence of the conversation shown: any may quote any conversation's answer.
 */
function codexScreenParts(screen: string): { prompt: boolean; tool?: true; text: string }[] {
  const parts: { prompt: boolean; tool?: true; text: string }[] = [];
  for (const line of screen.split("\n")) {
    const last = parts.at(-1);
    // the input box is marked "»" at Ultra reasoning effort (Codex 0.164 on): a draft in it is no answer shown either
    const prompt = /^(?:[\u203a\u00bb]|\s*\u21b3(?:\s|$))/.test(line);
    // "You ran": a shell command the user ran from the composer, as Codex 0.163 titles it. An answer that
    // starts with one of these words is taken for a call too: telling them apart could show another's chat
    // Codex 0.174 folds the calls below commentary into one indented row behind a disclosure arrow ("\u25b8", "\u25be" when
    // opened, "\u2315" when the last call searched): "4 tool calls \u00b7 Ran x", "Ran 5 commands", or one call's own label
    // ("Running x", "Edited a.ts", an MCP tool's name), four spaces in where an answer wraps at two. That row and the
    // rows it wraps onto belong to the tool.
    const tool = !prompt && (/^\s+\u2514(?:\s|$)/.test(line) || /^ {4,}[\u25b8\u25be\u2315] \S/.test(line) || CODEX_TOOL_CALL.test(line));
    if (prompt || tool) parts.push({ prompt, ...(tool ? { tool } : {}), text: line });
    else if (last !== undefined && (last.prompt || last.tool) && /^(?:\s|$)/.test(line)) last.text += `\n${line}`;
    else if (last !== undefined && !last.prompt && !last.tool) last.text += `\n${line}`;
    else parts.push({ prompt: false, text: line });
  }
  return parts;
}

/**
 * What of an answer to look for on screen: its last 160 letters and digits. Codex shows a
 * markdown link as its label and the target relative to the cwd ("label (docs/x.md)" for
 * `[label](/repo/docs/x.md)`), so the text is cut at link targets, and the anchor is the end of
 * the last piece long enough. Without links, that is the end of the whole text. With the words
 * it is made of, for what another conversation's screen may show of it (mayShowWords).
 */
function answerAnchor(text: string): Anchor | null {
  // a link shows as its label, then its target its own way: the label's opening "[" is markdown, not text
  const pieces = cutAtLinkTargets(text).map((piece) => {
    const open = piece.target === "" ? -1 : piece.text.lastIndexOf("[");
    return open < 0 ? piece.text : piece.text.slice(0, open) + piece.text.slice(open + 1);
  });
  for (let index = pieces.length - 1; index >= 0; index--) {
    const anchor = normalizeDisplay(pieces[index]!).slice(-160);
    if (anchor.length >= 64 && new Set(anchor).size >= 12) {
      // the whole answer, both ends: each piece exactly, a link's target in the parentheses Codex shows it in
      const whole = new RegExp(`^${pieces.map((piece) => markedDisplay(piece).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\(.*\\)")}$`, "u");
      return { anchor, words: wordsEnding(pieces[index]!, anchor.length), marked: markedEnding(pieces[index]!, anchor.length), whole };
    }
  }
  return null;
}

/** A time of day as Codex writes one in that footer: "7:05 PM" (%-I:%M %p) or "19:05" (%H:%M), never an impossible one. */
const FOOTER_CLOCK = "(?:(?:1[0-2]|[1-9]):[0-5]\\d [AP]M|(?:[01]\\d|2[0-3]):[0-5]\\d)";
/**
 * The footer Codex draws below a finished turn, a line of its own: "Worked for 4s \u2022 7:05 PM", indented; for a
 * turn of another day the clock follows its date ("Oct 29 at 7:05 PM", "Oct 29, 2025 at 7:05 PM", Codex 0.166).
 */
const CODEX_TURN_FOOTER = new RegExp(`^[ \\t]*Worked for <?\\d+(?:ms|s|m|h)(?: \\d+(?:ms|s|m|h))*(?: \\u2022 (?:[A-Z][a-z]{2} \\d{1,2}(?:, \\d{4})? at )?${FOOTER_CLOCK})?[ \\t]*\\r?$`);

const endsInTurnFooter = (text: string): boolean => CODEX_TURN_FOOTER.test(text.trimEnd().split("\n").at(-1) ?? "");

const alnum = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const collapsed = (text: string): string => text.replace(/\s+/g, " ").trim();

/** A terminal soft wrap may split a word; spaces inside a rendered row still count. */
function completedRowsMatch(answer: string, screen: string): boolean {
  const expected = collapsed(answer);
  let offsets = new Set([0]);
  for (const row of screen.split("\n").map(collapsed).filter(Boolean)) {
    const next = new Set<number>();
    for (const at of offsets) {
      for (const start of at > 0 && expected[at] === " " ? [at, at + 1] : [at]) {
        if (expected.startsWith(row, start)) next.add(start + row.length);
      }
    }
    if (next.size === 0) return false;
    offsets = next;
  }
  return offsets.has(expected.length);
}

/** Codex repeats a bare URL's destination even when its label is already that URL. */
function codexShownText(nodes: InlineNode[], documentLabels?: ReadonlySet<string>): string | null {
  const rendered = (node: InlineNode): InlineNode => {
    if (node.type === "link" || node.type === "file") {
      const label = shownText(node.children);
      const target = node.type === "link" ? node.href : node.written ?? node.path;
      if (node.type === "file" && label?.trim() && documentLabels?.has(target)) return { type: "text", value: label };
      if (label === target) return { type: "text", value: `${label} (${target})` };
    }
    if (node.type === "strong" || node.type === "em" || node.type === "del") return { ...node, children: node.children.map(rendered) };
    return node;
  };
  return shownText(nodes.map(rendered), true);
}

function completedAnswerMatches(answer: string, screen: string, documentLabels?: ReadonlySet<string>): boolean {
  if (completedRowsMatch(answer, screen)) return true;
  const words: string[] = [];
  let table = false;
  for (const block of parseMarkdown(answer)) {
    if (block.type === "paragraph") {
      for (const line of block.lines) {
        const text = codexShownText(line, documentLabels);
        if (text === null) return false;
        words.push(text);
      }
    } else if (block.type === "table") {
      table = true;
      for (const row of [block.header, ...block.rows]) {
        const cells = row.map((cell) => codexShownText(cell, documentLabels));
        if (cells.some((cell) => cell === null)) return false;
        words.push(cells.join(" "));
      }
    } else if (block.type === "list" && block.ordered) {
      for (const [index, item] of block.items.entries()) {
        if (item.checked !== undefined || item.blocks?.length) return false;
        const text = codexShownText(item.content, documentLabels);
        if (text === null) return false;
        words.push(`${(block.start ?? 1) + index}. ${text}`);
      }
    } else return false;
  }
  const shown = table ? screen.split("\n").filter((line) => !/^[ \t─━]+$/.test(line)).join("\n") : screen;
  return completedRowsMatch(words.join(" "), shown);
}

// Codex 0.174 can open a Markdown document from its label. On a finished turn with its prompt in
// view, compare the full rendering with the paths shown, then with those document targets hidden.
function footedAnswerMatches(answer: string, screen: string): boolean {
  if (completedAnswerMatches(answer, screen)) return true;
  const labels = new Set(cutAtLinkTargets(answer).map(({ target }) => target.replace(/^<(.*)>$/u, "$1"))
    .filter((path) => /^(?:\/(?!\/)|[A-Za-z]:[\\/])[^?#\x00-\x1f\x7f]*\.(?:md|markdown)$/iu.test(path) && Buffer.byteLength(path) <= 4096));
  return labels.size > 0 && completedAnswerMatches(answer, screen, labels);
}

// Codex wraps notices at the pane width, including in the middle of a word. Match only the complete notice.
const CODEX_LIMIT_NOTICE_COMPACT = /^⚠weeklylimit:(?:100|\d{1,2})%left(?:·resetsat(?:1[0-2]|[1-9]):[0-5]\d[AP]Mon\d{1,2}[A-Z][a-z]{2})?·\/status$/;
const CODEX_LIMIT_HEADS_UP_COMPACT = /^⚠Headsup,youhavelessthan(?:100|\d{1,2})%ofyourweeklylimitleft\.Run\/statusforabreakdown\.$/;

function noticeStart(rows: readonly { line: string }[], end: number, kind: "limit" | "heads-up"): number {
  for (let start = end; start >= Math.max(0, end - 4); start--) {
    const joined = rows.slice(start, end + 1).map(({ line }) => line.trim()).join("").replace(/\s/g, "");
    if (kind === "limit" ? CODEX_LIMIT_NOTICE_COMPACT.test(joined) : CODEX_LIMIT_HEADS_UP_COMPACT.test(joined)) return start;
  }
  return end + 1;
}

/**
 * Where a screen shows Codex's last turn finished, as the row of its completed-turn footer (CODEX_TURN_FOOTER):
 * what the turn ended on directly above it, one blank line between, then only blank lines (and Codex's own
 * notices) down to Codex's composer idle and empty ("›" alone or with its placeholder) with nothing below
 * it but Codex's own status rows (FOOTER, at most four, the model row with the rows a long title wraps it onto). Null when the screen shows no such turn: one still under
 * way, a message sent since, or a read cut before the composer.
 */
function idleTurnFooter(lines: readonly string[]): number | null {
  const rows = lines.map((line, at) => ({ line, at })).filter(({ line }) => line.trim() !== "");
  // the composer's mark is "»" at Ultra reasoning effort (Codex 0.164 on)
  const composer = rows.length - 1 - [...rows].reverse().findIndex(({ line }) => /^[\u203a\u00bb]/.test(line));
  if (composer >= rows.length || !/^[\u203a\u00bb](?:\s+Ask Codex to do anything)?$/.test(rows[composer]!.line.trim())) return null;
  // Codex 0.174 draws the input box with matching top and bottom rules when its background is unset.
  const at = rows[composer]!.at;
  const top = lines[at - 1]?.trimEnd();
  const bordered = top !== undefined && /^─+$/.test(top) && lines[at + 1]?.trimEnd() === top;
  const status: { line: string; at: number }[] = [];
  for (const row of rows.slice(composer + (bordered ? 2 : 1))) {
    // a conversation's title ends the model row, and the pane wraps it onto the rows right under it, indented as it is (#5552)
    const last = status.at(-1);
    const indent = (line: string) => line.length - line.trimStart().length;
    if (last !== undefined && row.at === last.at + 1 && MODEL_ROW.test(last.line.trim()) && !FOOTER.test(row.line.trim()) && indent(row.line) > 0 && indent(row.line) === indent(last.line)) {
      status[status.length - 1] = { line: last.line + " " + row.line.trim(), at: row.at };
    } else status.push({ ...row });
  }
  if (status.length === 0 || status.length > 4 || !status.every(({ line }) => FOOTER.test(line.trim()))) return null;
  let before = composer - (bordered ? 2 : 1);
  const notices = new Set<string>();
  for (let count = 0; count < 3; count++) {
    let removed = false;
    for (const kind of ["limit", "heads-up"] as const) {
      const start = notices.has(kind) ? before + 1 : noticeStart(rows, before, kind);
      if (start <= before) { notices.add(kind); before = start - 1; removed = true; break; }
    }
    if (removed) continue;
    if (!notices.has("background") && /^\s*[1-9]\d* background terminals? running · \/ps to view · \/stop to close\s*$/.test(rows[before]?.line ?? "")) {
      notices.add("background"); before--; continue;
    }
    break;
  }
  const footer = rows[before];
  if (footer === undefined || !CODEX_TURN_FOOTER.test(footer.line)) return null;
  const index = footer.at;
  return index < 2 || lines[index - 1]!.trim() !== "" || lines[index - 2]!.trim() === "" ? null : index;
}

/**
 * The answer a screen shows Codex finished last (idleTurnFooter), with the prompt of its turn, both
 * whitespace-collapsed: an answer block (its "•" line and the indented lines it wraps onto) directly above
 * that footer. Its prompt begins at the last "›" line above it, and nothing on screen tells where it ends: the
 * rows below it, indented or blank, up to the next row at the start of a line (`rows`, as drawn; the first without
 * its "›") may be the rows it wraps onto and its further paragraphs, or something Codex drew under it (a code block
 * the assistant printed first has no bullet either). So every row it may end on is a reading of it (`prompts`,
 * shortest first), and a conversation asked any of them may be the one shown: read to its first blank row alone,
 * the conversation asked just that paragraph owned the turn of one asked all of it; read to the cell's end alone,
 * the one asked the prompt with those rows pasted under it did.
 */
function footedAnswer(screen: string): { text: string; prompts: string[]; rows: string[] } | null {
  const lines = screen.split("\n").map((line) => line.replace(/\r$/, ""));
  const index = idleTurnFooter(lines);
  if (index === null) return null;
  let start = index - 2;
  while (start > 0 && /^(?:\s|$)/.test(lines[start]!)) start--;
  if (!lines[start]!.startsWith("\u2022 ")) return null;
  let prompt = start - 1;
  while (prompt >= 0 && !lines[prompt]!.startsWith("\u203a")) prompt--;
  if (prompt < 0) return null;
  let end = prompt + 1;
  while (end < start && /^(?:\s|$)/.test(lines[end]!)) end++;
  const rows = lines.slice(prompt, end);
  rows[0] = rows[0]!.slice(1);
  const prompts = rows.flatMap((row, at) => row.trim() === "" ? [] : [collapsed(rows.slice(0, at + 1).join("\n"))]).filter((reading) => alnum(reading) !== "");
  return { text: lines.slice(start, index - 1).join("\n").slice(2).trim(), prompts, rows };
}

/** An answer without the fence lines of its code blocks, which Codex does not draw: the code between them shows as written. */
function withoutFences(text: string): string {
  const kept: string[] = [];
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    // (the backtick as \x60: the convention tests' scanner pairs backticks as template literals)
    const mark = /^\s*(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (mark !== undefined && fence === null) { fence = mark; continue; }
    if (mark !== undefined && fence !== null && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) { fence = null; continue; }
    kept.push(line);
  }
  return kept.join("\n");
}

function lastFinishedAnswer(rollout: string): string | null {
  let last: string | null = null;
  for (const line of rollout.split("\n")) {
    if (!line.includes('"task_complete"')) continue;
    try {
      const payload = (JSON.parse(line) as { payload?: Record<string, unknown> }).payload ?? {};
      if (payload["type"] === "task_complete") last = typeof payload["last_agent_message"] === "string" ? payload["last_agent_message"] : null;
    } catch {}
  }
  return last;
}

export type CodexTurnEnd = "failed" | "answered" | "running" | null;

/**
 * How a rollout's last turn stands: `failed` when Codex recorded an error on its end (task_complete), `running` when a
 * turn began after the last end (task_started: a retry whose end is not written yet). An end that names another turn
 * than the one begun last (a sub-agent's) is not this turn's, as the chat reads it (createCodexTranscriptParser).
 */
export function codexTurnEnd(rollout: string): CodexTurnEnd {
  let end: CodexTurnEnd = null;
  let active: string | undefined;
  for (const line of rollout.split("\n")) {
    if (!line.includes('"task_started"') && !line.includes('"task_complete"') && !line.includes('"turn_complete"') && !line.includes('"turn_aborted"')) continue;
    try {
      const entry = JSON.parse(line) as { type?: unknown; payload?: Record<string, unknown> };
      const type = entry.payload?.["type"];
      if (entry.type !== "event_msg") continue;
      const turn = string(entry.payload?.["turn_id"]) || undefined;
      if (type === "task_started") { active = turn; end = "running"; continue; }
      if (type !== "task_complete" && type !== "turn_complete" && type !== "turn_aborted") continue;
      const root = string(entry.payload?.["root_turn_id"]) || undefined;
      if (active !== undefined ? turn !== undefined && turn !== active : turn !== undefined && root !== undefined && turn !== root) continue;
      end = type === "task_complete" && string(record(entry.payload?.["error"]).message) !== "" ? "failed" : "answered";
    } catch {}
  }
  return end;
}

export async function codexLastTurnEnd(path: string, tailBytes = 256 * 1024): Promise<CodexTurnEnd> {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    const start = Math.max(0, size - tailBytes);
    const buffer = Buffer.alloc(size - start);
    await handle.read(buffer, 0, buffer.length, start);
    return codexTurnEnd(buffer.toString("utf8"));
  } finally {
    await handle.close();
  }
}

const TURN_RECORDS = ['"task_started"', '"turn_started"', '"task_complete"', '"turn_complete"', '"turn_aborted"', '"user_message"', '"agent_message"', '"item_completed"', '"assistant"'];

/**
 * Whether a rollout's read ends inside a turn: one begun (task_started, or what an older Codex records of one: a
 * prompt, an answer) and not ended since (task_complete, turn_aborted). Its screen may show an answer the rollout
 * does not hold yet: Codex writes one only once it is complete (turnAfter).
 */
function turnUnderWay(rollout: string): boolean | null {
  let open: boolean | null = null;
  for (const line of rollout.split("\n")) {
    if (!TURN_RECORDS.some((marker) => line.includes(marker))) continue;
    try {
      const entry = JSON.parse(line) as { type?: unknown; payload?: Record<string, unknown> };
      const payload = entry.payload ?? {};
      const type = payload["type"];
      if (entry.type === "event_msg" && (type === "task_complete" || type === "turn_complete" || type === "turn_aborted")) open = false;
      else if (entry.type === "event_msg" && (type === "task_started" || type === "turn_started" || type === "user_message" || type === "agent_message"
        || type === "item_completed" && (payload["item"] as { type?: unknown } | undefined)?.type === "UserMessage")
        || entry.type === "response_item" && type === "message" && payload["role"] === "assistant" && payload["channel"] !== "analysis") open = true;
    } catch {}
  }
  return open;
}

function withoutParens(text: string): string {
  let out = text;
  for (let pass = 0; pass < 4; pass++) {
    const next = out.replace(/\([^()]*\)/g, "");
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * The letters of a text, without what a screen may draw another way than a rollout records it: a parenthesized
 * stretch (a link's target, which Codex draws after its label, relative to the folder: "the runbook
 * (docs/runbook.md)" for `[the runbook](/repo/docs/runbook.md)`), a named entity, a task mark, a tag, every
 * digit (a list Codex numbers itself, a location it writes its own way) and the case of its letters. An autolink
 * (`<https://…>`, `<a@b.c>`) is no tag: Codex draws its address, so its letters stay.
 */
const bareLetters = (text: string): string => withoutParens(text).replace(/&[A-Za-z][A-Za-z0-9]{1,31};|\[[ xX]\]|<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>\n]{0,40})?\/?>/g, "")
  .normalize("NFKC").toLowerCase().replace(/[^\p{L}]/gu, "");

const unescaped = (json: string): string => json.replace(/\\(?:u([0-9a-fA-F]{4})|([\s\S]))/g, (_escape, hex: string | undefined, char: string) =>
  hex !== undefined ? String.fromCharCode(Number.parseInt(hex, 16)) : char === "n" ? "\n" : char === "t" ? "\t" : char === "r" || char === "b" || char === "f" ? " " : char);

const SIGN_ENTITY = /&(?:amp|lt|gt|quot|apos|nbsp|ensp|emsp|thinsp|middot|bull|hellip|mdash|ndash|lsquo|rsquo|ldquo|rdquo|laquo|raquo|larr|rarr|uarr|darr|harr|times|divide|plusmn|deg|sect|para|copy|reg|cent|pound|euro|yen|shy|zwj|zwnj);/g;

function shownForms(text: string): string[] {
  const forms = [text];
  const add = (form: string) => { if (form !== text && !forms.includes(form)) forms.push(form); };
  if (text.includes("&#") || text.includes("%")) add(decoded(text));
  if (text.includes("][") || text.includes("]:") || text.includes("#L")) add(shownMarkup(text));
  if (text.includes("<oai-mem-citation>")) add(withoutMemoryCitations(text));
  return forms;
}

/**
 * With `words` (the words the text shown ends on, their letters alone: Codex numbers a list itself), a record that
 * holds every one of them counts as well (mayShowWords, as loadedConversation weighs what another conversation may
 * show): Codex draws some answers so that no stretch of the screen is in their record, its words in another order
 * or said again (a table's rows as records, its cells wrapped side by side, a named entity as a letter).
 */
function saidAnywhere(rollout: string, letters: string, bare: string, words: readonly string[] | null = null): boolean {
  let said = "";
  const ends: number[] = [];
  let stripped = "";
  const weigh = (text: string) => {
    for (const form of shownForms(text)) {
      const pieces = saidText(form);
      said += pieces.join("") + (pieces.length > 1 ? normalizeDisplay(form) : "") + (form.includes("&") ? entityForm(form.replace(SIGN_ENTITY, " ")) : "");
      // (the backtick as \x60: the convention tests' scanner pairs backticks as template literals)
      stripped += bareLetters(form.includes("\x60\x60\x60") || form.includes("~~~") ? withoutFences(form) : form);
    }
  };
  for (const line of rollout.split("\n")) {
    const record = parseJson(line);
    if (record !== undefined) for (const text of deepStrings(record)) weigh(text);
    // its escapes read once, and twice: a tool's output is JSON in a string
    else if (line.trim() !== "") for (const text of new Set([line, unescaped(line), unescaped(unescaped(line))])) weigh(text);
    if (said.length > (ends.at(-1) ?? 0)) ends.push(said.length);
  }
  return holdsStretch(said, letters) || holdsStretch(stripped, bare) || words !== null && mayShowWords(words, { text: said, ends });
}

/**
 * Whether `said` holds a stretch of `shown`: all of it when it is short, else any 48 of its characters, taken
 * every 16. What Codex draws another way than a rollout records it changes a letter here and there (an entity
 * that is a letter, a mark), not every stretch: a conversation that holds any stretch of the text shown may be
 * the one that said it.
 */
function holdsStretch(said: string, shown: string): boolean {
  if (shown.length <= 48) return shown !== "" && said.includes(shown);
  for (let at = 0; at + 48 <= shown.length; at += 16) if (said.includes(shown.slice(at, at + 48))) return true;
  return said.includes(shown.slice(-48));
}

interface Told { any: boolean; footerEnded: boolean; users: string[]; lastAnswer: string | undefined }

interface ReadFacts {
  turn?: { open: boolean | null };
  ended?: { answer: string | null };
  last?: { turn: { asked: string | null; answer: string; turn: string } | null };
  finished?: string[];
  asked?: string[];
  unfinished?: boolean;
  told?: Told;
  said: Map<string, boolean>;
}
const readFacts = new Map<string, ReadFacts>();
const readStamps = new WeakMap<object, { text: string; stamp: string }>();

function stampOf(candidate: { path: string; text: string }): string {
  const known = readStamps.get(candidate);
  if (known !== undefined && known.text === candidate.text) return known.stamp;
  const stamp = `${candidate.text.length}:${Bun.hash(candidate.text)}`;
  readStamps.set(candidate, { text: candidate.text, stamp });
  return stamp;
}

function factsOf(candidate: { path: string; text: string }): ReadFacts {
  const stamp = stampOf(candidate);
  const facts = readFacts.get(stamp) ?? { said: new Map<string, boolean>() };
  readFacts.delete(stamp);
  readFacts.set(stamp, facts);
  if (readFacts.size > 128) readFacts.delete(readFacts.keys().next().value!);
  return facts;
}

type Candidate = { path: string; text: string };
const turnOf = (candidate: Candidate): boolean | null => (factsOf(candidate).turn ??= { open: turnUnderWay(candidate.text) }).open;
const endedOn = (candidate: Candidate): string | null => (factsOf(candidate).ended ??= { answer: lastFinishedAnswer(candidate.text) }).answer;
const lastTurnOf = (candidate: Candidate): { asked: string | null; answer: string; turn: string } | null => (factsOf(candidate).last ??= { turn: lastFinishedTurn(candidate.text) }).turn;
const finishedOf = (candidate: Candidate): string[] => factsOf(candidate).finished ??= finishedAnswerTexts(candidate.text);
const askedOf = (candidate: Candidate): string[] => factsOf(candidate).asked ??= askedPrompts(candidate.text);
const unfinishedOf = (candidate: Candidate): boolean => factsOf(candidate).unfinished ??= endsOnUnfinishedAnswer(candidate.text);
function toldOf(candidate: Candidate): Told {
  const facts = factsOf(candidate);
  if (facts.told === undefined) {
    const turns = turnsOf(candidate);
    const answers = answersOf(turns);
    facts.told = {
      any: turns.length > 0,
      footerEnded: answers.some(endsInTurnFooter),
      users: turns.filter((turn) => turn.role === "user").map((turn) => alnum(turn.parts.filter((part) => part.kind === "text").map((part) => part.text).join("\n"))),
      lastAnswer: answers.at(-1),
    };
  }
  return facts.told;
}

const underWay = (candidate: Candidate, whole: (path: string) => boolean): boolean => turnOf(candidate) ?? !whole(candidate.path);

function saidBy(candidate: Candidate, letters: string, bare: string, words: readonly string[] | null): boolean {
  const { said } = factsOf(candidate);
  const asked = `${letters}\0${bare}\0${words === null ? "" : words.join(" ")}`;
  let known = said.get(asked);
  if (known === undefined) {
    known = saidAnywhere(candidate.text, letters, bare, words);
    said.set(asked, known);
    if (said.size > 8) said.delete(said.keys().next().value!);
  }
  return known;
}

const saidInLeads = new Map<string, boolean>();
function saidInLead(lead: string, letters: string, bare: string, words: readonly string[] | null): boolean {
  const asked = `${lead.length}:${Bun.hash(lead)}\0${letters}\0${bare}\0${words === null ? "" : words.join(" ")}`;
  const known = saidInLeads.get(asked) ?? saidAnywhere(lead, letters, bare, words);
  saidInLeads.delete(asked);
  saidInLeads.set(asked, known);
  if (saidInLeads.size > 256) saidInLeads.delete(saidInLeads.keys().next().value!);
  return known;
}

const askedAsShown = (asked: string, rows: readonly string[]): boolean => rows.some((row, at) => row.trim() !== "" && completedRowsMatch(asked, rows.slice(0, at + 1).join("\n")));

/**
 * The conversation whose last finished answer the screen shows above the footer of its last turn, where
 * matchCodexTranscript cannot read it (#3262 case 1): an answer longer than the screen, whose start has scrolled
 * off, or one with a code block, whose fences Codex does not draw. A Codex TUI on the shared app-server daemon
 * holds no rollout open and herdr may report no thread for it, so only its screen binds it.
 */
export function footedTailTranscript(screen: string, candidates: { path: string; text: string }[], owners: ReadonlySet<string>, wholeRead: (path: string) => boolean = () => false,
  leads: () => { path: string; text: string }[] = () => []): string | null {
  const header = screen.lastIndexOf("OpenAI Codex (v");
  const lines = footedView(header < 0 ? screen : screen.slice(header)).split("\n").map((line) => line.replace(/\r$/, ""));
  const footer = idleTurnFooter(lines);
  if (footer === null) return null;
  let above = footer - 1;
  while (above >= 0 && !CODEX_TURN_FOOTER.test(lines[above]!)) above--;
  const parts = codexScreenParts(lines.slice(above + 1, footer - 1).join("\n"));
  const block = parts.at(-1);
  if (block === undefined || block.prompt || block.tool) return null;
  const rows = block.text.split("\n");
  let start = rows.length - 1;
  while (start >= 0 && /^(?:\s|$)/.test(rows[start]!)) start--;
  const whole = start >= 0;
  if (whole ? !rows[start]!.startsWith("• ") : header >= 0 || above >= 0 || parts.length !== 1) return null;
  const drawn = whole ? rows.slice(start).join("\n").slice(2) : block.text;
  const shown = markedDisplay(drawn);
  const letters = normalizeDisplay(shown);
  if (letters.length < 64 || new Set(letters).size < 12) return null;
  if (candidates.some((candidate) => finishedOf(candidate).some(endsInTurnFooter))) return null;
  const fits = (answer: string) => { const recorded = markedDisplay(withoutFences(answer)); return whole ? recorded === shown : recorded.endsWith(shown); };
  const found = candidates.filter((candidate) => { const answer = endedOn(candidate); return answer !== null && fits(answer); });
  const own = found[0];
  if (found.length !== 1 || own === undefined || !owners.has(own.path)) return null;
  const footed = whole ? footedAnswer(lines.join("\n")) : null;
  if (footed !== null) {
    const turn = footedTurnOwner(footed, candidates, [], owners, fits);
    if (turn === null || turn.path !== own.path || !askedAsShown(turn.asked, footed.rows) || turn.askedElsewhere(true)) return null;
  }
  if (candidates.some((candidate) => underWay(candidate, wholeRead))) return null;
  const anchor = letters.slice(-160);
  const bare = bareLetters(drawn).slice(-160);
  if (bare.length < 48) return null;
  // Where no prompt on screen tells whose turn this is, a read that holds every word of the end shown counts too:
  // the pane's own answer may be drawn with no stretch of its record left (saidAnywhere), and another
  // conversation that ended on the text as drawn would be the only one that fits
  // (its letters alone, outside parentheses, as `bare` is read: a list Codex numbers itself shows figures its record
  // does not hold, and what Codex draws in parentheses after a link may be in no record, a "mailto:")
  const words = footed === null ? wordsEnding(withoutParens(drawn), anchor.length, /[^\p{L}]+/u) : null;
  if (candidates.some((candidate) => candidate.path !== own.path && saidBy(candidate, anchor, bare, words))) return null;
  return leads().some((lead) => lead.path !== own.path && saidInLead(lead.text, anchor, bare, words)) ? null : own.path;
}

function finishedAnswerTexts(rollout: string): string[] {
  return rollout.split("\n").flatMap((line) => {
    if (!line.includes('"task_complete"')) return [];
    try {
      const payload = (JSON.parse(line) as { payload?: Record<string, unknown> }).payload ?? {};
      return payload["type"] === "task_complete" && typeof payload["last_agent_message"] === "string" ? [payload["last_agent_message"]] : [];
    } catch { return []; }
  });
}

/** A hook's message as Codex draws it under an answer: "↳ Hook · ...", wrapped at the terminal's edge. */
const HOOK_ROW = /^\s*↳ Hook · /;
/** Codex's hint row under the composer ("← for agents · ? for shortcuts"), which a narrow pane cuts short. */
const HINT_ROW = /^\s*(?:←|\?\s+for\b)/;

/**
 * A screen as the footer paths read it, as the reporter of #3262 saw it live (2026-11-07, Codex 0.164): without
 * the hooks' messages Codex draws between an answer and its footer (a Stop hook's: each "↳ Hook ·" row, the
 * lines it wraps onto up to the next blank line, and that blank line), and without the hint row under the idle
 * composer, which a split pane cuts ("? for shortcu") so FOOTER no longer reads it. The model row (FOOTER) must
 * still be there. An answer may hold a paragraph shaped like a hook row, drawn the same way: what is left then
 * reads as a shorter answer, which binds nothing by itself (the conversation that gave the whole answer was asked
 * the prompt shown, and keeps any other from owning the turn: footedTurnOwner).
 */
function footedView(screen: string): string {
  const lines = screen.split("\n");
  let composer = -1;
  for (let at = lines.length - 1; at >= 0; at--) if (/^[›»]/.test(lines[at]!)) { composer = at; break; }
  const kept: string[] = [];
  for (let at = 0; at < lines.length; at++) {
    if (composer >= 0 && at > composer && HINT_ROW.test(lines[at]!)) continue;
    if (!HOOK_ROW.test(lines[at]!)) { kept.push(lines[at]!); continue; }
    while (at + 1 < lines.length && lines[at + 1]!.trim() !== "") at++;
    if (at + 1 < lines.length) at++;
  }
  return kept.join("\n");
}

export function footedShortTranscript(screen: string, candidates: { path: string; text: string }[], owners: ReadonlySet<string>, whole: (path: string) => boolean = () => false): string | null {
  const footed = footedAnswer(footedView(screen.slice(Math.max(0, screen.lastIndexOf("OpenAI Codex (v")))));
  if (footed === null) return null;
  const shown = alnum(footed.text);
  if (shown === "" || footed.prompts.length === 0) return null;
  const weighed = candidates.filter((candidate) => !(turnless(candidate) && whole(candidate.path)));
  const turn = footedTurnOwner(footed, weighed, [], owners);
  if (turn === null || answerAnchor(turn.answer) !== null) return null;
  if (!askedAsShown(turn.asked, footed.rows) || !completedRowsMatch(turn.answer, footed.text)) return null;
  if (turn.askedElsewhere(true)) return null;
  return weighed.some((candidate) => candidate.path !== turn.path && finishedOf(candidate).some((answer) => alnum(answer) === shown)) ? null : turn.path;
}

function turnless(candidate: { path: string; text: string }): boolean {
  return !toldOf(candidate).any && askedOf(candidate).length === 0 && finishedOf(candidate).length === 0
    && !candidate.text.includes('"task_complete"') && turnOf(candidate) !== true;
}

function askedPrompts(rollout: string): string[] {
  const asked = new Map<string, string>();
  for (const line of rollout.split("\n")) {
    if (!line.includes('"item_completed"')) continue;
    try {
      const payload = (JSON.parse(line) as { payload?: Record<string, unknown> }).payload ?? {};
      const turn = payload["turn_id"];
      const item = payload["item"] as { type?: unknown; content?: unknown } | undefined;
      if (typeof turn !== "string" || payload["type"] !== "item_completed" || item?.type !== "UserMessage" || !Array.isArray(item.content)) continue;
      asked.set(turn, (asked.get(turn) ?? "") + item.content.map((part: { text?: unknown }) => typeof part?.text === "string" ? part.text : "").join(""));
    } catch {}
  }
  return [...asked.values()];
}

function endsOnUnfinishedAnswer(rollout: string): boolean {
  let open = false;
  for (const line of rollout.split("\n")) {
    if (!line.includes('"assistant"') && !line.includes('"agent_message"') && !line.includes('"task_complete"')) continue;
    try {
      const entry = JSON.parse(line) as { type?: unknown; payload?: Record<string, unknown> };
      const payload = entry.payload ?? {};
      if (payload["type"] === "task_complete") open = false;
      else if (entry.type === "event_msg" && payload["type"] === "agent_message"
        || entry.type === "response_item" && payload["type"] === "message" && payload["role"] === "assistant" && payload["channel"] !== "analysis") open = true;
    } catch {}
  }
  return open;
}

function lastFinishedTurn(rollout: string): { asked: string | null; answer: string; turn: string } | null {
  const asked = new Map<string, string>();
  let last: { asked: string | null; answer: string; turn: string } | null = null;
  for (const line of rollout.split("\n")) {
    if (!line.includes('"item_completed"') && !line.includes('"task_complete"')) continue;
    try {
      const payload = (JSON.parse(line) as { payload?: Record<string, unknown> }).payload ?? {};
      const turn = payload["turn_id"];
      if (typeof turn !== "string") continue;
      const item = payload["item"] as { type?: unknown; content?: unknown } | undefined;
      if (payload["type"] === "item_completed" && item?.type === "UserMessage" && Array.isArray(item.content)) {
        asked.set(turn, (asked.get(turn) ?? "") + item.content.map((part: { text?: unknown }) => typeof part?.text === "string" ? part.text : "").join(""));
      } else if (payload["type"] === "task_complete") {
        last = typeof payload["last_agent_message"] === "string" ? { asked: asked.get(turn) ?? null, answer: payload["last_agent_message"], turn } : null;
      }
    } catch {}
  }
  return last;
}

/**
 * A screen's answers, each as it would be compared whole: a line at the start of the screen's line (a "\u2022"
 * or "\u25e6" one, without its bullet, `bulleted`) with the indented and blank lines below it, up to the next such
 * line or a "\u2500" rule Codex draws below a finished turn.
 */
function shownBlocks(text: string): { text: string; bulleted: boolean }[] {
  const blocks: { text: string; bulleted: boolean }[] = [];
  let open = false;
  for (const line of text.split("\n")) {
    // Codex indents what an answer wraps onto: a line at the start of the screen's line begins another
    if (/^\u2500/.test(line)) open = false;
    else if (open && /^(?:\s|$)/.test(line)) blocks[blocks.length - 1]!.text += `\n${line}`;
    else if (line.trim() !== "") {
      blocks.push({ text: line.replace(/^[\u2022\u25e6]\s?/, ""), bulleted: /^[\u2022\u25e6]/.test(line) });
      open = true;
    }
  }
  return blocks;
}

interface Anchor { anchor: string; words: string[]; marked: string; whole: RegExp }

function markedEnding(text: string, letters: number): string {
  const marked = markedDisplay(text);
  let at = marked.length;
  for (let counted = 0; at > 0 && counted < letters;) if (/[\p{L}\p{N}]/u.test(marked[--at]!)) counted++;
  return marked.slice(at);
}

function wordsEnding(text: string, length: number, between = /[^\p{L}\p{N}]+/u): string[] {
  const words = text.normalize("NFKC").split(between).filter(Boolean);
  const taken: string[] = [];
  for (let index = words.length - 1, left = length; index >= 0 && left > 0; index--) {
    const word = words[index]!;
    taken.push(word.length > left ? word.slice(-left) : word);
    left -= word.length;
  }
  return taken.reverse();
}

/** What the agent said, as a screen shows it: a failed request's error is Codex's own line on screen, not an answer, and reads differently there. */
const spoken = (part: ConversationPart): part is Extract<ConversationPart, { kind: "text" }> => part.kind === "text" && part.failed !== true;
const answersOf = (turns: ConversationTurn[]) => turns.filter((turn) => turn.role === "assistant")
  .flatMap((turn) => turn.parts).filter(spoken).map((part) => part.text);

const parsedTurns = new WeakMap<object, { text: string; turns: ConversationTurn[] }>();
function turnsOf(candidate: { path: string; text: string }): ConversationTurn[] {
  const known = parsedTurns.get(candidate);
  if (known !== undefined && known.text === candidate.text) return known.turns;
  const turns = parseCodexTranscript(candidate.text, Infinity);
  parsedTurns.set(candidate, { text: candidate.text, turns });
  return turns;
}

interface FootedTurn { path: string; asked: string; answer: string; askedElsewhere: (unread: boolean) => boolean }

function footedTurnOwner(footed: { text: string; prompts: readonly string[] }, candidates: { path: string; text: string }[], displays: readonly string[], footerOwners: ReadonlySet<string> | null,
  fits: (answer: string) => boolean = (answer) => alnum(answer) === alnum(footed.text) || (answer.includes("](") && footedAnswerMatches(answer, footed.text))): FootedTurn | null {
  if (candidates.some((candidate) => toldOf(candidate).footerEnded || finishedOf(candidate).some(endsInTurnFooter))) return null;
  const readings = footed.prompts.map(alnum);
  if (readings.length === 0) return null;
  const endsAsShown = (asked: string) => readings.some((reading) => asked.endsWith(reading));
  const maybe = candidates.filter((candidate) => {
    const last = lastTurnOf(candidate);
    return last !== null && fits(last.answer) && (last.asked === null || endsAsShown(alnum(last.asked)));
  });
  const owner = maybe.length === 1 && (footerOwners === null || footerOwners.has(maybe[0]!.path)) ? maybe[0]! : null;
  const ownerLast = owner === null ? null : lastTurnOf(owner);
  if (owner === null || ownerLast?.asked == null) return null;
  const askedElsewhere = (unread: boolean) => candidates.some((candidate) => {
    if (candidate.path === owner.path) return false;
    const last = lastTurnOf(candidate);
    if (last !== null && (last.asked === null || endsAsShown(alnum(last.asked)))) return true;
    const prompts = askedOf(candidate);
    const { users, lastAnswer } = toldOf(candidate);
    if (prompts.length === 0 && users.length === 0) return unread || unfinishedOf(candidate) && [lastAnswer].some((answer) => {
      if (answer === undefined) return false;
      const found = answerAnchor(answer);
      return found === null || displays.some((display) => display.includes(found.anchor)) || footedAnswerMatches(answer, footed.text);
    });
    if (last !== null && prompts.at(-1) === last.asked) return users.length > 0 && endsAsShown(users.join(""));
    return prompts.some((asked) => endsAsShown(alnum(asked))) || users.some((_, at) => endsAsShown(users.slice(0, at + 1).join("")));
  });
  return { path: owner.path, asked: ownerLast.asked, answer: ownerLast.answer, askedElsewhere };
}

/** Shared app-server TUIs do not hold rollout descriptors. For read-only display,
 * require a unique substantial assistant-message match in this pane's output.
 * Directory recency alone is never evidence: multiple panes can share a cwd.
 * A `scrutinized` candidate (one only a title offered, from another folder) counts only on an
 * answer no other candidate ever gave, however long ago: one the others gave too is no proof the
 * pane shows it, and leaves the choice open rather than letting another win by elimination.
 * `said`: what candidates ever said, for those of which every word counts against the others
 * (loadedConversation), in place of their answers. `blocks`: the screen is shownAnswers', and an
 * answer counts only inside one of its blocks: Codex shows one answer as one block, so text that
 * runs across blocks is answers side by side, another conversation's. */
export function matchCodexTranscript(screen: string, candidates: { path: string; text: string }[], scrutinized: ReadonlySet<string> = new Set(), said: ReadonlyMap<string, Said> = new Map(), blocks = false, footerOwners: ReadonlySet<string> | null = null): string | null {
  const partsOf = (text: string) => {
    const lastHeader = text.lastIndexOf("OpenAI Codex (v");
    return blocks ? text.split(/\n(?=\u2022)/)
      : codexScreenParts(lastHeader >= 0 ? text.slice(lastHeader) : text).filter((part) => !part.prompt && !part.tool).map((part) => part.text);
  };
  const answerParts = partsOf(screen);
  const texts = blocks ? answerParts : [answerParts.join("\n")];
  const displays = texts.map(normalizeDisplay);
  const screenBlocks = answerParts.flatMap(shownBlocks);
  const wholeBlocks = screenBlocks.map((block) => markedDisplay(block.text));
  // a rendered answer counts from its bullet only: indented rows a read begins with may be the rest of a prompt or of a
  // tool's output whose first row the read cut. Each block's letters first: rendering an answer parses all its markdown
  const renderedBlocks = screenBlocks.flatMap((block) => block.bulleted ? [{ text: block.text, letters: normalizeDisplay(block.text) }] : []);
  const parsed = candidates.map(turnsOf);
  const footed = blocks ? null : footedAnswer(screen.slice(Math.max(0, screen.lastIndexOf("OpenAI Codex (v"))));
  const turn = footed === null ? null : footedTurnOwner(footed, candidates, displays, footerOwners);
  const footedOwner = turn !== null && footed!.prompts.includes(collapsed(turn.asked)) && !turn.askedElsewhere(false)
    && (collapsed(turn.answer) === collapsed(footed!.text) || !turn.askedElsewhere(true) && footedAnswerMatches(turn.answer, footed!.text)) ? turn.path : null;
  let shown: Said[] | undefined;
  const givenElsewhere = (index: number, { anchor, words }: Anchor) => (shown ??= parsed.map((turns, at) =>
    said.get(candidates[at]!.path) ?? { text: answersOf(turns).flatMap(saidText).join(""), ends: [] }))
    .some((given, at) => at !== index && (given.text.includes(anchor) || mayShowWords(words, given)));
  const matching = new Set<string>();
  let open = false;
  for (const [index, candidate] of candidates.entries()) {
    if (candidate.path === footedOwner && answersOf(parsed[index]!).some((text) => {
      const substantial = normalizeDisplay(text);
      return substantial.length >= 64 && new Set(substantial).size >= 12 && footedAnswerMatches(text, footed!.text);
    })) matching.add(candidate.path);
    const anchors = answersOf(parsed[index]!.slice(-100)).slice(-8).flatMap((text) => {
      const found = answerAnchor(text);
      return found !== null && displays.some((display) => display.includes(found.anchor))
        && (wholeBlocks.some((block) => found.whole.test(block))
          // Commentary may contain Markdown while tools are still running, so no
          // completed-turn footer exists yet. A whole rendered message is the
          // same substantial evidence as a whole plain one, never just a suffix.
          || renderedBlocks.some((block) => block.letters.includes(found.anchor) && completedAnswerMatches(text, block.text))
          || (candidate.path === footedOwner && footedAnswerMatches(text, footed!.text))) ? [found] : [];
    });
    if (anchors.length === 0) continue;
    if (!scrutinized.has(candidate.path) || anchors.some((anchor) => !givenElsewhere(index, anchor))) matching.add(candidate.path);
    else open = true;
  }
  return !open && matching.size === 1 ? [...matching][0]! : null;
}

function saidText(text: string): string[] {
  return cutAtLinkTargets(text).map((piece) => normalizeDisplay(piece.text));
}

interface Said { text: string; ends: readonly number[] }

const WORD_CHECKS = 2048;
const WORD_BUDGET = 1 << 23;

/**
 * Codex renders an answer's markdown, so a screen may show its words in another order (a table's
 * rows as records), without what it leaves out or decodes (a link's folder, a query, an entity)
 * and with words joined (emphasis inside a word), but each word it shows of a record is in that
 * record's text: it may when one of its records holds every word.
 */
function mayShowWords(words: readonly string[], { text, ends }: Said): boolean {
  const last = ends.at(-1);
  if (last === undefined || words.length === 0) return false;
  const longest = [...new Set(words)].sort((one, other) => other.length - one.length);
  const entities = text.lastIndexOf(ENTITY, last - 1) >= 0;
  let rarest: string | null = longest[0]!;
  let fewest = Infinity;
  for (const word of longest.slice(0, 3)) {
    let count = 0;
    for (let at = text.indexOf(word); at >= 0 && at < last && count <= WORD_CHECKS; at = text.indexOf(word, at + 1)) count++;
    if (count === 0) {
      if (!entities) return false;
      rarest = null;
      break;
    }
    if (count < fewest) {
      fewest = count;
      rarest = word;
    }
  }
  if (rarest !== null && fewest > WORD_CHECKS) return true;
  const weighedRecords = new Set<number>();
  let weighed = 0;
  const steps = { left: ENTITY_STEPS };
  for (const needle of [rarest, entities ? ENTITY : null]) {
    if (needle === null) continue;
    for (let at = text.indexOf(needle); at >= 0 && at < last;) {
      let record = 0;
      for (let high = ends.length - 1; record < high;) {
        const middle = (record + high) >> 1;
        if (ends[middle]! > at) high = middle;
        else record = middle + 1;
      }
      at = text.indexOf(needle, ends[record]!);
      if (weighedRecords.has(record)) continue;
      weighedRecords.add(record);
      const said = text.slice(record > 0 ? ends[record - 1]! : 0, ends[record]!);
      weighed += said.length;
      if (weighedRecords.size > WORD_CHECKS || weighed > WORD_BUDGET) return true;
      if (longest.every((word) => said.includes(word) || (said.includes(ENTITY) && throughEntities(said, word, steps)))) return true;
    }
  }
  return false;
}

/**
 * Where a record's text has a named entity (`&eacute;`), the form readSaid keeps of it has this in
 * its place: Codex shows it as up to a few letters (a ligature, an accented letter) or none.
 */
const ENTITY = "\uE000";

const ENTITY_STEPS = 1 << 20;

function throughEntities(text: string, word: string, steps: { left: number }): boolean {
  for (let entity = text.indexOf(ENTITY); entity >= 0; entity = text.indexOf(ENTITY, entity + 1)) {
    for (let start = Math.max(0, entity - word.length); start <= entity; start++) {
      let reached = new Set([0]);
      for (let at = start; at < text.length && reached.size > 0 && at - start <= 4 * word.length; at++) {
        if (--steps.left < 0) return true;
        const next = new Set<number>();
        for (const done of reached) {
          if (text[at] === ENTITY) for (let more = 0; more <= 3 && done + more <= word.length; more++) next.add(done + more);
          else if (word[done] === text[at]) next.add(done + 1);
        }
        if (next.has(word.length)) return true;
        reached = next;
      }
    }
  }
  return false;
}

function entityForm(text: string): string {
  const pieces = text.split(/&[A-Za-z][A-Za-z0-9]{1,31};/);
  return pieces.length > 1 ? pieces.map(normalizeDisplay).join(ENTITY) : "";
}

/**
 * A scan, not a split at /\]\([^)\s]*\)/: that rescans to the end of the
 * text from every "](" no ")" closes, quadratic in a text full of them.
 */
function cutAtLinkTargets(text: string): { text: string; target: string }[] {
  const pieces: { text: string; target: string }[] = [];
  let start = 0;
  let search = 0;
  for (let at = text.indexOf("](", search); at >= 0; at = text.indexOf("](", search)) {
    let end = at + 2;
    // Codex renders absolute local paths with spaces as file links, shortening the target
    // relative to cwd. Those spaces are part of the path, not the end of its destination.
    const local = /^<?(?:\/|[A-Za-z]:[\\/])/.test(text.slice(end, end + 4));
    if (text[end] === "<") {
      while (end < text.length && text[end] !== ">" && !/[\r\n]/.test(text[end]!)) end++;
      if (text[end] !== ">") { search = end; continue; }
      end++;
    } else {
      while (end < text.length && text[end] !== ")" && !/[\r\n]/.test(text[end]!)
        && (local || !/\s/.test(text[end]!))) end++;
    }
    if (text[end] !== ")") { search = end; continue; }
    pieces.push({ text: text.slice(start, at), target: text.slice(at + 2, end) });
    start = search = end + 1;
  }
  pieces.push({ text: text.slice(start), target: "" });
  return pieces;
}

/**
 * null for one with a link: Codex shows `[label](target)` as "label (target)" with the target its
 * own way, so the answer is not one run of text there, and its pieces alone are short common words.
 */
function shownAnswer(text: string): string | null {
  return cutAtLinkTargets(text).length > 1 ? null : normalizeDisplay(text).slice(-160);
}

function newestAnswersShown(display: string, answers: string[]): { text: string; index: number; at: number }[] | null {
  const newest = answers.slice(-5).map(shownAnswer).reverse();
  for (const skip of [0, 1]) {
    let before = display.length;
    const shown: { text: string; index: number; at: number }[] = [];
    for (const [offset, answer] of newest.slice(skip, skip + 4).entries()) {
      const at = answer === null || answer.length < 16 || answer.length > before ? -1 : display.lastIndexOf(answer, before - answer.length);
      if (at < 0) break;
      before = at;
      shown.push({ text: answer!, index: answers.length - 1 - skip - offset, at });
      const joined = shown.map((answer) => answer.text).join("");
      if (shown.length >= 2 && joined.length >= 64 && new Set(joined).size >= 12) return shown;
    }
  }
  return null;
}

export function matchShortCodexAnswers(screen: string, candidates: { path: string; text: string; cut?: boolean }[]): string | null {
  if (candidates.some((candidate) => candidate.cut)) return null;
  const lastHeader = screen.lastIndexOf("OpenAI Codex (v");
  let display = "";
  const prompts: { at: number; text: string }[] = [];
  for (const part of codexScreenParts(lastHeader >= 0 ? screen.slice(lastHeader) : screen)) {
    if (part.prompt && part.text.startsWith("\u203a")) prompts.push({ at: display.length, text: promptKey(part.text) });
    display += part.prompt || part.tool ? "\0" : normalizeDisplay(part.text);
  }
  const exchanges = candidates.map((candidate) => {
    let prompt = "";
    return parseCodexTranscript(candidate.text, Infinity).flatMap((turn) => {
      const texts = turn.parts.flatMap((part) => spoken(part) ? [part.text] : []);
      if (turn.role === "user") prompt = promptKey(texts.join("\n"));
      return turn.role === "assistant" ? texts.map((text) => ({ text, prompt })) : [];
    });
  });
  const answers = exchanges.map((own) => own.map((exchange) => exchange.text));
  let found: { index: number; answers: { text: string; index: number; at: number }[] } | null = null;
  for (const [index, own] of answers.entries()) {
    const shown = newestAnswersShown(display, own);
    if (shown === null) continue;
    if (found !== null) return null;
    found = { index, answers: shown };
  }
  if (found === null) return null;
  const only = found.index;
  for (const answer of found.answers) {
    const above = prompts.filter((prompt) => prompt.at < answer.at).at(-1);
    if (above === undefined || above.text !== exchanges[only]![answer.index]!.prompt) return null;
  }
  const shown = found.answers.map((answer) => answer.text);
  for (const [index, other] of answers.entries()) {
    if (index === only) continue;
    const said = normalizeDisplay(other.join("\n"));
    if (shown.some((answer) => said.includes(answer))) return null;
    for (const text of other) {
      const pieces = cutAtLinkTargets(text);
      if (pieces.length < 2) continue;
      const around = pieces.map((piece) => normalizeDisplay(piece.text)).filter((piece) => piece !== "");
      if (around.length === 0) continue;
      if (shown.some((answer) => { let from = 0; return around.every((piece) => { const at = answer.indexOf(piece, from); from = at + piece.length; return at >= 0; }); })) return null;
    }
  }
  return candidates[only]!.path;
}

interface CodexExchange { user: string; assistant: string }
interface CodexFirstExchangeCandidate {
  path: string;
  text: string;
  firstUserMessage?: string | null;
  createdAtMs?: number;
}

const normalizePrompt = (text: string): string => text.trim().replace(/\s+/g, " ");

function codexExchanges(text: string): CodexExchange[] {
  const turns = parseCodexTranscript(text, Infinity);
  const exchanges: CodexExchange[] = [];
  let user: string | null = null;
  let assistant: string[] = [];
  const finish = () => {
    if (user !== null) exchanges.push({ user, assistant: assistant.join("\n") });
  };
  for (const turn of turns) {
    const prose = turn.parts.flatMap((part) => spoken(part) ? [part.text] : []).join("\n");
    if (turn.role === "user") {
      finish();
      user = prose;
      assistant = [];
    } else if (user !== null && prose !== "") assistant.push(prose);
  }
  finish();
  return exchanges;
}

function displayedFirstExchange(screen: string, keepCompletionFooter = false): CodexExchange | null {
  const header = screen.lastIndexOf("OpenAI Codex (v");
  if (header < 0) return null;
  const lines = screen.slice(header).split(/\r?\n/);
  let promptAt = -1;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    if (/^• (?:Model changed|Unrecognized command|Working directory changed)(?:[ \t]|$)/.test(line)) continue;
    if (/^•(?:[ \t]|$)/.test(line)) return null;
    if (/^›[ \t]+/.test(line)) { promptAt = index; break; }
  }
  if (promptAt < 0) return null;
  let answerAt = -1;
  for (let index = promptAt + 1; index < lines.length; index++) {
    const line = lines[index] ?? "";
    if (/^›[ \t]+/.test(line)) return null;
    if (/^•(?:[ \t]|$)/.test(line)) { answerAt = index; break; }
  }
  if (answerAt < 0) return null;
  const user = lines.slice(promptAt, answerAt).map((line, index) => index === 0 ? line.slice(1) : line).join("\n");
  // the next prompt sent, or the composer, which Codex marks "»" at Ultra reasoning effort (0.164 on)
  const nextPrompt = lines.findIndex((line, index) => index > answerAt && /^[›»](?:[ \t]|$)/.test(line));
  const responseLines = lines.slice(answerAt, nextPrompt < 0 ? undefined : nextPrompt);
  // Codex's completed-turn footer is terminal chrome, after a blank line and before the composer.
  const footer = responseLines.findIndex((line, index) => index > 0 && responseLines[index - 1]!.trim() === ""
    && /^[ \t]*Worked for <?\d+(?:ms|s|m|h)(?: \d+(?:ms|s|m|h))*(?: • \d{1,2}:\d{2}(?: [AP]M)?)?[ \t]*$/.test(line)
    && responseLines.slice(index + 1).every((after) => after.trim() === ""));
  const response = (footer < 0 || keepCompletionFooter ? responseLines : responseLines.slice(0, footer))
    .map((line) => /^•/.test(line) ? line.slice(1) : line).join("\n");
  return { user, assistant: response };
}

function matchingCodexExchanges(screen: string, candidates: readonly CodexFirstExchangeCandidate[], answerFloor: number): { candidate: CodexFirstExchangeCandidate; index: number }[] {
  const shown = displayedFirstExchange(screen);
  if (shown === null) return [];
  const prompt = normalizePrompt(shown.user);
  const answer = normalizePrompt(shown.assistant);
  if (prompt === "" || normalizeDisplay(answer).length < answerFloor) return [];
  const matches: { candidate: CodexFirstExchangeCandidate; index: number }[] = [];
  for (const candidate of candidates) {
    for (const [index, exchange] of codexExchanges(candidate.text).entries()) {
      const recordedPrompt = normalizePrompt(exchange.user);
      const recordedAnswer = normalizePrompt(exchange.assistant);
      if (recordedPrompt === prompt && recordedAnswer !== ""
        && (answer.includes(recordedAnswer) || recordedAnswer.includes(answer))) {
        matches.push({ candidate, index });
      }
    }
  }
  return matches;
}

export function matchCodexFirstExchange(
  screen: string,
  candidates: readonly CodexFirstExchangeCandidate[],
  startedAtMs: number,
  excluded: ReadonlySet<string> = new Set(),
): string | null {
  if (!Number.isFinite(startedAtMs)) return null;
  if (candidates.filter((candidate) => typeof candidate.createdAtMs === "number"
    && candidate.createdAtMs >= startedAtMs && !excluded.has(candidate.path)).length !== 1) return null;
  const matches = matchingCodexExchanges(screen, candidates, 1);
  if (matches.length !== 1) return null;
  const match = matches[0]!;
  const first = codexExchanges(match.candidate.text)[0];
  const storedPrompt = normalizePrompt(match.candidate.firstUserMessage ?? "");
  const shown = displayedFirstExchange(screen);
  const shownWithFooter = displayedFirstExchange(screen, true);
  if (match.index !== 0 || first === undefined || shown === null || shownWithFooter === null
    || storedPrompt === ""
    || normalizePrompt(first.user) !== storedPrompt
    || (normalizePrompt(first.assistant) !== normalizePrompt(shown.assistant)
      && normalizePrompt(first.assistant) !== normalizePrompt(shownWithFooter.assistant))
    || typeof match.candidate.createdAtMs !== "number"
    || !Number.isFinite(match.candidate.createdAtMs) || match.candidate.createdAtMs < startedAtMs
    || excluded.has(match.candidate.path)) return null;
  return match.candidate.path;
}

/** Codex's thread-id title item as 0.163.0 shows it: the whole id, or its first 29 characters and "...". */
const TITLE_ID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-(?:[0-9a-f]{12}|[0-9a-f]{5}\.\.\.))$/i;

/**
 * The thread id, or the start of one, that Codex's opt-in `thread-id` title item ("Current thread
 * identifier", [tui].terminal_title) shows in a Codex TUI's terminal title as herdr reports it. Codex
 * joins its items with " | ", the activity spinner first with a space: only an item that is exactly a
 * whole id or Codex's shortened form counts, and only one such item; an id inside other text is a name.
 */
export function titledThread(title: string | null | undefined): string | null {
  const ids = (title ?? "").split(" | ").flatMap((item, index) =>
    TITLE_ID.exec((index === 0 ? item.replace(/^[\u2800-\u28ff]\s+/, "") : item).trim())?.[1] ?? []);
  return ids.length === 1 ? ids[0]!.toLowerCase().replace(/\.\.\.$/, "") : null;
}

/**
 * What Codex drops from a terminal title (codex-rs rust-v0.163.0, tui/src/terminal_title.rs,
 * is_disallowed_terminal_title_char): control characters and invisible or bidi formatting ones.
 * Whitespace among them is not dropped but turned into a space, as Codex looks at it first.
 */
const TITLE_DROPPED = /(?!\p{White_Space})[\p{Cc}\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF\uFFF9-\uFFFB\u{1BCA0}-\u{1BCA3}\u{E0100}-\u{E01EF}]/gu;

/** What Codex writes under GNU Screen (STY) for the activity spinner and its dot; any other non-ASCII character is "?". */
const SCREEN_TITLE: Readonly<Record<string, string>> = {
  "\u280b": "|", "\u283c": "|", "\u2807": "|", "\u2819": "/", "\u2834": "/", "\u280f": "/",
  "\u2839": "-", "\u2826": "-", "\u2838": "\\", "\u2827": "\\", "\u25cf": "*",
};

/**
 * Text as Codex writes it into a terminal title (sanitize_terminal_title, the same file): those
 * characters dropped, whitespace runs one space; under GNU Screen, printable ASCII only.
 */
export function asCodexTitle(text: string, screen = false): string {
  const shown = text.replace(TITLE_DROPPED, "").replace(/\p{White_Space}+/gu, " ").trim();
  return screen ? shown.replace(/[^\x00-\x7f]/gu, (character) => SCREEN_TITLE[character] ?? "?") : shown;
}

/**
 * titledCandidate's scan reads every stored thread's folder, name and title (a title is a whole first
 * message, so tens of MB in a store of some hundred threads) and runs for each Codex pane on each poll.
 * Its answer for an id holds while the store and its WAL are the same files with the same size and
 * times, stamped before the read so that a write during it costs only one more scan, and for at most
 * TITLE_RIVAL_TTL_MS: a same-size rewrite within one timestamp tick is the limit, as for settled in
 * openCodexStore. Codex writes a thread's name without its updated_at, so no column of a row can stand
 * for its text. A scan after a write meets the same texts again: shownTexts keeps shows() of each text,
 * by its hash, for the id it was asked for.
 */
const TITLE_RIVAL_TTL_MS = 60_000;
const TITLE_RIVALS_MAX = 1_000;
const titleRivals = new Map<string, { stamp: string; at: number; rival: boolean }>();
const SHOWN_TEXTS_MAX = 20_000;
const shownTexts = new Map<string, boolean>();

/**
 * Each write transaction moves a counter SQLite keeps: the file change counter of the database header
 * (offset 24) without a WAL, and the wal-index header at the start of -shm (iChange, mxFrame) with one.
 * File times alone can miss a same-size write within one timestamp tick.
 */
function codexStoreStamp(home: string): string | null {
  const head = (path: string, bytes: number): string => {
    let descriptor: number | undefined;
    try {
      descriptor = openSync(path, "r");
      const buffer = Buffer.alloc(bytes);
      return buffer.subarray(0, readSync(descriptor, buffer, 0, bytes, 0)).toString("hex");
    } catch { return "-"; }
    finally { if (descriptor !== undefined) closeSync(descriptor); }
  };
  try {
    const store = realpathSync(join(home, "state_5.sqlite"));
    const files = [store, `${store}-wal`, `${store}-shm`].map((path) => {
      const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
      return stat === undefined ? "-" : `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    });
    return [store, ...files, head(store, 100).slice(48, 56), head(`${store}-shm`, 48)].join("|");
  } catch { return null; }
}

/**
 * The rollout of the one unarchived thread the store holds under the id (or the start of one) a
 * Codex pane's title shows (titledThread), while a Codex process runs in the pane. Unlike the
 * command line, the title follows /new and a resume through the picker, from any folder (#896).
 * It is only a candidate for the screen to match, never taken on the title alone. The same text in
 * the pane's folders, or in any stored thread's folder or name, as Codex writes them into the title
 * (asCodexTitle), may be its project or thread name rather than its thread-id item (a folder named
 * after a thread): then the title tells nothing.
 */
function titledCandidate(agent: Pick<AgentInfo, "terminal_title" | "terminal_title_stripped" | "cwd" | "foreground_cwd">, codexProcesses: readonly unknown[], db: Database, home: string): string | null {
  const id = titledThread(agent.terminal_title_stripped ?? agent.terminal_title);
  if (id === null || codexProcesses.length === 0) return null;
  // as Codex writes it, under GNU Screen too (STY), where some of its characters become "-"; without
  // its spaces, as at its 240-character cap Codex drops a space before the last character it writes
  const shows = (text: string | null | undefined) => typeof text === "string"
    && [false, true].some((screen) => asCodexTitle(text, screen).replaceAll(" ", "").toLowerCase().includes(id));
  if ([agent.cwd, agent.foreground_cwd].some(shows)) return null;
  const key = `${home}\0${id}`;
  const stamp = codexStoreStamp(home);
  const kept = titleRivals.get(key);
  let rival: boolean;
  if (stamp !== null && kept !== undefined && kept.stamp === stamp && Date.now() - kept.at < TITLE_RIVAL_TTL_MS) rival = kept.rival;
  else {
    const storedShows = (text: string | null | undefined) => {
      if (typeof text !== "string") return false;
      const textKey = `${id}\0${text.length}\0${Bun.hash(text)}`;
      let shown = shownTexts.get(textKey);
      if (shown === undefined) {
        shown = shows(text);
        if (shownTexts.size >= SHOWN_TEXTS_MAX) shownTexts.clear();
        shownTexts.set(textKey, shown);
      }
      return shown;
    };
    const columns = new Set(db.query<{ name: string }, []>("SELECT name FROM pragma_table_info('threads')").all().map((column) => column.name));
    const named = ["cwd", "name", "title"].filter((column) => columns.has(column));
    // the text itself without its spaces, or any text with a character outside printable ASCII (all
    // Codex drops or turns into "-" is), which is then read as Codex would write it; SQLite's text
    // functions stop at a NUL, so that one is looked for in the bytes
    const texts = named.length === 0 ? [] : db.query<Record<string, string | null>, string[]>(
      `SELECT ${named.join(", ")} FROM threads WHERE ${named.map((column) =>
        `instr(lower(replace(${column}, ' ', '')), ?) > 0 OR ${column} GLOB '*[^ -~]*' OR instr(CAST(${column} AS BLOB), X'00') > 0`).join(" OR ")}`,
    ).all(...named.map(() => id));
    rival = texts.some((row) => named.some((column) => storedShows(row[column])));
    if (stamp !== null) {
      if (titleRivals.size >= TITLE_RIVALS_MAX) titleRivals.clear();
      titleRivals.set(key, { stamp, at: Date.now(), rival });
    }
  }
  if (rival) return null;
  // ids are lowercase hex and dashes, all before "g": the range is every id that starts with this one
  const rows = db.query<{ rollout_path: string }, [string, string]>(
    "SELECT rollout_path FROM threads WHERE id >= ? AND id < ? AND archived = 0 LIMIT 2",
  ).all(id, `${id}g`);
  return rows.length === 1 ? codexRolloutPath(rows[0]!.rollout_path, home) : null;
}

/**
 * The history id of the conversation a Codex started in a terminal has not begun, or null unless
 * every fact says it has begun none (#1191). This server did not start it (launched-agents.ts),
 * herdr reports no session for it, and nothing was matched to it; what tells instead:
 *
 * - its screen is its start screen with nothing said yet (codexStartScreenUnused);
 * - its processes were started on no conversation: no `resume` or `fork` on their command lines,
 *   since the picker either opens shows a conversation that exists;
 * - its store holds no interactive thread of its folder with a first message, begun or written
 *   since it started (no later than its start: processStartLowerBound), so no first message of
 *   its own and no conversation it resumed and wrote to. One another pane began there since
 *   counts too: which pane's it is cannot be told here. A thread with no message yet holds no
 *   conversation, whoever made it. That store is an explicit one (`configured`), else the one
 *   its own environment names for certain (certainProcessCodexHome), on every platform.
 *
 * A start time, a home or a store that cannot be read says nothing, and then neither does this. The id
 * names the pane and its processes, never a time: a start read on macOS moves between reads.
 */
export async function codexFreshSession(paneId: string, cwds: readonly string[], configured: string | undefined, screen: string): Promise<string | null> {
  if (!codexStartScreenUnused(screen)) return null;
  const { list, key } = await codexProcessesOf(paneId).catch(() => ({ list: [], key: "" }));
  if (key.startsWith("tmux:") || list.length === 0 || list.some((codex) => (codex.argv ?? []).some((word) => word === "resume" || word === "fork"))) return null;
  // Else every Codex's home must be placed for
  // certain, and the first decides: one paneCodexHome cannot place (a relative CODEX_HOME) falls
  // back to the default store, where this pane's conversation is not
  let home = configured;
  if (home === undefined) {
    const homes = await Promise.all(list.map((codex) => certainProcessCodexHome(codex.pid, codex.argv ?? [])));
    const [first] = homes;
    if (first == null || homes.some((known) => known === null)) return null;
    home = first;
  }
  const starts = list.map((codex) => processStartLowerBound(codex.pid));
  if (starts.some((started) => started === null)) return null;
  const since = Math.floor(Math.min(...(starts as number[])) / 1000) - 1;
  const store = join(home, "state_5.sqlite");
  let db: Database | undefined;
  try {
    if (statSync(store, { throwIfNoEntry: false }) !== undefined) {
      const opened = openCodexStore(home);
      db = opened.db;
      // each folder the pane names (its shell's, its foreground process's), as given and as it
      // resolves: Codex may have stored any of them
      const named = cwds.filter((cwd) => cwd.length > 0);
      if (named.length === 0) return null;
      const folders = [...new Set(named.flatMap((cwd) => {
        try { return [cwd, realpathSync(cwd)]; } catch { return [cwd]; }
      }))].map((folder) => storedCwdCondition(folder));
      // one IN list: SQLite takes the archived-and-cwd index for it, but an OR of lists makes it
      // read every unarchived row (each holds a whole first message)
      const spellings = [...new Set(folders.flatMap((folder) => folder.params))];
      const said = db.query("SELECT 1 FROM pragma_table_info('threads') WHERE name = 'first_user_message'").get() !== null ? " AND COALESCE(first_user_message, '') <> ''" : "";
      const begun = db.query<unknown, (string | number)[]>(
        `SELECT 1 FROM threads WHERE cwd IN (${spellings.map(() => "?").join(", ")}) AND archived = 0 AND agent_role IS NULL${interactive(db)}${said} AND max(COALESCE(created_at, 0), COALESCE(updated_at, 0)) >= ? LIMIT 1`,
      ).get(...spellings, since);
      opened.settled();
      if (begun !== null) return null;
    }
  } catch { return null; }
  finally { db?.close(); }
  return `unwritten:codex:${paneId}:${key}`;
}

export function resumedThread(argvs: readonly (readonly string[])[]): string | null {
  for (const argv of argvs) {
    const at = argv.indexOf("resume");
    const thread = at < 0 ? undefined : argv[at + 1];
    if (thread !== undefined && UUID.test(thread)) return thread;
  }
  return null;
}

/** A lock Codex takes for a thread it loads to write: `<thread>.lock` in `thread-writer-locks`. */
const WRITER_LOCK = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.lock$/i;
const HELD_THREAD_LIMIT = 32;

/**
 * The ids of the threads a Codex process of this store has loaded right now, each with when it was
 * loaded. Codex creates and locks `thread-writer-locks/<thread>.lock` for each thread it loads to
 * write, keeps the lock while the thread stays loaded and removes the file when it unloads it
 * (codex-rs rust-v0.163.0, rollout/src/writer_lock.rs), so the file's change time is when it was
 * loaded (or earlier, for one a crash left behind); the shared app-server daemon holds it for every
 * TUI it serves, so the conversation a TUI shows is always among them. `exec` when only `codex
 * exec` runs hold it (execRun): exec runs its app server in its own process (exec/src/lib.rs).
 * On Linux a lock counts when the kernel's lock table (/proc/locks) has a write flock on the
 * file's inode by a process that has that very file open; on macOS, a file a process has open
 * there (lsof). null where neither can be read (Windows).
 */
async function heldThreadIds(home: string): Promise<Map<string, { loadedAt: number; exec: boolean }> | null> {
  if (process.platform !== "linux" && process.platform !== "darwin") return null;
  let folder: string;
  try { folder = realpathSync(join(home, "thread-writer-locks")); } catch { return new Map(); }
  const held = new Map<string, { loadedAt: number; exec: boolean }>();
  const hold = (id: string, loadedAt: number, exec: boolean) => held.set(id, { loadedAt, exec: exec && (held.get(id)?.exec ?? true) });
  if (process.platform === "darwin") {
    // no -b here (openRollouts has it): +d must stat the folder, which -b forbids (lsof 4.91)
    const child = Bun.spawn(["/usr/sbin/lsof", "-nPw", "-Fn", "+d", folder], { stdout: "pipe", stderr: "ignore" });
    let killed = false;
    const timer = setTimeout(() => { killed = true; child.kill(); }, 3000);
    const holders: { id: string; born: number; pid: string }[] = [];
    try {
      const text = await new Response(child.stdout).text();
      // lsof exits 1 when no process has a file open there; a list cut short leaves a thread out
      if (await child.exited > 1 || killed) return null;
      let pid = "";
      for (const line of text.split("\n")) {
        if (line.startsWith("p")) pid = line.slice(1);
        const id = line.startsWith("n") && nodePath.dirname(line.slice(1)) === folder ? WRITER_LOCK.exec(nodePath.basename(line))?.[1] : undefined;
        if (id === undefined) continue;
        let born = 0;
        try { born = statSync(line.slice(1)).ctimeMs; } catch {}
        holders.push({ id: id.toLowerCase(), born, pid });
      }
    } finally { clearTimeout(timer); }
    const runs = await execRuns(holders.map((holder) => holder.pid));
    for (const { id, born, pid } of holders) hold(id, born, runs.has(pid));
    return held;
  }
  const named = new Map<string, string>();
  const born = new Map<string, number>();
  for (const name of readdirSync(folder)) {
    if (!WRITER_LOCK.test(name)) continue;
    try {
      const file = statSync(join(folder, name), { bigint: true });
      named.set(file.ino.toString(), name);
      born.set(name, Number(file.ctimeMs));
    } catch {}
  }
  if (named.size === 0) return held;
  // the kernel hands /proc/locks out a page at a time, and a lock any process takes or drops between
  // two pages moves the lines after it: one read may leave a held lock out (or show one twice). So a
  // lock file no read has shown held is looked for in two more reads before it counts as nobody's
  const unseen = () => [...named.values()].some((name) => !held.has(name.slice(0, -".lock".length).toLowerCase()));
  for (let read = 0; read < 3 && unseen(); read++) {
    let table: string;
    try { table = readFileSync("/proc/locks", "utf8"); } catch { return null; }
    // the lock files each holder has open, listed again for each read: a holder may have opened
    // another since the last one. Inode numbers are only unique within a file system
    const openBy = new Map<string, Set<string>>();
    for (const line of table.split("\n")) {
      // a held write flock: one a process waits for reads "N: -> FLOCK ..."
      const lock = /^\d+:\s+FLOCK\s+\S+\s+WRITE\s+(\d+)\s+[0-9a-f]+:[0-9a-f]+:(\d+)\s/.exec(line);
      const name = lock ? named.get(lock[2]!) : undefined;
      if (lock === null || name === undefined) continue;
      let names = openBy.get(lock[1]!);
      if (names === undefined) {
        names = new Set();
        openBy.set(lock[1]!, names);
        try {
          for (const descriptor of readdirSync(`/proc/${lock[1]}/fd`)) {
            try {
              const target = readlinkSync(`/proc/${lock[1]}/fd/${descriptor}`);
              if (nodePath.dirname(target) === folder) names.add(nodePath.basename(target));
            } catch {}
          }
        } catch (error) {
          // gone, and its lock with it; another user's process: what it holds cannot be told, and a
          // thread left out could be the one a pane shows
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") return null;
        }
      }
      if (names.has(name)) hold(name.slice(0, -".lock".length).toLowerCase(), born.get(name) ?? 0, execRun(readArgv(lock[1]!)));
    }
  }
  return held;
}

function readArgv(pid: string): string[] {
  try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0"); } catch { return []; }
}

/**
 * Which of these processes are `codex exec` runs (execRun), on macOS: `ps` joins the arguments with
 * spaces, so a binary whose path holds one is not taken for one.
 */
async function execRuns(pids: readonly string[]): Promise<Set<string>> {
  const runs = new Set<string>();
  const listed = [...new Set(pids)].filter((pid) => /^\d+$/.test(pid));
  if (listed.length === 0) return runs;
  const child = Bun.spawn(["/bin/ps", "-ww", "-o", "pid=,command=", "-p", listed.join(",")], { stdout: "pipe", stderr: "ignore" });
  const timer = setTimeout(() => child.kill(), 3000);
  try {
    const text = await new Response(child.stdout).text();
    await child.exited;
    for (const line of text.split("\n")) {
      const [pid, ...argv] = line.trim().split(/\s+/);
      if (pid !== undefined && execRun(argv)) runs.add(pid);
    }
  } catch {}
  finally { clearTimeout(timer); }
  return runs;
}

/**
 * A `codex exec` run's process, which shows an answer only once it has written it: `exec` (or its
 * alias `e`) the first argument of Codex's binary, the only process that holds its locks. Not the
 * thread's `source`: the picker resumes an exec run's thread in a TUI too
 * (`--include-non-interactive`), and its row still says exec.
 */
const execRun = (argv: readonly string[]) => argv[1] === "exec" || argv[1] === "e";

interface LoadedThread {
  offered: boolean;
  segments: HistorySegment[];
  /** held by a `codex exec` run (execRun), which shows an answer only once it has written it */
  exec: boolean;
  loadedAt: number;
}

/**
 * The rollouts of every thread a Codex process of this store has loaded right now (heldThreadIds),
 * each with the files its history is in (codexHistorySegments) and whether a pane may be showing it: an interactive, unarchived conversation, where a
 * subagent's or a `codex exec` run's thread only competes. Codex has locked threads so since before
 * its shared app-server daemon (rust-v0.155.0; the daemon came in 0.157), so the conversation a TUI
 * shows is always one of them, from any folder, the one a resume through the picker opened included
 * (#896). null when that cannot be read, when one of them has no row or no rollout in the store, or
 * misses an earlier rollout it continues, or when more than 32 are loaded: one left out, or what it
 * said, could be the one a pane shows, and another would then win by elimination.
 */
async function loadedRollouts(home: string): Promise<Map<string, LoadedThread> | null> {
  const ids = await heldThreadIds(home);
  if (ids === null || ids.size > HELD_THREAD_LIMIT) return null;
  const loaded = new Map<string, LoadedThread>();
  if (ids.size === 0) return loaded;
  let db: Database | undefined;
  try {
    const opened = openCodexStore(home);
    db = opened.db;
    const list = [...ids.keys()];
    const rows = db.query<{ id: string; rollout_path: string; offered: number }, string[]>(
      `SELECT id, rollout_path, (archived = 0 AND agent_role IS NULL${interactive(db)}) AS offered FROM threads WHERE lower(id) IN (${list.map(() => "?").join(", ")})`,
    ).all(...list);
    opened.settled();
    if (new Set(rows.map((row) => row.id.toLowerCase())).size !== ids.size) return null;
    for (const row of rows) {
      const path = storeRolloutPath(row.rollout_path, home);
      if (path === null) return null;
      const segments = codexHistorySegments(path, home);
      if (!chainComplete(path, home)) return null;
      const holder = ids.get(row.id.toLowerCase());
      loaded.set(path, {
        offered: row.offered === 1 && codexRolloutPath(path, home) !== null,
        segments,
        exec: holder?.exec ?? false,
        loadedAt: holder?.loadedAt ?? 0,
      });
    }
    return loaded;
  } catch { return null; }
  finally { db?.close(); }
}

/**
 * The record types a rollout keeps what it said in (messages, tool calls, reasoning, completed items)
 * and its turns in, as Codex writes them, looked for before a line is parsed.
 */
const SAID_RECORDS = ['"type":"message"', '"type":"user_message"', '"type":"agent_message"', '"type":"item_completed"',
  '_call"', '"type":"reasoning"', '"type":"agent_reasoning', '"type":"task_started"', '"type":"task_complete"',
  '"type":"turn_started"', '"type":"turn_complete"', '"type":"turn_aborted"']
  .map((marker) => Buffer.from(marker));
interface SaidScan {
  ino: number;
  offset: number;
  said: { end: number; at: number }[];
  text: string;
  running: boolean;
  abortedAt: number;
}
const saidScans = new Map<string, SaidScan>();

const stringsIn = (value: unknown): string[] => typeof value === "string" ? [value]
  : value !== null && typeof value === "object" ? Object.values(value).flatMap(stringsIn) : [];

function tailSaid(text: string): string {
  return text.split("\n").flatMap((line) => deepStrings(parseJson(line)).flatMap(saidText)).join("");
}

const parseJson = (json: string): unknown => { try { return JSON.parse(json); } catch { return undefined; } };

/**
 * Every string in a value, however deep, and those of JSON a string holds: a tool call's arguments
 * are JSON in a string, whose escapes (a "\n") would read as letters.
 */
const deepStrings = (value: unknown): string[] => stringsIn(value)
  .flatMap((string) => /^\s*[[{]/.test(string) ? [string, ...deepStrings(parseJson(string))] : [string]);

/** What a completed item holds of its output, which a screen shows below an indented "\u2514 " if at all. */
const ITEM_OUTPUTS = new Set(["aggregated_output", "formatted_output", "output", "result", "stdout", "stderr", "model_context"]);

function lineForms(value: unknown): string[] {
  return lineTexts(value).flatMap((text) => [...new Set([text, withoutMemoryCitations(text), questionReply(text) ?? "", decoded(text), shownMarkup(text)])]);
}

/**
 * A text with markdown a screen does not show as written: a reference link's `[name]` and its
 * definition left out (which would split a word of a script without spaces), and a `#L12C3` or
 * `#L12-L34` location as the numbers Codex shows for it (`:12:3`, `:12-34`).
 */
function shownMarkup(text: string): string {
  return text.replace(/^ {0,3}\[[^\]\n]+\]:[^\n]*$/gm, "").replace(/\]\[[^\]\n]*\]/g, "]")
    .replace(/#L(\d+)(?:C(\d+))?(?:-L(\d+)(?:C(\d+))?)?/g, (_location, ...numbers: (string | undefined)[]) =>
      `:${numbers.slice(0, 4).filter((number) => number !== undefined).join(":")}`);
}

/**
 * A text with the escapes a screen shows as letters or digits decoded: numeric HTML entities
 * ("&#101;") and percent escapes ("%65"). The named entities markdown text holds (`&amp;`) show as
 * punctuation, which normalizeDisplay leaves out.
 */
function decoded(text: string): string {
  return text.replace(/&#(\d{1,7});|&#[xX]([0-9A-Fa-f]{1,6});/g, (entity, decimal: string | undefined, hex: string | undefined) => {
    const code = decimal === undefined ? Number.parseInt(hex!, 16) : Number(decimal);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  }).replace(/(?:%[0-9A-Fa-f]{2})+/g, (escaped) => { try { return decodeURIComponent(escaped); } catch { return escaped; } });
}

function lineTexts(value: unknown): string[] {
  const entry = record(value);
  const payload = record(entry.payload);
  const texts: string[] = [];
  if (entry.type === "event_msg" && (payload.type === "user_message" || payload.type === "agent_message")) {
    texts.push(contentText(payload.message), ...stringsIn(payload.message));
  } else if (entry.type === "event_msg" && payload.type === "item_completed" && ["UserMessage", "AgentMessage"].includes(string(record(payload.item).type))) {
    texts.push(...stringsIn(payload.item));
  } else if (entry.type === "event_msg" && payload.type === "item_completed") {
    // any other completed item, as a screen shows it above its output: a command as it ran (code
    // mode keeps it only here), a search, a patch, arguments
    texts.push(...deepStrings(Object.entries(record(payload.item)).filter(([key]) => !ITEM_OUTPUTS.has(key))));
  } else if (entry.type === "response_item" && payload.type === "message" && (payload.role === "user" || payload.role === "assistant")) {
    texts.push(contentText(payload.content), ...stringsIn(payload.content));
  } else if (entry.type === "response_item" && typeof payload.type === "string" && payload.type.endsWith("_call")) {
    texts.push(...deepStrings(payload));
  } else if (entry.type === "response_item" && payload.type === "reasoning") {
    texts.push(...deepStrings([payload.summary, payload.content]));
  } else if (entry.type === "event_msg" && (payload.type === "agent_reasoning" || payload.type === "agent_reasoning_raw_content")) {
    texts.push(...deepStrings(payload.text));
  }
  return texts;
}

/**
 * A rollout's turns after one of its lines: Codex writes `task_started` when a turn begins and
 * `task_complete` when it ends (with an `error` when it failed), or `turn_aborted` when it is
 * interrupted. An answer it streams is written only once it is complete: one an interrupted or
 * failed turn streamed never is, though a screen keeps what it showed of it (codex-rs
 * rust-v0.163.0, core/src/tasks/mod.rs; tui chatwidget/streaming.rs).
 */
function turnAfter(scan: SaidScan, value: unknown): void {
  const entry = record(value);
  const payload = record(entry.payload);
  if (entry.type !== "event_msg") return;
  if (payload.type === "task_started" || payload.type === "turn_started") scan.running = true;
  else if (payload.type === "task_complete" || payload.type === "turn_complete" || payload.type === "turn_aborted") {
    scan.running = false;
    if (payload.type !== "turn_aborted" && (payload.error === undefined || payload.error === null)) return;
    const at = Date.parse(string(entry.timestamp));
    scan.abortedAt = Math.max(scan.abortedAt, Number.isNaN(at) ? Infinity : at);
  }
}

const saidQueue = new Map<string, Promise<void>>();

async function scanSaid(path: string, upTo = Infinity): Promise<SaidScan> {
  const before = saidQueue.get(path);
  let done!: () => void;
  const mine = new Promise<void>((resolve) => { done = resolve; });
  saidQueue.set(path, mine);
  try {
    await before;
    return await readSaid(path, upTo);
  } finally {
    done();
    if (saidQueue.get(path) === mine) saidQueue.delete(path);
  }
}

async function readSaid(path: string, upTo: number): Promise<SaidScan> {
  const { ino, size: whole } = await stat(path);
  let scan = saidScans.get(path);
  if (scan === undefined || scan.ino !== ino || whole < scan.offset) scan = { ino, offset: 0, said: [], text: "", running: false, abortedAt: 0 };
  const size = Math.min(whole, upTo);
  saidScans.delete(path);
  saidScans.set(path, scan);
  if (size <= scan.offset) return keptWhole(path, scan);
  const fd = await open(path, "r");
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    let pending: Buffer[] = [];
    let position = scan.offset;
    let lineStart = scan.offset;
    while (position < size) {
      const { bytesRead } = await fd.read(buffer, 0, Math.min(buffer.length, size - position), position);
      if (bytesRead === 0) break;
      const chunk = buffer.subarray(0, bytesRead);
      let start = 0;
      for (let newline = chunk.indexOf(10); newline >= 0; newline = chunk.indexOf(10, start)) {
        const line = pending.length === 0 ? chunk.subarray(start, newline) : Buffer.concat([...pending, chunk.subarray(start, newline)]);
        pending = [];
        const end = position + newline + 1;
        if (SAID_RECORDS.some((marker) => line.includes(marker))) {
          const entry = parseJson(line.toString("utf8"));
          const forms = lineForms(entry);
          const text = forms.flatMap((form) => {
            const pieces = saidText(form);
            return [...pieces, ...pieces.length > 1 ? [normalizeDisplay(form)] : [], entityForm(form)];
          }).join("");
          if (text !== "") {
            scan.text += text;
            scan.said.push({ end, at: scan.text.length });
            keptWhole(path, scan);
          }
          turnAfter(scan, entry);
        }
        lineStart = end;
        start = newline + 1;
      }
      if (start < bytesRead) pending.push(Buffer.from(chunk.subarray(start)));
      position += bytesRead;
    }
    scan.offset = lineStart;
  } finally { await fd.close(); }
  // the text kept, up to HISTORY_TEXT (twice the bytes one read of the loaded histories may take), so
  // the next poll reads none of them again; 32 loaded threads of 33 files each are far fewer files
  // than SAID_SCANS
  let kept = 0;
  for (const read of saidScans.values()) kept += read.text.length;
  for (const [oldest, read] of saidScans) {
    if (oldest === path || (saidScans.size <= SAID_SCANS && kept <= HISTORY_TEXT)) break;
    saidScans.delete(oldest);
    kept -= read.text.length;
  }
  return scan;
}

let HISTORY_BYTES = 128 * 1024 * 1024;
let HISTORY_TEXT = 2 * HISTORY_BYTES;

export function limitCodexHistoryForTests(bytes = 128 * 1024 * 1024, text = 2 * bytes): void {
  HISTORY_BYTES = bytes;
  HISTORY_TEXT = text;
}

function keptWhole(path: string, scan: SaidScan): SaidScan {
  if (scan.text.length <= HISTORY_TEXT) return scan;
  saidScans.delete(path);
  throw new Error(`${path} keeps more text than is kept`);
}
const SAID_SCANS = 4096;

async function everSaid(segments: readonly HistorySegment[]): Promise<{ said: string; ends: number[]; running: boolean; abortedAt: number }> {
  const texts: string[] = [];
  const ends: number[] = [];
  let length = 0;
  let turns = { running: false, abortedAt: 0 };
  for (const [index, segment] of segments.entries()) {
    const own = index === segments.length - 1;
    const scan = await scanSaid(segment.path, own ? Infinity : segment.end);
    let count = scan.said.length;
    if (!own) while (count > 0 && scan.said[count - 1]!.end > segment.end) count--;
    const text = count === 0 ? "" : scan.text.slice(0, scan.said[count - 1]!.at);
    for (let record = 0; record < count; record++) ends.push(length + scan.said[record]!.at);
    texts.push(text);
    length += text.length;
    if (own) turns = { running: scan.running, abortedAt: scan.abortedAt };
  }
  return { said: texts.join(""), ends, ...turns };
}

/**
 * Codex's live status row while a turn runs: its spinner, a headline (a summary of reasoning no
 * rollout holds yet), how long it has run and how to interrupt it (status_indicator_widget.rs),
 * then maybe " · " and a message; or all of it cut with "…" where the line is narrow.
 */
const STATUS_ROW = /^[\u2022\u25e6] (?:.* \((?:\d+h )?(?:\d+m )?\d+s(?: \u2022 .* to interrupt)?\)(?: \u00b7 .*)?|.*\u2026)$/;
const MODEL_CHANGE_ROW = /^\u2022 Model changed to [\w.-]+(?: [\w.-]+)?$/;

/**
 * What a Codex TUI's screen shows of its conversation since its last header, answers only: each
 * block a line starting with "•" begins, through the indented lines below it. A tool's call (CODEX_TOOL_CALL,
 * with the lines it wraps onto) is left out, as codexScreenParts leaves it: it may quote any conversation's
 * answer, and an answer that starts with the same word is taken for one. Prompts ("›", with their indented lines), the input box and the picker's rows are
 * left out: a pane may quote another conversation there before its own is loaded, or show the
 * picker with none. So are Codex's status row (STATUS_ROW) and what hangs below an indented "└ " (a
 * tool's output, which a rollout may keep only in part), "↳ " (a message queued to be sent, which
 * no rollout holds yet) or "answer: " / "note: " (what the user answered a question with).
 */
function shownAnswers(screen: string): string {
  let kept: string[] = [];
  let answer = false;
  for (const line of screen.split("\n")) {
    if (line.includes("OpenAI Codex (v")) {
      kept = [];
      answer = false;
    } else if (/^\S/.test(line)) {
      const row = line.trimEnd();
      answer = line.startsWith("\u2022") && !STATUS_ROW.test(row) && !MODEL_CHANGE_ROW.test(row) && !CODEX_TOOL_CALL.test(line);
    }
    else if (/^\s+(?:[\u2514\u21b3](?:\s|$)|answer: |note: )/.test(line)) answer = false;
    if (answer) kept.push(line);
  }
  return kept.join("\n");
}

/**
 * The conversation a pane's screen shows among those a Codex process of the store has loaded
 * (loadedRollouts): the last resort for a pane nothing else ties to a rollout, as a resume through
 * the picker from another folder leaves one (#896). Codex writes an answer only once it is complete,
 * so nothing is offered while another of them may show text it has not written: a turn running, or
 * one interrupted or failed since it was loaded (`codex exec` shows an answer only once written).
 */
async function loadedConversation(screen: string, weighed: readonly string[], home: string, known?: ReadonlyMap<string, LoadedThread>): Promise<string | null> {
  const shown = shownAnswers(screen);
  if (normalizeDisplay(shown).length < 64) return null;
  try {
    const loaded = known ?? await loadedRollouts(home);
    if (loaded === null) return null;
    const offered = [...loaded].flatMap(([path, { offered: may }]) => may && !weighed.includes(path) ? [path] : []);
    const tails = new Map<string, string>();
    const tail = (path: string) => {
      const text = tails.get(path) ?? codexHistoryTail(path, 1024 * 1024, home);
      tails.set(path, text);
      return text;
    };
    if (!offered.some((path) => matchCodexTranscript(shown, [{ path, text: tail(path) }], new Set(), new Map(), true) !== null)) return null;
    const files = new Map<string, number>();
    for (const { segments } of loaded.values()) for (const { path, end } of segments) files.set(path, Math.max(end, files.get(path) ?? 0));
    if ([...files.values()].reduce((sum, end) => sum + end, 0) > HISTORY_BYTES) return null;
    const candidates = [...loaded.keys()].map((path) => ({ path, text: tail(path) }));
    const said = new Map<string, Said>();
    const unwritten = new Set<string>();
    for (const { path, text } of candidates) {
      const thread = loaded.get(path)!;
      const ever = await everSaid(thread.segments);
      said.set(path, { text: ever.said + tailSaid(text), ends: ever.ends });
      if (!thread.exec && (ever.running || ever.abortedAt >= thread.loadedAt)) unwritten.add(path);
    }
    const found = matchCodexTranscript(shown, candidates, new Set(loaded.keys()), said, true);
    if (found === null) return null;
    return [...unwritten].some((path) => path !== found) ? null : found;
  } catch { return null; }
}

const boundRollouts = new Map<string, { processes: string; path: string; at: number; titled?: boolean; screen?: string }>();

/**
 * A screen as two reads of it are compared: the rows down to the composer (the last row Codex starts with "\u203a",
 * holding any draft), whitespace removed. The rows under it are left out (the model row and the hint row, which the
 * pane's width cuts), and so are line breaks and indents, which only the width moves.
 */
function shownScreen(screen: string, includeDraft = true): string {
  const lines = screen.split("\n");
  let composer = -1;
  for (let at = lines.length - 1; at >= 0; at--) if (lines[at]!.startsWith("\u203a")) { composer = at; break; }
  return (composer >= 0 ? lines.slice(0, composer + Number(includeDraft)) : lines).join("").replace(/\s+/g, "");
}

function bindingScreen(screen: string): string {
  return Bun.CryptoHasher.hash("sha256", shownScreen(screen, false), "hex");
}

/**
 * Only interactive threads count: subagents (often with a NULL agent_role) and `codex exec` runs
 * share their parent's cwd but never replace the TUI's conversation.
 */
function newerThreads(db: Database, cwd: string, since: number, except: string | null, paneId: string, home: string, firsts?: Map<string, string>): string[] {
  const first = db.query("SELECT 1 FROM pragma_table_info('threads') WHERE name = 'first_user_message'").get() !== null ? ", first_user_message" : "";
  const { where, params } = storedCwdCondition(cwd);
  const rows = db.query<{ id: string; rollout_path: string; first_user_message?: string | null }, (string | number)[]>(
    `SELECT id, rollout_path${first} FROM threads WHERE ${where} AND archived = 0 AND agent_role IS NULL${interactive(db)} AND created_at >= ?`,
  ).all(...params, since);
  return theirs(rows.flatMap((row) => {
    if (row.id === except) return [];
    const path = codexRolloutPath(row.rollout_path, home) ?? row.rollout_path;
    if (typeof row.first_user_message === "string") firsts?.set(path, row.first_user_message);
    return [path];
  }), paneId);
}

/**
 * Interactive threads only, where the store says (`source`): subagents (often with a NULL
 * agent_role) and `codex exec` runs share a TUI's cwd but are never its conversation.
 */
function interactive(db: Database): string {
  return db.query("SELECT 1 FROM pragma_table_info('threads') WHERE name = 'source'").get() !== null
    ? " AND source IN ('cli', 'vscode')" : "";
}

function theirs(rollouts: string[], paneId: string, claimed: ReadonlySet<string> = new Set()): string[] {
  const elsewhere = new Set([...boundRollouts].flatMap(([pane, binding]) => pane === paneId ? [] : [binding.path]));
  return rollouts.filter((rollout) => !elsewhere.has(rollout) && !claimed.has(rollout));
}

/**
 * On Windows, herdr names only the shell (`pwsh.exe`) in `foreground_processes`, so Codex
 * started inside a shell is resolved from that shell's descendants in the process table.
 */
export async function windowsShellCodex(
  shellPid: number,
  table: () => Promise<ProcessRow[]> = recentProcessTable,
): Promise<{ pid: number; argv: string[] }[] | null> {
  const rows = await table();
  if (rows.length === 0) return null;
  return descendantProcesses(rows, shellPid).filter(
    (entry) => Number.isSafeInteger(entry.pid) && entry.pid > 1 && isCodexExecutable(entry.argv),
  );
}

export async function paneCodexProcess(paneId: string, known?: ProcessInfo | null): Promise<{ pid: number; argv?: string[] } | null> {
  return (await codexProcessesOf(paneId, known)).list[0] ?? null;
}

export async function codexProcessesOf(
  paneId: string,
  known?: ProcessInfo | null,
  platform = process.platform,
  table: () => Promise<ProcessRow[]> = recentProcessTable,
): Promise<{ list: { pid: number; argv?: string[]; argvState?: CodexConversationMode }[]; key: string }> {
  const processInfo = known !== undefined ? known ?? undefined : await paneProcessInfo(paneId);
  if (tmuxWrapper(processInfo)) {
    const attached = await tmuxCodexProcess(processInfo);
    return attached === null ? { list: [], key: "" } : { list: [attached], key: `tmux:${attached.identity}` };
  }
  // herdr's schema allows `argv: null`; this reader has always read argv as absent or a list
  // (the cast is the inline result type herdrRpc was given before the typed seam)
  const list = ((processInfo?.foreground_processes ?? []) as { pid: number; argv?: string[] }[])
    .map((foreground) => {
      if (foreground.argv?.length || platform !== "linux") return foreground;
      // herdr can report only pid/name. Read this process, never infer argv from
      // its name; an exited or inaccessible process provides no binding evidence.
      try {
        return { ...foreground, argv: readFileSync(`/proc/${foreground.pid}/cmdline`, "utf8").split("\0") };
      } catch { return foreground; }
    })
    .filter((foreground) => isCodexExecutable(Array.isArray(foreground.argv) ? foreground.argv : []));
  if (list.length === 0 && platform === "win32") {
    const shell = processInfo?.shell_pid;
    if (typeof shell === "number" && Number.isSafeInteger(shell) && shell > 1) {
      const descendants = await windowsShellCodex(shell, table);
      if (descendants && descendants.length > 0) {
        return { list: descendants, key: descendants.map((process) => process.pid).sort((left, right) => left - right).join(",") };
      }
    }
  }
  if (list.length === 0) {
    const nested = await kiroCodexProcess(processInfo);
    // A PID can be reused between reads: the verified births identify the whole nested chain.
    if (nested !== null) return { list: [nested], key: `kiro:${nested.identity}` };
  }
  return { list, key: list.map((process) => process.pid).sort((left, right) => left - right).join(",") };
}

async function codexAgentInfo(paneId: string): Promise<Pick<AgentInfo, "agent_session" | "terminal_title" | "terminal_title_stripped" | "cwd" | "foreground_cwd"> & { nestedTerminal?: true; unlabelled?: true; processRead?: { info: ProcessInfo | undefined } }> {
  try {
    const agent = await agentGet(paneId);
    let processRead: { info: ProcessInfo | undefined } | undefined;
    const info = await paneProcessInfo(paneId).then((answer) => (processRead = { info: answer }).info, () => undefined);
    return { ...agent, ...kiroNested(info, agent.agent === "codex") ? { nestedTerminal: true as const } : {}, ...processRead ? { processRead } : {} };
  }
  catch (error) {
    if (!(error instanceof HerdrError) || error.code !== "agent_not_found") throw error;
    let processRead: { info: ProcessInfo | undefined } | undefined;
    const info = await paneProcessInfo(paneId).then((answer) => (processRead = { info: answer }).info, () => undefined);
    if (kiroWrapper(info)) {
      const pane = await paneGet(paneId);
      // Never revive an earlier occupant's session report through a shell wrapper.
      return { ...pane, agent_session: undefined, nestedTerminal: true };
    }
    const pane = await paneGet(paneId);
    return { ...pane, ...(pane.agent_session?.agent === "codex" ? {} : { agent_session: undefined }), unlabelled: true as const,
      ...(kiroNested(info, false) ? { nestedTerminal: true as const } : {}), ...(processRead ? { processRead } : {}) };
  }
}

const claimChecks = new Map<string, { panes: string; at: number }>();
const CLAIM_CHECK_MS = 5000;

/**
 * The same threads and panes are looked at again at most every 5s: a pane whose answer is not on
 * screen yet is tried then.
 *
 * Trade-off: the first message must still be in that pane's last 400 lines and read as at
 * least 8 letters or digits. After a long session with this chat closed, or for a first
 * message like "hi", the thread is never claimed, and this pane says it cannot tell while
 * its own answer is off screen, until that pane's chat binds it. Never another conversation.
 */
async function claimedByOtherPanes(paneId: string, cwd: string, threads: string[], own: string[], firsts: ReadonlyMap<string, string>, home: string, sessionPanes?: HerdrPane[]): Promise<Set<string>> {
  const claimed = new Set<string>();
  const key = `${paneId}\0${[...threads].sort().join("\0")}`;
  const panes = codexPeersIn(sessionPanes ?? (await sessionSnapshot()).panes, paneId, cwd).slice(0, 8);
  const last = claimChecks.get(key);
  const seen = panes.map((pane) => pane.pane_id).join();
  if (panes.length === 0 || (last !== undefined && last.panes === seen && Date.now() - last.at < CLAIM_CHECK_MS)) return claimed;
  claimChecks.set(key, { panes: seen, at: Date.now() });
  if (claimChecks.size > 64) claimChecks.delete(claimChecks.keys().next().value!);
  const tail = (path: string) => { try { return [{ path, text: codexHistoryTail(path, 1024 * 1024, home) }]; } catch { return []; } };
  const candidates = threads.flatMap(tail);
  if (candidates.length === 0) return claimed;
  const known = [...new Set(own)].flatMap(tail);
  for (const pane of panes) {
    try {
      const theirsNow = boundRollouts.get(pane.pane_id)?.path;
      const screen = await paneRead({ paneId: pane.pane_id, source: "recent", lines: 400, stripAnsi: true });
      const possible = [...new Map([...candidates, ...known, ...(theirsNow && !threads.includes(theirsNow) && !own.includes(theirsNow) ? tail(theirsNow) : [])]
        .map((candidate) => [candidate.path, candidate])).values()];
      const shown = matchCodexTranscript(screen.text, possible);
      if (shown === null || !threads.includes(shown)) continue;
      const first = normalizeDisplay(firsts.get(shown) ?? "").slice(0, 48);
      if (firsts.has(shown) && (first.length < 8 || !normalizeDisplay(screen.text).includes(first))) continue;
      claimed.add(shown);
      const processes = (await codexProcessesOf(pane.pane_id)).key;
      if (processes !== "") {
        boundRollouts.delete(pane.pane_id);
        boundRollouts.set(pane.pane_id, { processes, path: shown, at: Date.now() });
        if (boundRollouts.size > 64) boundRollouts.delete(boundRollouts.keys().next().value!);
      }
    } catch {}
  }
  return claimed;
}

interface CodexThreadRow {
  rolloutPath: string;
  firstUserMessage: string | null;
  createdAtMs: number;
}

const SHORT_THREAD_LIMIT = 32;
const SHORT_ROLLOUT_LIMIT = 1024 * 1024;
interface ShortScan { offset: number; retained: number; text: string; dead: boolean }

// A chat polls every 2 s and nothing binds a short match. Rollouts only grow, so an unchanged
// one is not read again and a grown one is read from where the last read stopped.
const shortScans = new Map<string, { ino: number; size: number; mtimeMs: number; scan: ShortScan }>();
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

async function scanShortText(path: string, size: number, from: ShortScan): Promise<ShortScan> {
  const fd = await open(path, "r");
  const buffer = Buffer.alloc(64 * 1024);
  let { offset, retained, text } = from;
  let carry = Buffer.alloc(0), position = offset;
  const dead = (): ShortScan => ({ offset, retained, text, dead: true });
  try {
    while (position < size) {
      const { bytesRead: length } = await fd.read(buffer, 0, Math.min(buffer.length, size - position), position);
      if (length === 0) break;
      position += length;
      carry = Buffer.concat([carry, buffer.subarray(0, length)]);
      let start = 0, newline: number;
      while ((newline = carry.indexOf(10, start)) >= 0) {
        if (newline - start > SHORT_ROLLOUT_LIMIT) return dead();
        let line: string, entry: Record<string, unknown>;
        try {
          line = strictUtf8.decode(carry.subarray(start, newline));
          entry = record(JSON.parse(line));
        } catch { return dead(); }
        const payload = record(entry.payload);
        if (entry.type === "response_item" && payload.type === "message"
          || entry.type === "event_msg" && (payload.type === "user_message" || payload.type === "agent_message")) {
          retained += newline - start + 1;
          if (retained > SHORT_ROLLOUT_LIMIT) return dead();
          text += line + "\n";
        }
        offset += newline - start + 1;
        start = newline + 1;
      }
      carry = carry.subarray(start);
      if (carry.length > SHORT_ROLLOUT_LIMIT) return dead();
    }
    return { offset, retained, text, dead: false };
  } finally { await fd.close(); }
}

async function safeShortThreads(rows: readonly CodexThreadRow[], home: string): Promise<CodexFirstExchangeCandidate[] | null> {
  if (rows.length === 0 || rows.length > SHORT_THREAD_LIMIT) return null;
  const candidates: CodexFirstExchangeCandidate[] = [];
  for (const row of rows) {
    const path = codexRolloutPath(row.rolloutPath, home);
    if (path === null) return null;
    try {
      const stat = statSync(path);
      const header = rolloutHeader(path);
      if (!stat.isFile() || stat.size <= 0 || header === null
        || Object.keys(record(header.history_base)).length > 0) return null;
      const cached = shortScans.get(path);
      const sameFile = cached !== undefined && cached.ino === stat.ino;
      let scan: ShortScan;
      if (sameFile && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
        scan = cached.scan;
      } else {
        const grown = sameFile && stat.size > cached.size;
        scan = grown && cached.scan.dead ? cached.scan
          : await scanShortText(path, stat.size, grown ? cached.scan : { offset: 0, retained: 0, text: "", dead: false });
        const after = statSync(path);
        if (after.size !== stat.size || after.ino !== stat.ino || after.mtimeMs !== stat.mtimeMs) return null;
        shortScans.delete(path);
        shortScans.set(path, { ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs, scan });
        if (shortScans.size > 128) shortScans.delete(shortScans.keys().next().value!);
      }
      if (scan.dead || scan.offset !== stat.size) return null;
      const text = scan.text;
      const exchanges = codexExchanges(text);
      const stored = normalizePrompt(row.firstUserMessage ?? "");
      if (stored !== "" && (exchanges[0] === undefined || normalizePrompt(exchanges[0].user) !== stored)) return null;
      candidates.push({
        path,
        text,
        firstUserMessage: row.firstUserMessage,
        createdAtMs: row.createdAtMs,
      });
    } catch { return null; }
  }
  return candidates;
}

async function heldByOtherPanes(
  paneId: string, cwd: string, threads: string[], rows: readonly CodexThreadRow[], home: string, panes: HerdrPane[],
  rolloutOf: (row: CodexThreadRow) => string,
): Promise<Set<string>> {
  const held = new Set<string>();
  for (const pane of codexPeersIn(panes, paneId, cwd)) {
    const session = pane.agent_session;
    if (session?.kind === "path" && session.value) {
      const reported = codexRolloutPath(session.value, home);
      if (reported !== null) held.add(reported);
    }
  }
  const firsts = new Map(rows.flatMap((row) => typeof row.firstUserMessage === "string" ? [[rolloutOf(row), row.firstUserMessage] as const] : []));
  for (const claimed of await claimedByOtherPanes(paneId, cwd, threads, [], firsts, home, panes)) held.add(claimed);
  return held;
}

async function peersFirstExchanges(
  own: string, candidates: readonly CodexFirstExchangeCandidate[], peers: readonly HerdrPane[], screens: readonly string[],
  excluded: ReadonlySet<string>,
): Promise<Set<string> | null> {
  const starts = await Promise.all(peers.map(async (peer) => {
    const { list } = await codexProcessesOf(peer.pane_id);
    const bounds = list.map(({ pid }) => processStartLowerBound(pid));
    return bounds.length === 0 || bounds.some((bound) => bound === null) ? null : Math.min(...bounds as number[]);
  }));
  const owners = new Map<string, number>();
  for (let found = true; found;) {
    found = false;
    peers.forEach((_, index) => {
      const start = starts[index];
      if (start === null || start === undefined || [...owners.values()].includes(index)) return;
      const path = matchCodexFirstExchange(screens[index]!, candidates, start, new Set([...excluded, ...owners.keys()]));
      if (path === null) return;
      if (matchingCodexExchanges(own, candidates.filter((candidate) => candidate.path === path), 1).length > 0) return;
      owners.set(path, index);
      found = true;
    });
  }
  for (const [path, owner] of owners) {
    const thread = candidates.filter((candidate) => candidate.path === path);
    if (screens.some((screen, index) => index !== owner && matchingCodexExchanges(screen, thread, 1).length > 0)) return null;
  }
  return new Set(owners.keys());
}

async function withoutOtherCodexStores(
  panes: HerdrPane[], paneId: string, cwd: string, home: string, processes: readonly { pid: number; argv?: string[] }[],
): Promise<HerdrPane[]> {
  const remote = (list: readonly { argv?: string[] }[]) =>
    list.some(({ argv }) => argv?.some((arg) => arg === "--remote" || arg.startsWith("--remote=")));
  const rival = (pane: HerdrPane) => pane.pane_id !== paneId && resolveAgent(pane).agent === "codex"
    && (pane.cwd == null || sameDirectory(pane.cwd, cwd));
  if (processes.length === 0 || remote(processes) || !panes.some(rival)) return panes;
  const databaseIdentity = (home: string): string | null => {
    const file = statSync(realpathSync(join(home, "state_5.sqlite")), { bigint: true });
    return file.isFile() ? `${file.dev}:${file.ino}` : null;
  };
  const storesOf = async (list: readonly { pid: number; argv?: string[] }[]): Promise<(string | null)[]> =>
    Promise.all(list.map(async ({ pid, argv }) => {
      const named = await certainProcessCodexHome(pid, argv ?? []);
      return named === null ? null : databaseIdentity(named);
    }));
  const unread = (info: ProcessInfo | undefined) => (info?.foreground_processes ?? []).some(({ pid, argv }) => {
    if (argv?.length) return false;
    if (process.platform !== "linux") return true;
    try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").length === 0; } catch { return true; }
  });
  let store: string | null;
  try {
    store = databaseIdentity(home);
    if (store === null || unread(await paneProcessInfo(paneId))
      || (await storesOf(processes)).some((actual) => actual !== store)) return panes;
  } catch { return panes; }
  const kept = await Promise.all(panes.map(async (pane) => {
    if (!rival(pane)) return pane;
    try {
      const info = await paneProcessInfo(pane.pane_id);
      if (unread(info)) return pane;
      const { list } = await codexProcessesOf(pane.pane_id, info ?? null);
      if (list.length === 0 || remote(list)) return pane;
      return (await storesOf(list)).every((theirs) => theirs !== null && theirs !== store) ? null : pane;
    } catch { return pane; }
  }));
  return kept.filter((pane) => pane !== null);
}

async function shortThreadFromProcess(
  paneId: string, cwd: string, home: string, screen: string,
  processes: readonly { pid: number; argv?: string[] }[], panes?: HerdrPane[],
): Promise<string | null> {
  // no later than the process started: Codex 0.163 makes its thread in that same second
  const starts = processes.map(({ pid }) => processStartLowerBound(pid));
  if (starts.length === 0 || starts.some((start) => start === null || !Number.isFinite(start))) return null;
  const notBefore = Math.min(...starts as number[]);
  let db: Database | undefined;
  try {
    const peers = await withoutOtherCodexStores(panes ?? (await sessionSnapshot()).panes, paneId, cwd, home, processes);
    if (peers.some((pane) => pane.pane_id !== paneId
      && resolveAgent(pane).agent === "codex" && pane.cwd == null)) return null;
    const opened = openCodexStore(home);
    db = opened.db;
    const columns = new Set(db.query<{ name: string }, []>("SELECT name FROM pragma_table_info('threads')").all().map((column) => column.name));
    if (!columns.has("first_user_message") || !columns.has("source")) return null;
    const created = columns.has("created_at_ms") ? "COALESCE(created_at_ms, created_at * 1000 + 999)" : "created_at * 1000 + 999";
    const { where, params } = storedCwdCondition(cwd);
    const fetched = db.query<CodexThreadRow, string[]>(
      `SELECT rollout_path AS rolloutPath, first_user_message AS firstUserMessage, ${created} AS createdAtMs
       FROM threads WHERE ${where} AND archived = 0 AND agent_role IS NULL${interactive(db)} LIMIT 33`,
    ).all(...params);
    opened.settled();
    if (fetched.length > SHORT_THREAD_LIMIT || fetched.some((row) => !Number.isFinite(row.createdAtMs))) return null;
    const rows = fetched.filter((row) => !compressedRollout(row.rolloutPath, home));
    const rolloutOf = (row: CodexThreadRow) => codexRolloutPath(row.rolloutPath, home) ?? row.rolloutPath;
    const since = rows.filter((row) => row.createdAtMs >= notBefore);
    const held = since.length > 0 ? await heldByOtherPanes(paneId, cwd, since.map(rolloutOf), rows, home, peers, rolloutOf) : new Set<string>();
    const elsewhere = new Set(since.map(rolloutOf).filter((rollout) => theirs([rollout], paneId, held).length === 0));
    const begun = since.filter((row) => !elsewhere.has(rolloutOf(row)));
    if (begun.length === 0) return null;
    const candidates = await safeShortThreads(rows, home);
    if (candidates === null) return null;
    const peerPanes = codexPeersIn(peers, paneId, cwd);
    const peerScreens = await Promise.all(peerPanes.map((peer) =>
      paneRead({ paneId: peer.pane_id, source: "recent", lines: 400, stripAnsi: true })));
    let excluded = elsewhere;
    if (begun.length > 1) {
      const shown = await peersFirstExchanges(screen, candidates, peerPanes, peerScreens.map((peer) => peer.text), excluded);
      if (shown === null) return null;
      excluded = new Set([...excluded, ...shown]);
    }
    const path = matchCodexFirstExchange(screen, candidates, notBefore, excluded);
    if (path === null || theirs([path], paneId, held).length !== 1) return null;
    const own = candidates.filter((candidate) => candidate.path === path);
    for (const peer of peerScreens) {
      const screens = peer.text.includes("OpenAI Codex (v") ? [peer.text]
        : peer.text.split(/(?=^›[ \t]+)/m).map((text) => `OpenAI Codex (v\n${text}`);
      if (screens.some((text) => matchingCodexExchanges(text, own, 1).length > 0)) return null;
      if (displayedFirstExchange(peer.text) === null) {
        const matched = matchCodexTranscript(peer.text, candidates);
        if (matched === null || matched === path) return null;
      }
    }
    return path;
  } catch { return null; }
  finally { db?.close(); }
}

function reportedRollout(session: AgentInfo["agent_session"], home: string): string | null {
  if (!session?.value) return null;
  if (session.kind === "path") return codexRolloutPath(session.value, home);
  if (!UUID.test(session.value)) return null;
  let db: Database | undefined;
  try {
    const opened = openCodexStore(home);
    db = opened.db;
    const row = db.query<{ rollout_path: string }, [string]>("SELECT rollout_path FROM threads WHERE id = ?").get(session.value);
    opened.settled();
    return row ? codexRolloutPath(row.rollout_path, home) : null;
  } catch { return null; }
  finally { db?.close(); }
}

/**
 * Whether the thread herdr reports for this pane (`reported`, its rollout) is the pane's own new
 * conversation by what the store and the processes say, before its screen shows an answer: a first
 * message sent as the pane starts is answered only later. It is when the store has it as an
 * interactive thread of this cwd begun after this pane's Codex certainly started (a bound from above:
 * one from below lets in a thread an earlier Codex of the pane began just before), no thread of the
 * cwd began since, no other pane is bound to it, and no other Codex pane, of any folder (`codex -C`
 * and a resume open a thread of another), was running when it began: none of them could have
 * reported it here (Codex's shared daemon reports every TUI's thread to the pane that started it).
 */
async function freshReportedThread(
  paneId: string, cwd: string, home: string, reported: string, processes: readonly { pid: number }[], panes?: HerdrPane[],
): Promise<boolean> {
  // macOS's kernel record is the start to the millisecond (processStartedAt); elsewhere a bound from above
  const starts = processes.map(({ pid }) => {
    if (process.platform !== "darwin") return processStartUpperBound(pid);
    const started = processStartedAt(pid);
    return started === null ? null : started + 1;
  });
  if (starts.length === 0 || starts.some((start) => start === null || !Number.isFinite(start))) return false;
  const notBefore = Math.min(...starts as number[]);
  if (theirs([reported], paneId).length !== 1) return false;
  let db: Database | undefined;
  try {
    const opened = openCodexStore(home);
    db = opened.db;
    const columns = new Set(db.query<{ name: string }, []>("SELECT name FROM pragma_table_info('threads')").all().map((column) => column.name));
    const ms = columns.has("created_at_ms");
    const earliest = ms ? "COALESCE(created_at_ms, created_at * 1000)" : "created_at * 1000";
    const latest = ms ? "COALESCE(created_at_ms, created_at * 1000 + 999)" : "created_at * 1000 + 999";
    const { where, params } = storedCwdCondition(cwd);
    const rows = db.query<{ id: string; rolloutPath: string; createdAtMs: number; createdLatestMs: number }, string[]>(
      `SELECT id, rollout_path AS rolloutPath, ${earliest} AS createdAtMs, ${latest} AS createdLatestMs FROM threads WHERE ${where} AND archived = 0 AND agent_role IS NULL${interactive(db)}`,
    ).all(...params);
    opened.settled();
    const row = rows.find((candidate) => (codexRolloutPath(candidate.rolloutPath, home) ?? candidate.rolloutPath) === reported);
    if (row === undefined || !Number.isFinite(row.createdAtMs) || row.createdAtMs < notBefore) return false;
    if (rows.some((other) => other !== row && !(other.createdAtMs < row.createdAtMs))) return false;
    const peers = (panes ?? (await sessionSnapshot()).panes).filter((pane) => pane.pane_id !== paneId && resolveAgent(pane).agent === "codex");
    for (const peer of peers) {
      const { list } = await codexProcessesOf(peer.pane_id);
      const bounds = list.map(({ pid }) => processStartLowerBound(pid));
      if (bounds.length === 0 || bounds.some((bound) => bound === null || bound <= row.createdLatestMs)) return false;
    }
    return true;
  } catch { return false; }
  finally { db?.close(); }
}

/** The pane's Codex processes, and the rollouts they hold open (lsof on macOS, /proc elsewhere): one alone is the pane's. */
async function openRollouts(paneId: string, home: string, known?: ProcessInfo | null) {
  const { list: codexProcesses, key: processes } = await codexProcessesOf(paneId, known);
  return { codexProcesses, processes, ...await readHeldRollouts(codexProcesses, home) };
}

async function readHeldRollouts(codexProcesses: readonly { readonly pid: number }[], home: string) {
  const open = new Set<string>();
  // the exact dev:ino of the file each held rollout is, as the process holds it: a rename over its path cannot change it (#3402)
  const held = new Map<string, string>();
  const conflicted = new Set<string>();
  let complete = true;
  if (globalThis.process.platform === "darwin" && codexProcesses.length > 0) {
    // lsof is available on macOS, where /proc does not exist. Keep the same
    // canonical-store and unambiguous-open-file checks as the Linux path. One run
    // for every Codex process of the pane (a wrapper and the binary are two), and
    // -b keeps lsof off the stat calls it does not need for a name: a chat reads this up
    // to every 2 s while its transcript changes, the conversation monitor every 5 s, and
    // each run costs about 20 ms of process start and kernel walk
    // D and i (device and inode of each file) come from the open file itself, as with -b lsof makes no stat call (#3402)
    let text: string;
    try {
      const child = Bun.spawn(["/usr/sbin/lsof", "-nPbw", "-a", "-p", codexProcesses.map((process) => process.pid).join(","), "-FfnDi"], { stdout: "pipe", stderr: "ignore", timeout: 3000 });
      text = await new Response(child.stdout).text();
      if (await child.exited !== 0) return { open, held, complete: false };
    } catch { return { open, held, complete: false }; }
    // each file's D and i lines come before its name; a new descriptor or process starts a new file
    let device: bigint | null = null;
    let inode: bigint | null = null;
    let numbered = false;
    for (const line of text.split("\n")) {
      if (line.startsWith("f") || line.startsWith("p")) {
        device = null; inode = null; numbered = /^f\d+$/.test(line);
        continue;
      }
      if (line.startsWith("D")) { try { device = BigInt(line.slice(1)); } catch { device = null; } continue; }
      if (line.startsWith("i")) { try { inode = BigInt(line.slice(1)); } catch { inode = null; } continue; }
      if (!line.startsWith("n")) continue;
      // a name ends its file: its D and i never carry over to the next one
      const identity = device !== null && inode !== null ? `${device}:${inode}` : null;
      device = null;
      inode = null;
      if (!numbered || !line.endsWith(".jsonl")) continue;
      const path = codexRolloutPath(line.slice(1), home);
      if (!path) continue;
      open.add(path);
      // a file lsof named without both, or two files under one path, prove nothing
      if (identity === null || conflicted.has(path) || (held.has(path) && held.get(path) !== identity)) { held.delete(path); conflicted.add(path); }
      else held.set(path, identity);
    }
  }
  for (const process of codexProcesses) {
    if (globalThis.process.platform === "darwin") continue;
    let descriptors: string[];
    try { descriptors = readdirSync(`/proc/${process.pid}/fd`); } catch { complete = false; continue; }
    if (descriptors.length > 512) complete = false;
    for (const descriptor of descriptors.slice(0, 512)) {
      try {
        const link = `/proc/${process.pid}/fd/${descriptor}`;
        const target = readlinkSync(link);
        if (!target.endsWith(".jsonl")) continue;
        const path = codexRolloutPath(target, home);
        if (!path) continue;
        open.add(path);
        // stat through the descriptor link names the open file itself, not what its path names now; the name read
        // again after it must be the same, or the descriptor was closed and reused in between and proves nothing
        let identity: string | null = null;
        try {
          const proven = statSync(link, { bigint: true });
          if (readlinkSync(link) === target) identity = `${proven.dev}:${proven.ino}`;
        } catch {}
        // two files held under one path, or one whose identity could not be read, prove nothing
        if (identity === null || conflicted.has(path) || (held.has(path) && held.get(path) !== identity)) { held.delete(path); conflicted.add(path); }
        else held.set(path, identity);
      } catch { complete = false; }
    }
  }
  return { open, held, complete };
}

type RolloutDescriptorProof = { readonly path: string; readonly identity: string; readonly server?: string };

/**
 * The rollout the Codex app server beside a pane's TUI holds, with the identity of the held file. A TUI on
 * `codex --remote unix://<socket>` holds no rollout: the server its launcher started beside it does
 * (server/approvals/codex.ts). That server is the TUI's own when it is the TUI's sibling under the launcher or its child, its
 * command line names the socket the TUI names, and the kernel shows that TUI is its sole connected client (on a kernel
 * that names no peers, that the server has one client and Ovis launched it for this TUI: codexUnixPeer).
 * null when no such server is proven: the lookup goes on as before. "unproven" when it is, but does not say which
 * conversation the TUI shows: it holds more or other than one rollout and that thread's write flock (a /new not
 * written yet, a resume), or its descriptors or its birth changed while they were read. Linux only.
 */
async function ownServerRollout(codexProcesses: readonly { pid: number; argv?: string[] }[], home: string): Promise<RolloutDescriptorProof | "unproven" | null> {
  if (globalThis.process.platform !== "linux") return null;
  const servers = new Map<number, { readonly socket: string; readonly tui: number }>();
  for (const tui of codexProcesses) {
    const remote = optionValue(tui.argv ?? [], "--remote");
    if (remote === null || !remote.startsWith("unix:///")) continue;
    try {
      const stat = readFileSync(`/proc/${tui.pid}/stat`, "utf8");
      const parent = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      for (const owner of [tui.pid, parent]) {
        let children: number[];
        try { children = readFileSync(`/proc/${owner}/task/${owner}/children`, "utf8").trim().split(/\s+/).map(Number); }
        catch { continue; }
        for (const pid of children) {
          if (pid === tui.pid || !Number.isInteger(pid) || pid <= 0) continue;
          let argv: string[];
          try { argv = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0"); } catch { continue; }
          if (codexAppServerSocket(argv) === remote) servers.set(pid, { socket: remote.slice("unix://".length), tui: tui.pid });
        }
      }
    } catch { return null; }
  }
  if (servers.size !== 1) return null;
  const [entry] = servers;
  if (entry === undefined) return null;
  const [server, { socket, tui }] = entry;
  const born = processStartIdentity(server);
  const tuiBorn = processStartIdentity(tui);
  const before = descriptorTargets(server);
  const tuiBefore = descriptorTargets(tui);
  if (born === null || tuiBorn === null || before === null || tuiBefore === null) return "unproven";
  let socketFile: string;
  let lockFolder: string;
  let table: string;
  let peer: string | null;
  try {
    // 0.171 makes the socket a link to the one it listens on (serverSocket)
    socketFile = realpathSync(socket);
    lockFolder = join(realpathSync(home), "thread-writer-locks");
    peer = await codexUnixPeer({ path: socketFile, server: socketInodes(before), tui: socketInodes(tuiBefore), launched: launchFolder(nodePath.dirname(socket)) });
    table = readFileSync("/proc/locks", "utf8");
  } catch { return "unproven"; }
  if (peer === null) return "unproven";
  const rollouts = new Map<string, string | null>();
  const opened = new Set<string>();
  for (const [descriptor, target] of before) {
    try {
      const link = `/proc/${server}/fd/${descriptor}`;
      if (nodePath.dirname(target) === lockFolder) {
        if (!WRITER_LOCK.test(nodePath.basename(target))) return "unproven";
        opened.add(statSync(link, { bigint: true }).ino.toString());
        continue;
      }
      if (!target.endsWith(".jsonl")) continue;
      const path = codexRolloutPath(target, home);
      if (path === null) continue;
      // as openRollouts: the file the descriptor holds, its name read again after the stat
      const proven = statSync(link, { bigint: true });
      const identity = readlinkSync(link) === target ? `${proven.dev}:${proven.ino}` : null;
      // two files held under one path prove nothing
      rollouts.set(path, rollouts.has(path) && rollouts.get(path) !== identity ? null : identity);
    } catch { return "unproven"; }
  }
  // each lock file it has open must be its own write flock in the kernel's table: an open file alone is no lock
  const flocked = new Set(table.split("\n").flatMap((line) => {
    const lock = /^\d+:\s+FLOCK\s+\S+\s+WRITE\s+(\d+)\s+[0-9a-f]+:[0-9a-f]+:(\d+)\s/.exec(line);
    return lock !== null && Number(lock[1]) === server ? [lock[2]!] : [];
  }));
  if (!sameDescriptors(before, descriptorTargets(server)) || !sameDescriptors(tuiBefore, descriptorTargets(tui))
    || processStartIdentity(server) !== born || processStartIdentity(tui) !== tuiBorn || rollouts.size !== 1 || opened.size !== 1) return "unproven";
  const [path, identity] = [...rollouts][0]!;
  const id = ROLLOUT_NAME.exec(nodePath.basename(path))?.[1]?.toLowerCase();
  const [lockInode] = [...opened];
  let lockOfThread: string;
  try { lockOfThread = statSync(join(lockFolder, `${id}.lock`), { bigint: true }).ino.toString(); } catch { return "unproven"; }
  if (identity === null || id === undefined || lockOfThread !== lockInode || !flocked.has(lockInode!)) return "unproven";
  return { path, identity, server: `${server}:${born}:${peer}` };
}

/**
 * The conversations the Codex server Ovis started beside a pane's one TUI holds for it, as that server says
 * (approvals/codex.ts servedConversations): only that TUI is on it, so none is another pane's. `only` for the one it
 * holds, written in `home` under its own name, with the identity of its file; `among` for the written ones of `home`
 * when it holds more (a /new, a /resume of a thread still loaded), none written yet, or it did not tell. null where Ovis
 * has no connection to such a server: the lookup goes on as before.
 */
async function servedRollouts(paneId: string, codexProcesses: readonly { argv?: string[] }[], home: string): Promise<{ only: { path: string; identity: string } } | { among: string[]; running?: true } | null> {
  if (codexProcesses.length !== 1) return null;
  const threads = await servedConversations(paneId, codexProcesses[0]!.argv ?? []);
  if (threads === null) return null;
  // the pane's server did not tell: no folder or screen evidence stands in for it
  if (threads === "unknown") return { among: [] };
  // one that runs a turn now may show an answer its rollout does not hold yet
  const among = threads.flatMap(({ threadId, path }) => {
    const rollout = path === null ? null : codexRolloutPath(path, home);
    // the file the store resolves the path to must be that thread's, not one a link in the store leads to
    return rollout !== null && ROLLOUT_NAME.exec(nodePath.basename(rollout))?.[1]?.toLowerCase() === threadId.toLowerCase() ? [rollout] : [];
  });
  if (threads.length === 1 && among.length === 1) {
    try {
      const file = statSync(among[0]!, { bigint: true });
      return { only: { path: among[0]!, identity: `${file.dev}:${file.ino}` } };
    } catch { return { among: [] }; }
  }
  return { among, ...(threads.some(({ running }) => running) ? { running: true as const } : {}) };
}

/** The only native histories behind tmux are those proved by descriptors, while still attached. */
async function tmuxRollout(paneId: string, home: string, found: Awaited<ReturnType<typeof openRollouts>>): Promise<{ path: string; identity: string } | null> {
  const { codexProcesses, processes } = found;
  const [tui] = codexProcesses;
  if (tui === undefined) return null;
  const readProof = async (scan?: Awaited<ReturnType<typeof readHeldRollouts>>): Promise<RolloutDescriptorProof | "unproven" | null> => {
    if (tui.argvState === "remote") return ownServerRollout(codexProcesses, home);
    if (tui.argvState !== "local") return null;
    const { open, held, complete } = scan ?? await readHeldRollouts(codexProcesses, home);
    const [path] = open;
    if (!complete || open.size !== 1 || path === undefined) return null;
    const identity = held.get(path);
    return identity === undefined ? null : { path, identity };
  };
  const proof = await readProof(found);
  if (proof === null || proof === "unproven") return null;
  const again = await codexProcessesOf(paneId).catch(() => null);
  if (again?.key !== processes) return null;
  const after = await readProof();
  return after !== null && after !== "unproven" && after.path === proof.path && after.identity === proof.identity && after.server === proof.server ? after : null;
}

/**
 * The rollout a pane's Codex shows, only where that is a fact (codexTranscriptPath's `held` and `served` answers): the
 * one file its process holds open, or the one conversation its own app server runs. Never a screen match or a report.
 */
export async function codexShownRollout(paneId: string, home = defaultCodexHome()): Promise<string | null> {
  const { codexProcesses, processes, open, held, complete } = await openRollouts(paneId, home);
  if (codexProcesses.length === 0 || processes.startsWith("tmux:") || open.size > 1) return null;
  // held only as codexTranscriptPath holds it proven: the whole descriptor scan read, the file's one identity known
  if (open.size === 1) {
    const [only] = open;
    return complete && held.has(only!) ? only! : null;
  }
  if (!complete) return null;
  const told = await servedRollouts(paneId, codexProcesses, home);
  return told !== null && "only" in told ? told.only.path : null;
}

export async function codexOpenRollout(paneId: string, cwd: string | null | undefined, home = defaultCodexHome()): Promise<string | null> {
  const agent = await codexAgentInfo(paneId);
  const found = await openRollouts(paneId, home);
  const { codexProcesses, processes, open } = found;
  if (processes.startsWith("tmux:")) return (await tmuxRollout(paneId, home, found))?.path ?? null;
  if (open.size === 1) return [...open][0]!;
  const told = open.size === 0 ? await servedRollouts(paneId, codexProcesses, home) : null;
  // the pane's server knows it holds more than one: no earlier report or binding says which the TUI shows
  if (told !== null) return "only" in told ? told.only.path : null;
  const reported = cwd ? reportedRollout(agent.agent_session, home) : null;
  if (reported !== null && !agent.nestedTerminal && !agent.unlabelled && resumedThread(codexProcesses.map((process) => process.argv ?? [])) === null
    && await freshReportedThread(paneId, cwd!, home, reported, codexProcesses)) return reported;
  const bound = boundRollouts.get(paneId);
  if (bound === undefined || bound.processes !== processes || processes === "" || !cwd || codexRolloutPath(bound.path, home) === null) return null;
  let db: Database | undefined;
  let opened: ReturnType<typeof openCodexStore> | undefined;
  try {
    opened = openCodexStore(home);
    db = opened.db;
    const titledAway = bound.titled === true && titledCandidate(agent, codexProcesses, db, home) !== bound.path;
    const newer = titledAway ? [] : newerThreads(db, cwd, Math.floor(bound.at / 1000), null, paneId, home);
    opened.settled();
    if (titledAway) return null;
    return newer.length === 0 ? bound.path : null;
  } catch (error) {
    if (error instanceof CodexStoreChanged || !storeUnchanged(opened)) return null;
    return bound.titled === true ? null : bound.path;
  } finally { db?.close(); }
}

function historyTailWithLead(path: string, budget: number, home: string): { text: string; lead: string } {
  const chunks: string[] = [];
  let lead = "";
  let remaining = budget;
  for (const segment of [{ path, end: statSync(path).size }, ...liveChain(path, home)]) {
    if (remaining <= 0) break;
    const start = Math.max(0, segment.end - remaining);
    // refused where a read bound the path to another file (openBound), as readRange is
    const fd = openBound(segment.path);
    let read: string;
    try {
      const buffer = Buffer.alloc(Math.max(0, segment.end - start));
      read = buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, start)).toString("utf8");
    } finally { closeSync(fd); }
    const cut = start > 0 ? read.indexOf("\n") : -1;
    if (start > 0) lead = cut < 0 ? read : read.slice(0, cut);
    chunks.unshift(start > 0 ? (cut < 0 ? "" : read.slice(cut + 1)) : read);
    remaining -= segment.end - start;
  }
  return { text: chunks.join("\n"), lead };
}

function readWhole(path: string): boolean {
  try { return Object.keys(record(rolloutHeader(path)?.history_base)).length === 0 && statSync(path).size <= 1024 * 1024; } catch { return false; }
}

const onlyStarted = (candidate: { path: string; text: string }): boolean => turnless(candidate) && readWhole(candidate.path);

/**
 * A lookup comes every 2 s while a pane's chat has no conversation and every 5 s after, and each scan
 * reads every candidate (lastTurnConversation, withoutStartedThreads).
 */
const lookupAnswers = new Map<string, { weighed: string; found: unknown }>();

/**
 * The conversations of other folders a pane may be running, beside its folder's candidates: the thread its command
 * line resumed, and every one a Codex process of the store has loaded (loadedRollouts), the one a resume through
 * the picker opened among them (#896). They only keep this folder's from winning by elimination. With the question
 * a lookup then asks (`weighed`: what it asks (`asked`), the screen, the processes, the owners and every read as
 * told above) and every rollout it weighs (`known`), for the pane's last read to be held to (stillAsWeighed). Null
 * where the loaded threads cannot be read (Windows, more than 32 loaded, one of them with no rollout or an earlier
 * one missing): the conversation shown may then be none of the candidates.
 */
async function conversationsBeside(asked: string, processes: string, screen: string, candidates: { path: string; text: string }[], resumed: string | null, owners: ReadonlySet<string>, home: string):
  Promise<{ beside: string[]; weighed: string; known: ReadonlySet<string>; loaded: ReadonlySet<string> } | null> {
  const threads = await loadedRollouts(home);
  if (threads === null) return null;
  const folder = new Set(candidates.map((candidate) => candidate.path));
  const beside = [...new Set([...(resumed === null ? [] : [resumed]), ...threads.keys()])].filter((path) => !folder.has(path));
  const weighed = [asked, processes, `${screen.length}:${Bun.hash(screen)}`, [...owners].sort().join("\n"), ...candidates.map((candidate) => `${candidate.path}\n${stampOf(candidate)}`),
    ...beside.map((path) => { const file = statSync(path); return `${path}\n${file.ino}:${file.size}:${file.mtimeMs}`; })].join("\0");
  return { beside, weighed, known: new Set([...folder, ...beside]), loaded: new Set(threads.keys()) };
}

function answerKept<Found>(kind: string, paneId: string, weighed: string, weigh: () => Found): Found {
  const key = `${kind}\0${paneId}`;
  const last = lookupAnswers.get(key);
  if (last?.weighed === weighed) return last.found as Found;
  const found = weigh();
  lookupAnswers.delete(key);
  lookupAnswers.set(key, { weighed, found });
  if (lookupAnswers.size > 128) lookupAnswers.delete(lookupAnswers.keys().next().value!);
  return found;
}

/**
 * The loaded threads are read after the screen, so a pane may move on meanwhile; and a resume through the
 * picker in that time loads a thread of another folder whose replay may be this very screen. Read in this
 * order, the screen again and then the loaded threads again: a thread loaded before that last screen read is
 * then among them.
 */
async function stillAsWeighed(paneId: string, processes: string, screen: string, home: string, known: ReadonlySet<string>): Promise<boolean> {
  try {
    const [now, running] = await Promise.all([paneRead({ paneId, source: "recent", lines: 400, stripAnsi: true }), codexProcessesOf(paneId)]);
    if (running.key !== processes || shownScreen(now.text) !== shownScreen(screen)) return false;
    const threads = await loadedRollouts(home);
    return threads !== null && [...threads.keys()].every((path) => known.has(path));
  } catch { return false; }
}

/** How far back from a rollout's end withCutPrompt looks for the prompt its tail read cut off. */
const CUT_PROMPT_BYTES = 16 * 1024 * 1024;
/**
 * Per rollout file (path and inode): the turn looked for, how far it was read (`next`, past its last whole line), whether
 * that turn's start was read, and the turn's prompt records read since, each with its offset.
 */
const cutPrompts = new Map<string, CutRead>();
type CutRead = { turn: string; next: number; begun: boolean; asked: { at: number; line: Buffer }[] };

/**
 * The candidate with the records of its last finished turn's prompt put back where its tail read began below them:
 * one line longer than the read (a tool's output) cuts them off, and a thread whose last prompt went unread counts as
 * asked what any pane shows (footedTurnOwner), which kept every pane of its folder off its own conversation (#1478).
 * Only a rollout that continues no other is looked into, and only from that turn's start (its task_started) or the
 * file's: a prompt read in part could end as the one a pane shows does.
 */
function withCutPrompt(candidate: Candidate): Candidate {
  const last = lastTurnOf(candidate);
  if (last === null || last.asked !== null) return candidate;
  try {
    const file = statSync(candidate.path);
    if (file.size <= 1024 * 1024 || Object.keys(record(rolloutHeader(candidate.path)?.history_base)).length > 0) return candidate;
    const key = `${candidate.path}\0${file.ino}`;
    // refused where a read bound the path to another file (openBound), as readRange is
    const fd = openBound(candidate.path);
    const kept = cutPrompts.get(key);
    let read: CutRead;
    try {
      const bytes = (start: number, end: number): Buffer => { const buffer = Buffer.alloc(end - start); return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, start)); };
      // A rollout only grows: while its last finished turn is the one looked for and what was read of it stands, only what
      // was appended since is read, not the whole look-back again on each lookup while another turn of it runs
      read = kept !== undefined && kept.turn === last.turn && kept.next <= file.size && file.size - kept.next <= CUT_PROMPT_BYTES
        && (kept.next === 0 || bytes(kept.next - 1, kept.next)[0] === 0x0a) && kept.asked.every(({ at, line }) => bytes(at, at + line.length).equals(line))
        ? kept : { turn: last.turn, next: Math.max(0, file.size - CUT_PROMPT_BYTES), begun: file.size <= CUT_PROMPT_BYTES, asked: [] };
      const from = read.next;
      const appended = bytes(from, file.size);
      const whole = appended.lastIndexOf(0x0a) + 1;
      const id = Buffer.from(last.turn);
      // a look-back that starts inside a line reads from the next one
      let end = read === kept || from === 0 ? 0 : appended.indexOf(0x0a) + 1;
      for (let hit = appended.indexOf(id, end); hit >= 0 && hit < whole; hit = appended.indexOf(id, end)) {
        const begin = appended.lastIndexOf(0x0a, hit) + 1;
        end = appended.indexOf(0x0a, hit) + 1;
        try {
          const payload = (JSON.parse(appended.toString("utf8", begin, end - 1)) as { payload?: Record<string, unknown> }).payload ?? {};
          if (payload["turn_id"] !== last.turn) continue;
          if (payload["type"] === "task_started") { read.begun = true; read.asked = []; }
          else if (payload["type"] === "item_completed" && (payload["item"] as { type?: unknown } | undefined)?.type === "UserMessage") {
            read.asked.push({ at: from + begin, line: Buffer.from(appended.subarray(begin, end - 1)) });
          }
        } catch {}
      }
      read.next = from + whole;
    } finally { closeSync(fd); }
    cutPrompts.delete(key);
    cutPrompts.set(key, read);
    if (cutPrompts.size > 64) cutPrompts.delete(cutPrompts.keys().next().value!);
    const found = read.begun ? read.asked.map(({ line }) => line.toString("utf8")).join("\n") : "";
    return found === "" ? candidate : { path: candidate.path, text: `${found}\n${candidate.text}` };
  } catch (error) {
    if (error instanceof ConversationReadPending) throw error;
    return candidate;
  }
}

/**
 * `loadedOnly`: the folder holds more threads than its candidates (the 32 newest), so one left out may be the one shown,
 * and the thread found must be loaded. This proves nothing by itself: it trusts that a TUI shows only a thread some Codex
 * holds loaded (loadedRollouts), as the reads of other folders' threads beside do, and every loaded one was weighed. Were
 * that broken, a pane showing its own unloaded thread outside the 32 could be tied to a loaded one among them that ended
 * on the same turn; the check only leaves the terminal where nothing the pane could show is loaded.
 */
async function lastTurnConversation(paneId: string, processes: string, screen: string, candidates: { path: string; text: string }[], resumed: string | null, owners: ReadonlySet<string>, home: string,
  loadedOnly = false): Promise<{ found: string; known: ReadonlySet<string> } | null> {
  const view = footedView(screen.slice(Math.max(0, screen.lastIndexOf("OpenAI Codex (v"))));
  if (idleTurnFooter(view.split("\n").map((line) => line.replace(/\r$/, ""))) === null) return null;
  try {
    const store = await conversationsBeside("last turn", processes, screen, candidates, resumed, owners, home);
    if (store === null) return null;
    const found = answerKept<string | null>("last turn", paneId, store.weighed, () => {
      const wholeReads = new Map<string, boolean>();
      const whole = (path: string): boolean => wholeReads.get(path) ?? (wholeReads.set(path, readWhole(path)), wholeReads.get(path)!);
      const others = store.beside.map((path) => historyTailWithLead(path, 1024 * 1024, home));
      const every = [...candidates, ...store.beside.map((path, at) => ({ path, text: others[at]!.text }))].map(withCutPrompt);
      const short = footedShortTranscript(screen, every, owners, whole);
      if (short !== null) return short;
      const leads = () => [...candidates.flatMap((candidate) => whole(candidate.path) ? [] : [{ path: candidate.path, text: historyTailWithLead(candidate.path, 1024 * 1024, home).lead }]),
        ...store.beside.map((path, at) => ({ path, text: others[at]!.lead }))].filter((lead) => lead.text !== "");
      const tail = footedTailTranscript(screen, every, owners, whole, leads);
      return tail !== null && every.some((candidate) => candidate.path !== tail && Object.keys(record(rolloutHeader(candidate.path)?.history_base)).length > 0 && !chainComplete(candidate.path, home)) ? null : tail;
    });
    return found === null || (loadedOnly && !store.loaded.has(found)) ? null : { found, known: store.known };
  } catch { return null; }
}

/**
 * matchCodexTranscript asked again without the threads that were only started (#3262 case 3): read whole, such a
 * thread records no turn, so it cut no prompt and no pane shows a turn of it; left in, a second Codex started in
 * the folder took the match from a pane showing an answer Codex renders its own way, for as long as it was asked
 * nothing.
 */
async function withoutStartedThreads(paneId: string, processes: string, screen: string, candidates: { path: string; text: string }[], scrutinized: ReadonlySet<string>, resumed: string | null, owners: ReadonlySet<string>, home: string):
  Promise<{ found: string; known: ReadonlySet<string> } | { refused: string } | null> {
  const begun = candidates.filter((candidate) => !onlyStarted(candidate));
  if (begun.length === candidates.length) return null;
  try {
    const store = await conversationsBeside(`without started threads\n${[...scrutinized].sort().join("\n")}`, processes, screen, candidates, resumed, owners, home);
    if (store === null) return null;
    const { matched, held } = answerKept("without started threads", paneId, store.weighed, () => {
      const matched = matchCodexTranscript(screen, begun, scrutinized, new Map(), false, owners);
      if (matched === null || store.beside.length === 0) return { matched, held: true };
      const others = store.beside.map((path) => ({ path, text: codexHistoryTail(path, 1024 * 1024, home) })).filter((other) => !onlyStarted(other));
      return { matched, held: matchCodexTranscript(screen, [...begun, ...others], scrutinized, new Map(), false, owners) === matched };
    });
    return matched === null ? null : held ? { found: matched, known: store.known } : { refused: matched };
  } catch { return null; }
}

/**
 * A pane's rollout and how codexTranscriptPath knew it: `served` when the Codex server Ovis started beside the pane
 * says it (servedRollouts), `held` when the pane's Codex, or the server its TUI runs on, is proven to hold that file open, and
 * `inferred` for every other way (the screen, a binding remembered from it, the thread herdr reported, the command
 * line). For the reader to tell a fact from a guess; nothing refuses an inferred one yet.
 */
export type CodexTranscript = { path: string; how: "served" | "held" | "inferred" };

/**
 * The rollout a pane's Codex writes, or null when nothing tells. `panes`: the session's
 * panes, when the caller has them (saves a snapshot, and closed panes' bindings go).
 *
 * The thread (id or rollout path) herdr has for a Codex pane is a hint, not proof: Codex's
 * SessionStart hook reports it, and since Codex 0.157 that hook runs in the app-server daemon
 * every Codex TUI shares. The daemon keeps the environment of the TUI that started it, so each
 * TUI's thread is reported to that first pane (live-verified 2026-09-26 with Codex
 * 0.157.1: a pane resumed on thread A left the daemon's own pane holding A), and a report
 * outlives the Codex that made it. So the reported thread is only offered to the screen match,
 * even from another folder: alone it ties the pane to nothing, and the chat falls back to the
 * terminal rather than show what may be another pane's conversation.
 *
 * A resume through the picker leaves no id anywhere, and may open a thread of another folder
 * (#896). What still ties it to the pane is that Codex keeps it loaded, as it does every
 * conversation a TUI shows: when nothing of this folder tells, the screen is matched against
 * all of them (loadedConversation).
 */
export async function codexTranscriptPath(paneId: string, cwd: string, home = defaultCodexHome(), panes?: HerdrPane[], homeUnplaced = false, homeFromEarlierRead = false,
  proofs?: Map<string, string>): Promise<CodexTranscript | null> {
  if (panes !== undefined) {
    const open = new Set(panes.map((pane) => pane.pane_id));
    for (const pane of [...boundRollouts.keys()]) if (!open.has(pane)) boundRollouts.delete(pane);
    for (const key of [...lookupAnswers.keys()]) if (!open.has(key.slice(key.indexOf("\0") + 1))) lookupAnswers.delete(key);
  }
  // before the processes are read: a holder the Restart Manager says started after it is a reused pid, no Codex of the pane
  const askedAt = Date.now();
  const agent = await codexAgentInfo(paneId);
  const session = agent.agent_session;
  if (agent.processRead === undefined && !agent.nestedTerminal) return null;

  // read now, never the caller's earlier answer (agent.get's own read, when herdr gave one): a screen match below
  // binds the rollout to these processes, and one read before a Codex left (or before its pid came back) would
  // bind a conversation to the wrong one
  const found = await openRollouts(paneId, home, agent.processRead?.info);
  const { codexProcesses, processes, open, held } = found;
  if (codexProcesses.length === 0) return null;
  const attached = processes.startsWith("tmux:");
  // Windows lists no process's open files: the Restart Manager proves the one rollout of the store the pane's Codex
  // holds open, as /proc does on Linux. Without it only a long answer on screen tied the pane to its conversation
  if (process.platform === "win32" && !attached) {
    const held = await windowsHeldFile({ sessions: join(home, "sessions"), depth: 4 }, codexProcesses.map(({ pid }) => pid), askedAt, paneId);
    const path = held === null ? null : codexRolloutPath(held.name, home);
    // and the pane still runs the Codex that holds it: another may have come to the front while the first held on
    if (held !== null && path !== null && (await codexProcessesOf(paneId)).key === processes) {
      proofs?.set(path, held.id);
      return { path, how: "held" };
    }
  }
  const told = !attached && open.size === 0 ? await servedRollouts(paneId, codexProcesses, home) : null;
  if (told !== null) {
    if ("only" in told) {
      proofs?.set(told.only.path, told.only.identity);
      return { path: told.only.path, how: "served" };
    }
    // which of its own conversations the TUI shows is the server's to say, and it does not: the screen tells it among
    // those only, never among the folder's
    // each one the server holds is weighed whole, and none may run a turn now: an answer another of them gave too, or
    // streams and has not written yet, or wrote before a cut, proves nothing (a fork, a resumed copy)
    if (told.among.length === 0 || "running" in told || !told.among.every(readWhole)) return null;
    const shown = await paneRead({ paneId, source: "recent", lines: 400, stripAnsi: true }).catch(() => null);
    const candidates = told.among.flatMap((path) => {
      try { return [{ path, text: codexHistoryTail(path, 1024 * 1024, home) }]; } catch { return []; }
    });
    if (shown === null || candidates.length !== told.among.length) return null;
    // answers too short for the long match: the newest of them shown, each under its own prompt
    const matched = matchCodexTranscript(shown.text, candidates, new Set(told.among))
      ?? matchShortCodexAnswers(shown.text, candidates.map((candidate) => ({ ...candidate, cut: false })));
    // the screen read is held to what the server held around it: a resume in between may show another
    const again = matched === null ? null : await servedRollouts(paneId, codexProcesses, home);
    return matched !== null && again !== null && "among" in again && !("running" in again) && again.among.length === told.among.length
      && again.among.every((path, at) => path === told.among[at]) ? { path: matched, how: "inferred" } : null;
  }
  // an unlabelled pane on an app server elsewhere (--remote) shows that server's conversation: nothing this store
  // holds is proof of it, by the id its command line resumed or by an answer both happen to hold
  if (!attached && agent.unlabelled && codexProcesses.some(({ argv = [] }) => argv.some((arg) => arg === "--remote" || arg.startsWith("--remote=")))) return null;
  const first = codexProcesses[0];
  if (homeUnplaced && first !== undefined && await processCodexHome(first.pid, first.argv) !== home) return null;
  // `home` was placed by the Codex an earlier read named (the caller's, or paneCodexHomePlaced's own): the one seen
  // now must write there too, or another Codex started since with a store of its own would be shown this store's
  // conversation (#2774)
  if (homeFromEarlierRead && first !== undefined && ((await processCodexHome(first.pid, first.argv)) ?? defaultCodexHome()) !== home) return null;
  if (attached) {
    const proof = await tmuxRollout(paneId, home, found);
    if (proof === null) return null;
    proofs?.set(proof.path, proof.identity);
    return { path: proof.path, how: "held" };
  }
  if (open.size === 1) {
    const only = [...open][0]!;
    // held, but its file not provable (a conflict, a closed descriptor, lsof without D or i): an empty proof, which
    // the outcome read never matches, rather than the unchecked read a rollout chosen by other means keeps (#3402)
    proofs?.set(only, held.get(only) ?? "");
    // the path a descriptor named may lead to another file by now: held only for the file proven open
    return { path: only, how: held.has(only) ? "held" : "inferred" };
  }
  const served = open.size === 0 ? await ownServerRollout(codexProcesses, home) : null;
  // the pane's own server is known: no screen or folder evidence stands in for what it does not tell
  if (served === "unproven") return null;
  if (served !== null) {
    proofs?.set(served.path, served.identity);
    return { path: served.path, how: "held" };
  }
  const resumed = resumedThread(codexProcesses.map((process) => process.argv ?? []));

  let db: Database | undefined;
  let paths: string[] = [...open];
  let resumedPath: string | null = null;
  let resumedNewer: string[] = [];
  const firsts = new Map<string, string>();
  const bound = boundRollouts.get(paneId);
  let boundHere = bound !== undefined && bound.processes === processes && processes !== "" ? bound : undefined;
  let boundNewer: string[] = [];
  let checkedBound = false;
  const reported = reportedRollout(session, home);
  let listed = false;
  let crowded = false;
  let titledElsewhere: string | null = null;
  let folderRollouts = new Set<string>();
  let opened: ReturnType<typeof openCodexStore> | undefined;
  try {
    opened = openCodexStore(home);
    db = opened.db;
    if (resumed !== null) {
      const row = db.query<{ rollout_path: string }, [string]>("SELECT rollout_path FROM threads WHERE id = ?").get(resumed);
      // After /new the command line still names the resumed thread. Trust it only while
      // no other interactive thread in this cwd began after this Codex did (newerThreads;
      // one no other pane shows counts too: then the chat says it cannot tell, rather
      // than show the wrong conversation). Without a start time, since the resumed
      // thread was last updated.
      const startedAt = Math.min(...codexProcesses.map((process) => processStartedAt(process.pid) ?? Infinity));
      const since = Number.isFinite(startedAt)
        ? Math.floor(startedAt / 1000)
        : (db.query<{ updated_at: number }, [string]>("SELECT updated_at FROM threads WHERE id = ?").get(resumed)?.updated_at ?? 0);
      resumedPath = row ? codexRolloutPath(row.rollout_path, home) : null;
      resumedNewer = newerThreads(db, cwd, since, resumed, paneId, home, firsts);
    }
    const { where, params } = storedCwdCondition(cwd);
    const rows = db.query<{ rollout_path: string }, string[]>(
      // a burst of `codex exec` runs must not push the pane's own thread out of the 32
      `SELECT rollout_path FROM threads WHERE ${where} AND archived = 0 AND agent_role IS NULL${interactive(db)} ORDER BY updated_at DESC LIMIT 33`,
    ).all(...params);
    const rollouts = rows.slice(0, 32).flatMap((row) => compressedRollout(row.rollout_path, home) ? [] : [codexRolloutPath(row.rollout_path, home)]);
    listed = rows.length <= 32 && !rollouts.includes(null);
    crowded = rows.length > 32 && !rollouts.includes(null);
    folderRollouts = new Set(rollouts.filter((path): path is string => path !== null));
    // since Codex 0.157 the shared app-server daemon, not the TUI, holds the rollout open, and a resume
    // through the picker leaves no id on the command line: the title may name a thread of another folder
    paths = [...new Set([...paths, ...(reported !== null ? [reported] : []), ...rollouts.filter((path): path is string => path !== null)])];
    const titled = titledCandidate(agent, codexProcesses, db, home);
    if (titled !== null && !paths.includes(titled)) { titledElsewhere = titled; paths.push(titled); }
    if (boundHere !== undefined) {
      boundNewer = newerThreads(db, cwd, Math.floor(boundHere.at / 1000), null, paneId, home, firsts);
      checkedBound = true;
    }
    opened.settled();
  } catch (error) {
    if (error instanceof CodexStoreChanged || !storeUnchanged(opened)) return null;
  }
  finally { db?.close(); }
  if (reported !== null && !paths.includes(reported)) paths.push(reported);
  const addedResume = resumedPath !== null && !paths.includes(resumedPath) ? resumedPath : null;
  if (addedResume !== null) paths.push(addedResume);
  if (boundHere?.titled === true && titledElsewhere !== boundHere.path) {
    boundRollouts.delete(paneId);
    boundHere = undefined;
    boundNewer = [];
  }
  const screen = paths.length ? await paneRead({ paneId, source: "recent", lines: 400, stripAnsi: true }) : null;
  const candidates = paths.flatMap((path) => {
    try { return [{ path, text: codexHistoryTail(path, 1024 * 1024, home) }]; } catch { return []; }
  });
  const scrutinized = new Set(titledElsewhere === null ? [] : [titledElsewhere]);
  let matched = screen ? matchCodexTranscript(screen.text, candidates, scrutinized, new Map(), false, folderRollouts) : null;
  if (matched === null && screen !== null) {
    const retried = await withoutStartedThreads(paneId, processes, screen.text, candidates, scrutinized, resumedPath, folderRollouts, home);
    if (retried !== null && "refused" in retried) {
      // the turn shown may be a conversation's of another folder (a resume through the picker replays the very
      // rows this pane was bound on): a binding to this folder's is to one the pane may have left
      if (boundHere?.path === retried.refused) {
        boundRollouts.delete(paneId);
        boundHere = undefined;
        boundNewer = [];
      }
    } else if (retried !== null) {
      if (!await stillAsWeighed(paneId, processes, screen.text, home, retried.known)) return null;
      matched = retried.found;
    }
  }
  if (matched !== null) {
    if (matched === addedResume && screen !== null) {
      // This thread was offered by argv, not by the folder. A picker can load a
      // different thread from outside the folder that shows the same answer.
      const loaded = await loadedRollouts(home);
      if (loaded === null
        || ([...loaded.keys()].some((path) => path !== matched)
          && await loadedConversation(screen.text, paths.filter((path) => path !== matched), home, loaded) !== matched)
        || !await stillAsWeighed(paneId, processes, screen.text, home, new Set(loaded.keys()))) {
        boundRollouts.delete(paneId);
        return null;
      }
    }
    boundRollouts.delete(paneId);
    boundRollouts.set(paneId, { processes, path: matched, at: Date.now(), screen: bindingScreen(screen?.text ?? ""), ...(matched === titledElsewhere ? { titled: true } : {}) });
    if (boundRollouts.size > 64) boundRollouts.delete(boundRollouts.keys().next().value!);
    return { path: matched, how: "inferred" };
  }
  if (screen !== null && (listed || crowded) && candidates.length === paths.length && !agent.nestedTerminal && !agent.unlabelled && (resumed === null || resumedPath !== null)
    && !codexProcesses.some(({ argv = [] }) => argv.some((arg) => arg === "--remote" || arg.startsWith("--remote=")))) {
    const tied = await lastTurnConversation(paneId, processes, screen.text, candidates, resumedPath, folderRollouts, home, crowded);
    if (tied !== null) {
      if (!await stillAsWeighed(paneId, processes, screen.text, home, tied.known)) return null;
      if (boundHere !== undefined && boundHere.path !== tied.found) boundRollouts.delete(paneId);
      return { path: tied.found, how: "inferred" };
    }
  }
  const unsure = [...new Set([...boundNewer, ...(resumedPath !== null ? resumedNewer : [])])];
  if (unsure.length > 0) {
    const own = [boundHere?.path, resumedPath].filter((path): path is string => typeof path === "string");
    const claimed = await claimedByOtherPanes(paneId, cwd, unsure, own, firsts, home, panes);
    boundNewer = theirs(boundNewer, paneId, claimed);
    resumedNewer = theirs(resumedNewer, paneId, claimed);
  }
  // The picker can switch to a thread older than both the process and the binding.
  // Without a current match, neither the launch argv nor the old screen breaks that tie.
  const local = codexProcesses.length > 0 && open.size === 0
    && !codexProcesses.some(({ argv = [] }) => argv.some((arg) => arg === "--remote" || arg.startsWith("--remote=")));
  const loaded = local && (boundHere !== undefined || resumedPath !== null) ? await loadedRollouts(home) : null;
  if (screen !== null && loaded !== null && [...loaded.keys()].some((path) => !paths.includes(path))) {
    const found = await loadedConversation(screen.text, paths, home);
    if (found !== null) return { path: found, how: "inferred" };
  }
  // A different pane's cached binding does not prove it still holds the thread.
  const plausible = [...new Set([...paths, ...(loaded?.keys() ?? [])])];
  const onlyPlausible = (path: string) => listed && loaded !== null && plausible.every((candidate) => candidate === path);
  const screenHasAnswer = screen !== null && shownAnswers(screen.text).trim() !== "";
  const noLoadedCompetitor = (path: string) => loaded !== null && [...loaded.keys()].every((other) => other === path);
  const withoutAnswer = (path: string) => !screenHasAnswer && noLoadedCompetitor(path)
    && screen !== null && screen.text.trim() !== "";
  const visibleMatch = (path: string) => {
    if (!listed || screen === null || !screenHasAnswer || !noLoadedCompetitor(path)) return false;
    const shortTurn = (candidate: typeof candidates[number]) =>
      footedShortTranscript(screen.text, [candidate], new Set([candidate.path]), readWhole) !== null
      || footedTailTranscript(screen.text, [candidate], new Set([candidate.path]), readWhole) !== null;
    const visible = candidates.filter(shortTurn);
    // A rendering that also fits another complete exchange cannot verify the launch hint.
    return visible.length === 1 && visible[0]!.path === path;
  };
  if (boundHere !== undefined && checkedBound && boundNewer.length === 0 && codexRolloutPath(boundHere.path, home) !== null
    && ((!screenHasAnswer && onlyPlausible(boundHere.path)) || (listed && withoutAnswer(boundHere.path))
      || visibleMatch(boundHere.path) || (listed && loaded !== null && screen !== null && boundHere.screen === bindingScreen(screen.text)
      && plausible.every((path) => {
        const candidate = candidates.find((entry) => entry.path === path);
        return path === boundHere?.path || (candidate !== undefined && readWhole(path) && turnless(candidate));
      })))) {
    boundRollouts.delete(paneId);
    boundRollouts.set(paneId, boundHere);
    return { path: boundHere.path, how: "inferred" };
  }
  if (resumed === null && reported !== null && !agent.nestedTerminal && !agent.unlabelled
    && await freshReportedThread(paneId, cwd, home, reported, codexProcesses, panes)) return { path: reported, how: "inferred" };
  if (resumed !== null) {
    if (resumedPath === null || resumedNewer.length > 0) return null;
    // A verified launch ID is still useful before any answer is visible (including terminals
    // with tool output only). A visible answer that fits no candidate is not launch evidence.
    if ((!screenHasAnswer && onlyPlausible(resumedPath)) || withoutAnswer(resumedPath) || visibleMatch(resumedPath)) return { path: resumedPath, how: "inferred" };
  }
  if (agent.nestedTerminal || agent.unlabelled) return null;
  const short = screen === null ? null : await (async () => {
    if (!listed || candidates.length !== paths.length) return null;
    let cut: boolean[];
    try {
      cut = candidates.map((candidate) => Object.keys(record(rolloutHeader(candidate.path)?.history_base)).length > 0 || statSync(candidate.path).size > 1024 * 1024);
    } catch { return null; }
    const found = matchShortCodexAnswers(screen.text, candidates.map((candidate, index) => ({ ...candidate, cut: cut[index] })));
    if (found !== null && (boundHere === undefined || found === boundHere.path)) return found;
    if (boundHere !== undefined || resumed !== null || titledElsewhere !== null) return null;
    return shortThreadFromProcess(paneId, cwd, home, screen.text, codexProcesses, panes);
  })();
  if (short !== null) return { path: short, how: "inferred" };
  // Not for a TUI of an app server elsewhere (--remote), which has
  // its conversation loaded there, nor for one holding rollouts open itself.
  if (!local) return null;
  const loadedFound = await loadedConversation((screen ?? await paneRead({ paneId, source: "recent", lines: 400, stripAnsi: true })).text, paths, home);
  return loadedFound === null ? null : { path: loadedFound, how: "inferred" };
}
