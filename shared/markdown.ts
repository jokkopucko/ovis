import { fileUriPath } from "./fileUri.ts";
import { charBefore } from "./lookbehind.ts";
import { visualizationReference, type VisualizationReference } from "./visualization.ts";
import { parseHtmlBlock, startsHtml } from "./markdownHtml.ts";
import { linkTaskCode, linkTaskIds } from "./taskLinks.ts";

export type InlineNode =
  | { type: "text"; value: string }
  | { type: "code"; value: string }
  | { type: "math"; value: string; dollar?: true }
  | { type: "strong" | "em" | "del"; children: InlineNode[] }
  | { type: "link"; href: string; title?: string; children: InlineNode[] }
  | { type: "image"; alt: string; src: string; fallback: InlineNode[]; width?: number }
  | { type: "file"; path: string; children: InlineNode[]; written?: string };

export interface ListItem {
  content: InlineNode[];
  checked?: boolean;
  blocks?: MarkdownBlock[];
  /**
   * An ordered item's number as written, when its list's numbers neither count up from the first
   * nor all repeat it: `1.` then `4.` shows 1 and 4, as typed, where markdown would renumber them
   * 1 and 2 and change what was said. Absent, so the list counts up from its first number, from a
   * list that counts up; from one whose first two items share a number (`1.` `1.` …, markdown's way
   * to let the numbers count), so a `2.` arriving in a streamed reply changes no number already on
   * screen; and from one holding a number past `LIST_NUMBER_LIMIT`, which the browser cannot draw.
   */
  number?: number;
}

/** The largest list number a browser draws: past a 32-bit integer it ignores `start` and `value`. */
export const LIST_NUMBER_LIMIT = 2 ** 31 - 1;

export interface ListBlock {
  type: "list";
  ordered: boolean;
  start?: number;
  items: ListItem[];
}

export type MarkdownBlock =
  | ({ type: "visualization" } & VisualizationReference)
  | { type: "math"; value: string; dollar?: true; oneLine?: true }
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; content: InlineNode[]; align?: "center" }
  | { type: "paragraph"; lines: InlineNode[][]; align?: "center" }
  | ListBlock
  | { type: "blockquote"; blocks: MarkdownBlock[] }
  | { type: "code"; language: string; value: string }
  | { type: "table"; header: InlineNode[][]; rows: InlineNode[][][] }
  | { type: "hr" };

export function shownText(nodes: InlineNode[], addresses = false): string | null {
  let out = "";
  for (const node of nodes) {
    switch (node.type) {
      case "text": case "code": out += node.value; break;
      case "strong": case "em": case "del": {
        const inner = shownText(node.children, addresses);
        if (inner === null) return null;
        out += inner;
        break;
      }
      case "link": case "file": {
        const words = shownText(node.children);
        if (words === null) return null;
        const href = node.type === "link" ? node.href : node.written ?? node.path;
        out += addresses && href && words !== href && words !== href.replace(/^mailto:/, "") ? `${words} (${href})` : words;
        break;
      }
      case "math": case "image": return null;
    }
  }
  return out;
}

export function safeMarkdownHref(href: string): string | null {
  const value = href.trim();
  return /^(?:https?:\/\/|mailto:)/i.test(value) ? value : null;
}

export function webLikeHref(target: string): string | null {
  const value = target.trim();
  if (/^(?:localhost(?::\d+)?|\d{1,3}(?:\.\d{1,3}){3}:\d+|\d{1,3}(?:\.\d{1,3}){3}(?=\/))(?:\/\S*)?$/i.test(value)) return `http://${value}`;
  const match = /^([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?::\d+)?(\/\S*)?$/i.exec(value);
  if (match === null) return null;
  const [, host, path] = match;
  return /^www\./i.test(host!) || path !== undefined ? `https://${value}` : null;
}

/**
 * A path that begins with two separators (`//nas/work/a.md`, a network share on a Windows PC) stays a
 * link: whether it opens is the server's to say, which knows its system and where its panes work
 * (server/windows-share.ts).
 */
export function markdownFileTarget(href: string): string | null {
  const value = href.trim();
  if (/^file:\/\/\//i.test(value)) return fileUriPath(value);
  if (value === "" || value.startsWith("#")) return null;
  const target = value.replace(/#(?!L\d+(?:-L?\d+)?$).*$/, "");
  const path = target.replace(/(?::\d+){1,2}$|#L\d+(?:-L?\d+)?$/, "");
  // `C:\work\a.md` and `C:/work/a.md` are a Windows PC's paths, not a scheme named `c`
  if (path === "" || (/^[a-z][a-z0-9+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path)) || (path !== target && !/[./]/.test(path))) return null;
  let decoded = path;
  try { decoded = decodeURIComponent(path); } catch {}
  // a control character belongs to no path, an encoded `%3A12` or `%23L12` names the file, not a
  // line, and an encoded space at either end would be trimmed away by the viewer
  if (/[\u0000-\u001f\u007f]|(?::\d+){1,2}$|#L\d+(?:-L?\d+)?$|^\s|\s$/.test(decoded)) decoded = path;
  return decoded + target.slice(path.length);
}

export function markdownFileNode(href: string, children: InlineNode[]): InlineNode | null {
  const path = markdownFileTarget(href);
  if (path === null) return null;
  const written = href.trim();
  return /^file:/i.test(written) || !/%[0-9a-f]{2}/i.test(written) || path === written
    ? { type: "file", path, children } : { type: "file", path, written, children };
}

/** A bare URL without the punctuation that closes the sentence around it (GFM's autolink rule). */
export function trimUrl(url: string, trailing = ".,:;!?'\"*_~"): string {
  let end = url.length;
  let opened = 0;
  let closed = 0;
  for (let index = 0; index < end; index += 1) {
    if (url[index] === "(") opened += 1;
    else if (url[index] === ")") closed += 1;
  }
  for (;;) {
    const last = url[end - 1];
    if (last !== undefined && trailing.includes(last)) { end -= 1; continue; }
    if (last === ")" && closed > opened) { end -= 1; closed -= 1; continue; }
    break;
  }
  return url.slice(0, end);
}

const MAX_INLINE_DEPTH = 16;

function codexFileCitation(token: string): { path: string; label: string } | null {
  const body = token.slice(21, -1).replace(/[ \t]+$/, "");
  const attribute = /\s*([a-z_]+)="((?:[^"\\]|\\.)*)"/gy;
  const values = new Map<string, string>();
  let at = 0;
  while (at < body.length) {
    attribute.lastIndex = at;
    const match = attribute.exec(body);
    if (match === null || values.has(match[1]!)) return null;
    try { values.set(match[1]!, JSON.parse(`"${match[2]}"`) as string); } catch { return null; }
    at = attribute.lastIndex;
  }
  const path = values.get("path");
  // as a file:/// link (fileUri.ts): an absolute local path, never a network share however its separators are written
  if (!path || !(/^(?:\/|[A-Za-z]:[\\/])/.test(path)) || /^[\\/]{2}/.test(path) || /[\x00-\x1f\x7f]/.test(path)
    || !["source", "output"].includes(values.get("purpose") ?? "") || values.has("mode")) return null;
  const label = path.split(/[\\/]/).pop();
  return label ? { path, label } : null;
}

// Hoisted stateless/reset-on-use RegExps for inlineMarks (re-entrant safe: every /g or /y regex sets lastIndex synchronously before exec, never across yield).
const RE_MARKER = /(`[^`\n]+`|:codex-file-citation\{(?:[ \t]*[a-z_]+="[^"\\\n]*(?:\\(?:["\\/bfnrt]|u[0-9A-Fa-f]{4})[^"\\\n]*)*")+[ \t]*\}|\\\(.+?\\\)|\$(?:[^\s$\\`]|[^\s$`][^\n\r\u2028\u2029$`]*[^\s$\\`])\$(?![A-Za-z0-9_${#@*(`])|\[[^\]\n]+\]\((?:<(?:[^<>\n\\]|\\[^\n])+>|[^\s)<][^\s)]*)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\)|<https?:\/\/[^\s<>]+>|file:\/\/\/[!#-;=?-_a-~]+|https?:\/\/[!-;=?-~]+|www\.[!-;=?-~]+|\*\*[^*\n]+\*\*|__(?=\S)[^\n]*?\S__(?![\p{L}\p{N}\p{M}_])|~~[^~\n]+~~|\*[^*\n]+\*(?!\*)|_(?=\S)[^\n]*?\S_(?![\p{L}\p{N}\p{M}_]))/yu;
const RE_EMPHASIS = /_(?=\S)[^\n]*?\S_(?![\p{L}\p{N}\p{M}_])/yu;
const RE_STRONG = /\*\*[^*\n]+\*\*/y;
const RE_WORD = /^[\p{L}\p{N}\p{M}_]$/u;
const RE_OPENER = /[`[<*_~$]|:codex-file-citation\{|\\\(|file:\/\/\/|https?:\/\/|www\./g;
const RE_NON_SPACE = /\S/;
const RE_LINE_END = /\n/g;
const RE_CITATION_END = /}/g;
const RE_MATH_BREAK = /[\n\r\u2028\u2029]/g;
const RE_MATH_CLOSE = /\\\)/g;
const RE_DOLLAR_CLOSE = /\$/g;
const RE_LABEL_END = /[\]\n]/g;
const RE_TARGET_END = /[\s)]/g;
const RE_ANGLE_END = /[<>\n]/g;
const RE_TITLE_START = /[^ \t]/g;
const RE_DQUOTE_END = /["\n]/g;
const RE_SQUOTE_END = /['\n]/g;
const RE_PAREN_END = /[()\n]/g;
const RE_EMPHASIS_CLOSE = /_(?![\p{L}\p{N}\p{M}_])/gu;
const RE_STRONG_CLOSE = /__(?![\p{L}\p{N}\p{M}_])/gu;
const RE_DOLLAR_BEFORE = /[A-Za-z0-9\\$]/;
const RE_WWW_BEFORE = /[\w.@/-]/;
const RE_CURRENCY = /^\$\d[\d.,]*\s+\p{L}/u;

/**
 * The marks in a line, left to right, as one search of the line for the pattern found them. That
 * search looks from every `[`, `\(` and `_` to the end of the line for what closes it, so a long
 * line of them that never close took a minute. Here the pattern is tried only where a mark can
 * start, and where a closer may be far away, only if one is there: each closer is looked for
 * once, for every opener before it.
 */
export function* inlineMarks(source: string): Generator<RegExpExecArray> {
  // Fast exit for plain text with no markdown openers (avoids allocating ~15 closures per plain line).
  RE_OPENER.lastIndex = 0;
  let firstMatch = RE_OPENER.exec(source);
  if (firstMatch === null) return;

  const next = (pattern: RegExp, startsAt?: (index: number) => boolean): ((from: number) => number) => {
    let found = -1;
    return (from) => {
      if (found < from) {
        pattern.lastIndex = from;
        for (;;) {
          const index = pattern.exec(source)?.index;
          if (index === undefined) { found = Infinity; break; }
          if (startsAt === undefined || startsAt(index)) { found = index; break; }
          pattern.lastIndex = index + 1;
        }
      }
      return found;
    };
  };
  const afterNonSpace = (index: number): boolean => RE_NON_SPACE.test(source[index - 1] ?? "");
  const lineEnd = next(RE_LINE_END);
  const citationEnd = next(RE_CITATION_END);
  // `.` stops at these, and a formula is `.+?`
  const mathBreak = next(RE_MATH_BREAK);
  const mathClose = next(RE_MATH_CLOSE);
  const dollarClose = next(RE_DOLLAR_CLOSE);
  const labelEnd = next(RE_LABEL_END);
  const targetEnd = next(RE_TARGET_END);
  // `[x](<a b.md>)`, CommonMark's other form of a destination: it may hold spaces and parentheses,
  // and ends at the first `<` or `>` no backslash escapes, or at the line's end
  const escaped = (index: number): boolean => {
    let before = index;
    while (source[before - 1] === "\\") before -= 1;
    return (index - before) % 2 === 1;
  };
  const angleEnd = next(RE_ANGLE_END, (index) => source[index] === "\n" || !escaped(index));
  // what may follow a destination: `)`, or a title and then `)`. Each closer is asked from a
  // position that only grows, and the two forms end apart, so each reads its title with its own
  const titled = (): ((end: number) => boolean) => {
    const titleStart = next(RE_TITLE_START);
    const doubleQuoteEnd = next(RE_DQUOTE_END);
    const singleQuoteEnd = next(RE_SQUOTE_END);
    const parenthesisEnd = next(RE_PAREN_END);
    return (end) => {
      if (source[end] === ")") return true;
      if (source[end] !== " " && source[end] !== "\t") return false;
      const open = titleStart(end);
      const quote = source[open];
      const close = quote === '"' ? doubleQuoteEnd(open + 1) : quote === "'" ? singleQuoteEnd(open + 1) : quote === "(" ? parenthesisEnd(open + 1) : null;
      return close !== null && source[close] === (quote === "(" ? ")" : quote) && source[close + 1] === ")";
    };
  };
  const closesTarget = titled();
  const closesAngle = titled();
  const emphasisClose = next(RE_EMPHASIS_CLOSE, afterNonSpace);
  const strongClose = next(RE_STRONG_CLOSE, afterNonSpace);
  const closesLink = (target: number): boolean => {
    if (source[target] === "<") {
      const close = angleEnd(target + 1);
      return close > target + 1 && source[close] === ">" && closesAngle(close + 1);
    }
    const end = targetEnd(target);
    return end > target && closesTarget(end);
  };
  let from = 0;
  for (;;) {
    let start: number | undefined;
    if (firstMatch !== null) {
      start = firstMatch.index;
      firstMatch = null;
    } else {
      RE_OPENER.lastIndex = from;
      start = RE_OPENER.exec(source)?.index;
    }
    if (start === undefined) return;
    from = start + 1;
    let pattern: RegExp | null = RE_MARKER;
    const char = source[start];
    if (char === ":") {
      if (!(citationEnd(start + 21) < lineEnd(start + 21))) pattern = null;
    } else if (char === "\\") {
      if (!(mathClose(start + 3) < mathBreak(start + 2))) pattern = null;
    } else if (char === "$") {
      if (RE_DOLLAR_BEFORE.test(source[start - 1] ?? "") || !(dollarClose(start + 2) < mathBreak(start + 1))) pattern = null;
    } else if (char === "[") {
      const label = labelEnd(start + 1);
      if (!(label > start + 1 && source[label] === "]" && source[label + 1] === "(" && closesLink(label + 2))) pattern = null;
    } else if (char === "w") {
      if (RE_WWW_BEFORE.test(source[start - 1] ?? "")) pattern = null;
    } else if (char === "*") {
      if (source[start - 1] === "*") pattern = RE_STRONG;
    } else if (char === "_") {
      const end = lineEnd(start + 1);
      if (RE_WORD.test(charBefore(source, start))) continue;
      if (!(source[start + 1] === "_" && strongClose(start + 3) < end)) pattern = emphasisClose(start + 2) < end ? RE_EMPHASIS : null;
    }
    if (pattern === null) continue;
    pattern.lastIndex = start;
    const match = pattern.exec(source);
    if (match === null) continue;
    if (char === "$" && RE_CURRENCY.test(match[0])) continue;
    from = start + match[0].length;
    yield match;
  }
}

function inlineLink(inside: string): { destination: string; title?: string } {
  // the brackets are not part of the destination. Only `\<` and `\>` are read as escapes: any other
  // backslash stays, as in a destination without them, so a Windows path keeps its separators
  const angle = /^<((?:[^<>\n\\]|\\[^\n])+)>/u.exec(inside);
  if (angle !== null) return { destination: angle[1]!.replace(/\\([<>])/g, "$1"), title: inside.slice(angle[0].length).trim().slice(1, -1) };
  const space = inside.search(/\s/);
  return space === -1 ? { destination: inside } : { destination: inside.slice(0, space), title: inside.slice(space).trim().slice(1, -1) };
}

export function parseInline(source: string, links = true, depth = 0): InlineNode[] {
  if (depth > MAX_INLINE_DEPTH) return source === "" ? [] : [{ type: "text", value: source }];
  const nodes: InlineNode[] = [];
  let offset = 0;
  for (const match of inlineMarks(source)) {
    const index = match.index ?? 0;
    let token = match[0];
    const image = token.startsWith("[") && index > offset && source[index - 1] === "!";
    const textEnd = image ? index - 1 : index;
    if (textEnd > offset) nodes.push(...plainText(source.slice(offset, textEnd), links));
    if (token.startsWith(":codex-file-citation{")) {
      const citation = links ? codexFileCitation(token) : null;
      nodes.push(citation === null ? { type: "text", value: token }
        : { type: "file", path: citation.path, children: [{ type: "text", value: citation.label }] });
    } else if (token.startsWith("file:///")) {
      token = trimUrl(token);
      const path = fileUriPath(token);
      nodes.push(links && path !== null ? { type: "file", path, children: [{ type: "text", value: token }] } : { type: "text", value: token });
    } else if (token.startsWith("<")) {
      const url = token.slice(1, -1);
      nodes.push(links ? { type: "link", href: url, children: [{ type: "text", value: url }] } : { type: "text", value: token });
    } else if (/^(?:https?:|www\.)/i.test(token)) {
      token = trimUrl(token);
      const href = /^www\./i.test(token) ? `https://${token}` : token;
      nodes.push(links ? { type: "link", href, children: [{ type: "text", value: token }] } : { type: "text", value: token });
    } else if (token.startsWith("`")) {
      nodes.push(links ? linkTaskCode(token.slice(1, -1)) : { type: "code", value: token.slice(1, -1) });
    } else if (token.startsWith("\\(")) {
      nodes.push({ type: "math", value: token.slice(2, -2) });
    } else if (token.startsWith("$")) {
      nodes.push({ type: "math", value: token.slice(1, -1), dollar: true });
    } else if (token.startsWith("[")) {
      const close = token.indexOf("]");
      const label = token.slice(1, close);
      const { destination: target, title } = inlineLink(token.slice(close + 2, -1));
      const href = safeMarkdownHref(target) ?? webLikeHref(target);
      const children = parseInline(label, false, depth);
      const shown: InlineNode = href !== null ? (title ? { type: "link", href, title, children } : { type: "link", href, children })
        : markdownFileNode(target, children) ?? { type: "text", value: label };
      if (image) nodes.push({ type: "image", alt: label, src: target, fallback: [{ type: "text", value: "!" }, shown] });
      else nodes.push(shown);
    } else if (token.startsWith("**") || token.startsWith("__")) {
      nodes.push({ type: "strong", children: parseInline(token.slice(2, -2), links, depth + 1) });
    } else if (token.startsWith("~~")) {
      nodes.push({ type: "del", children: parseInline(token.slice(2, -2), links, depth + 1) });
    } else {
      nodes.push({ type: "em", children: parseInline(token.slice(1, -1), links, depth + 1) });
    }
    offset = index + token.length;
  }
  if (offset < source.length) nodes.push(...plainText(source.slice(offset), links));
  return nodes;
}

function plainText(value: string, links: boolean): InlineNode[] {
  return links ? linkTaskIds(value) : [{ type: "text", value }];
}

// `s`: the text may hold a line separator (U+2028) that `.` would stop at, and the pattern then
// tries every split of the spaces before it; with it the line is an item, as it reads
const listLine = /^(\s*)([-*]|\d+\.)\s+(.+)$/s;
/**
 * The line under a table's header: two or more cells of dashes (`---`, `:-:`; one dash is enough, as on GitHub), with or without
 * the outer pipes. Read cell by cell: one pattern for the whole line tries every way to share
 * a run of spaces between its parts, and a long blank line takes seconds.
 */
export function isTableSeparator(line: string): boolean {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  const columns = row.split("|");
  return columns.length >= 2 && columns.every((column) => /^:?-+:?$/.test(column.trim()));
}

function cells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}
function lineAt(lines: string[], index: number): string {
  return lines[index] ?? "";
}
function startsTable(lines: string[], index: number): boolean {
  return lineAt(lines, index).includes("|") && isTableSeparator(lineAt(lines, index + 1));
}
function parseTable(lines: string[], start: number, within = 0): { block: MarkdownBlock; next: number } {
  const header = cells(lineAt(lines, start)).map((cell) => parseInline(cell));
  let index = start + 2;
  const rows: InlineNode[][][] = [];
  const inItem = (line: string): boolean => within === 0 || ((/^\s*/.exec(line)?.[0].length ?? 0) >= within && !listLine.test(line));
  while (index < lines.length && lineAt(lines, index).includes("|") && lineAt(lines, index).trim() !== "" && inItem(lineAt(lines, index))) {
    rows.push(cells(lineAt(lines, index)).map((cell) => parseInline(cell)));
    index += 1;
  }
  return { block: { type: "table", header, rows }, next: index };
}

const FENCE_CLOSE = /^\s{0,3}(`{3,})\s*$/;
const ITEM_FENCE_CLOSE = /^\s*(`{3,})\s*$/;

function closesFence(line: string, length: number, indented: boolean): boolean {
  const close = (indented ? ITEM_FENCE_CLOSE : FENCE_CLOSE).exec(line);
  return close !== null && close[1]!.length >= length;
}

function startsBlock(lines: string[], index: number, html = false, visualizations = false): boolean {
  const line = lines[index] ?? "";
  return (visualizations && visualizationReference(line) !== null) || (html && startsHtml(line)) || /^\s*(?:\\\[|\$\$)/.test(line) || /^\s{0,3}```/.test(line) || /^#{1,6}\s+/.test(line) || /^\s*>/.test(line) || /^(?:\s*[-*_]){3,}\s*$/.test(line) || listLine.test(line)
    || startsTable(lines, index);
}

/** An item's text, with a GitHub task box (`[x]`, `[X]`, `[ ]`) read off its start. */
function listItem(text: string): ListItem {
  const task = /^\[([ xX])\](?:\s+(.*))?$/.exec(text);
  if (task === null) return { content: parseInline(text) };
  return { content: parseInline(task[2] ?? ""), checked: task[1] !== " " };
}

function parseList(lines: string[], start: number, visualizations = false): { block: ListBlock; next: number } {
  const first = listLine.exec(lineAt(lines, start));
  if (first === null) return { block: { type: "list", ordered: false, items: [] }, next: start + 1 };
  const baseIndent = (first[1] ?? "").length;
  const ordered = /\d/.test(first[2] ?? "");
  const number = ordered ? Number.parseInt(first[2] ?? "1", 10) : 1;
  const block: ListBlock = { type: "list", ordered, ...(ordered && number !== 1 ? { start: number } : {}), items: [] };
  const numbers: number[] = [];
  let index = start;
  while (index < lines.length) {
    if (block.items.length > 0 && !listLine.test(lineAt(lines, index))) {
      let ahead = index;
      while (ahead < lines.length && lineAt(lines, ahead).trim() === "") ahead += 1;
      const line = lineAt(lines, ahead);
      const indent = /^\s*/.exec(line)?.[0].length ?? 0;
      const sibling = listLine.exec(line);
      if (sibling !== null && (sibling[1] ?? "").length === baseIndent && /\d/.test(sibling[2] ?? "") === ordered) { index = ahead; continue; }
      if (sibling !== null && (sibling[1] ?? "").length >= baseIndent + 2) { index = ahead; continue; }
      if (ahead < lines.length && sibling === null && indent >= baseIndent + 2 && startsTable(lines, ahead)) {
        const item = block.items.at(-1)!;
        const table = parseTable(lines, ahead, baseIndent + 2);
        (item.blocks ??= []).push(table.block);
        index = table.next;
        continue;
      }
      const reference = visualizations && ahead < lines.length && sibling === null && indent >= baseIndent + 2 ? visualizationReference(line) : null;
      if (reference !== null) {
        (block.items.at(-1)!.blocks ??= []).push({ type: "visualization", ...reference });
        index = ahead + 1;
        continue;
      }
      // A fence indented to the item's content past what a top-level fence may be (3 spaces) is the item's
      // own code block, as CommonMark reads a list item; read as a line it broke the list and drew the fence and its body
      // as text. A fence indented 3 or less still ends the list and is drawn by parseMarkdown, as before.
      const itemFence = ahead < lines.length && sibling === null && indent >= baseIndent + 2 && indent > 3 ? /^(\s*)(`{3,})\s*([^`]*)/.exec(line) : null;
      if (itemFence !== null) {
        const pad = itemFence[1] ?? "";
        const fenceLength = itemFence[2]!.length;
        const body: string[] = [];
        let at = ahead + 1;
        while (at < lines.length && !closesFence(lineAt(lines, at), fenceLength, true)) {
          const bodyLine = lineAt(lines, at++);
          body.push(bodyLine.startsWith(pad) ? bodyLine.slice(pad.length) : bodyLine.trimStart());
        }
        if (at < lines.length) at += 1;
        (block.items.at(-1)!.blocks ??= []).push({ type: "code", language: (itemFence[3] ?? "").trim(), value: body.join("\n") });
        index = at;
        continue;
      }
      if (ahead < lines.length && sibling === null && indent >= baseIndent + 2 && !/^\s*```/.test(line)) {
        const item = block.items.at(-1)!;
        const last = item.blocks?.at(-1);
        if (last === undefined) {
          // added to, not copied: an item of thousands of lines copies itself at every one
          item.content.push({ type: "text", value: " " });
          for (const node of parseInline(line.trim())) item.content.push(node);
        } else {
          if (startsBlock(lines, ahead, false, visualizations)) break;
          if (last.type === "paragraph" && ahead === index) last.lines.push(parseInline(line.trim()));
          else item.blocks!.push({ type: "paragraph", lines: [parseInline(line.trim())] });
        }
        index = ahead + 1;
        continue;
      }
      break;
    }
    const match = listLine.exec(lineAt(lines, index));
    if (match === null || (match[1] ?? "").length < baseIndent) break;
    if ((match[1] ?? "").length >= baseIndent + 2) {
      const parent = block.items.at(-1);
      if (parent === undefined) break;
      const nested = parseList(lines, index, visualizations);
      (parent.blocks ??= []).push(nested.block);
      index = nested.next;
      continue;
    }
    if ((match[1] ?? "").length !== baseIndent || /\d/.test(match[2] ?? "") !== ordered) break;
    block.items.push(listItem(match[3] ?? ""));
    if (ordered) numbers.push(Number.parseInt(match[2] ?? "1", 10));
    index += 1;
  }
  const counts = numbers.every((written, at) => written === number + at);
  const lazy = numbers.length > 1 && numbers[1] === number;
  const drawable = numbers.every((written) => written <= LIST_NUMBER_LIMIT);
  if (!counts && !lazy && drawable) block.items.forEach((item, at) => { item.number = numbers[at]; });
  return { block, next: index };
}

/** KaTeX reads a formula one call per group: nested deeper than this, it is shown as its source. */
const MAX_MATH_DEPTH = 100;

/**
 * Whether a formula's braces nest deeper than anyone writes them. KaTeX takes over a second on
 * thousands of nested fractions before it gives up, with the page waiting on it.
 */
export function mathNestsTooDeep(value: string): boolean {
  let depth = 0;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === "\\") index += 1;
    else if (char === "{") { depth += 1; if (depth > MAX_MATH_DEPTH) return true; }
    else if (char === "}" && depth > 0) depth -= 1;
  }
  return false;
}

function wholeFormula(line: string): boolean {
  const open = /^\s*(\\\[|\$\$)/.exec(line);
  if (open === null) return false;
  const close = line.indexOf(open[1] === "$$" ? "$$" : "\\]", open[0].length);
  return close !== -1 && line.slice(close + 2).trim() === "";
}

export const FOLD_CODE_AFTER_LINES = 30;
export const FOLDED_CODE_LINES = 20;

export function foldCode(value: string): { head: string; lines: number } | null {
  const lines = value.split("\n");
  if (lines.length <= FOLD_CODE_AFTER_LINES) return null;
  return { head: lines.slice(0, FOLDED_CODE_LINES).join("\n"), lines: lines.length };
}

/**
 * Past this many characters an output folds even in few lines: one long line wraps into hundreds on
 * a phone. About 20 wrapped lines on a phone, as the line fold shows.
 */
export const FOLD_OUTPUT_CHARS = 1000;

export function foldToolOutput(output: string): { head: string; lines: number | null } | null {
  const byLines = foldCode(output);
  const head = byLines?.head ?? output;
  if (head.length <= FOLD_OUTPUT_CHARS) return byLines;
  const end = head.lastIndexOf("\n", FOLD_OUTPUT_CHARS);
  let cut = end > FOLD_OUTPUT_CHARS / 2 ? end : FOLD_OUTPUT_CHARS;
  // never between the two halves of a character outside the BMP (an emoji): half of one draws as a replacement glyph
  const last = head.charCodeAt(cut - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut -= 1;
  return { head: head.slice(0, cut), lines: byLines?.lines ?? null };
}

const MAX_QUOTE_DEPTH = 32;

/** A line's quote marks, read as parseMarkdown reads them (`^\s*>\s?`, a no-break space too). */
const QUOTE_PREFIX = /^(?:\s*>\s?)*/;
const quoteDepth = (prefix: string): number => prefix.split(">").length - 1;

/**
 * Whether `last`, the line after `head`, is inside a code fence or display formula still open, or
 * indented under an open list item where a fence may begin: what streams there is code or TeX, not
 * marks to close. Fences are read as parseMarkdown and parseList read them, inside quotes and
 * nested items too; a formula runs from its opener to its own closer or a blank line, which may
 * count one open where parseMarkdown has ended it, never the other way.
 */
function tailInBlock(head: string, last: string): { inBlock: boolean; inListItem: boolean } {
  let fence: { depth: number; length: number; indented: boolean } | null = null;
  let math: string | null = null;
  let listDepth = 0;
  const lists: { indent: number; ordered: boolean }[] = [];
  for (const raw of head === "" ? [] : head.slice(0, -1).split("\n")) {
    const prefix = QUOTE_PREFIX.exec(raw)![0];
    const depth = quoteDepth(prefix);
    const line = raw.slice(prefix.length);
    if (fence !== null) {
      // a fence in a quote ends where the quote does
      if (depth >= fence.depth) {
        if (depth === fence.depth && closesFence(line, fence.length, fence.indented)) fence = null;
        continue;
      }
      fence = null;
    }
    if (depth !== listDepth) {
      lists.length = 0;
      listDepth = depth;
    }
    if (math !== null) {
      if (line.trim() === "" || line.includes(math)) { math = null; continue; }
      if (!/^\s{0,3}```/.test(line)) continue;
      math = null;
    }
    if (line.trim() === "") continue;
    const item = listLine.exec(line);
    if (item !== null) {
      const indent = (item[1] ?? "").length;
      const ordered = /\d/.test(item[2] ?? "");
      while (lists.length > 0) {
        const top = lists.at(-1)!;
        if (indent >= top.indent + 2) { lists.push({ indent, ordered }); break; }
        if (indent === top.indent && ordered === top.ordered) break;
        lists.pop();
      }
      if (lists.length === 0) lists.push({ indent, ordered });
      continue;
    }
    const indent = /^\s*/.exec(line)?.[0].length ?? 0;
    while (lists.length > 0 && indent < lists.at(-1)!.indent + 2) lists.pop();
    if (lists.length > 0 && indent > 3) {
      const nested = /^\s*(`{3,})/.exec(line);
      if (nested !== null) { fence = { depth, length: nested[1]!.length, indented: true }; continue; }
    }
    const topFence = /^ {0,3}(`{3,})/.exec(line);
    if (topFence !== null) {
      lists.length = 0;
      fence = { depth, length: topFence[1]!.length, indented: false };
      continue;
    }
    const open = /^\s*(\\\[|\$\$)/.exec(line);
    const close = open?.[1] === "$$" ? "$$" : "\\]";
    if (open !== null && !line.slice(open[0].length).includes(close)) math = close;
  }
  const lastPrefix = QUOTE_PREFIX.exec(last)![0];
  const lastDepth = quoteDepth(lastPrefix);
  if ((fence !== null && lastDepth >= fence.depth) || math !== null) return { inBlock: true, inListItem: false };
  const lastIndent = /^\s*/.exec(last.slice(lastPrefix.length))?.[0].length ?? 0;
  return { inBlock: false, inListItem: lastDepth === listDepth && lists.length > 0 && lastIndent > 3 && lastIndent >= lists[0]!.indent + 2 };
}

type StreamMark = "`" | "**" | "__" | "~~" | "~" | "*" | "_";

/**
 * A reply still streaming, as it will read once its last line is whole: on that line a `**`, `__`,
 * `~~`, `*`, `_` or backtick still waiting for its closer is closed, one with nothing after it yet
 * is held back, and a link whose address is still arriving shows its words, so the marks never
 * flash as raw symbols. Only for drawing: the text kept and copied is the agent's own, and a reply
 * that has ended is drawn from it. Inside an unclosed code fence or formula nothing changes.
 */
export function healStreamingMarkdown(source: string): string {
  const text = source.replace(/\r\n?/g, "\n");
  const start = text.lastIndexOf("\n") + 1;
  const head = text.slice(0, start);
  const line = text.slice(start);
  if (line.trim() === "") return text;
  const { inBlock, inListItem } = tailInBlock(head, line);
  if (inBlock) return text;
  const prefix = QUOTE_PREFIX.exec(line)![0];
  const body = line.slice(prefix.length);
  if ((inListItem ? /^\s*```/ : /^ {0,3}```/).test(body) || /^\s*(?:\\\[|\$\$)/.test(body)) return text;
  // the first backticks of a fence
  if ((inListItem ? /^\s*`{1,2}$/ : /^ {0,3}`{1,2}$/).test(body)) return head + prefix;
  // what is open, innermost last: each mark at most once (its next copy closes it), links any number of times
  const stack: ({ mark: StreamMark | "["; at: number; image: boolean; target?: number })[] = [];
  // where each mark and each link's `[` stands in the stack: a line of thousands of `[` is read once, not once per `]`
  const marks = new Map<StreamMark, number>();
  const labels: number[] = [];
  const truncate = (length: number): void => {
    stack.length = length;
    for (const [mark, at] of marks) if (at >= length) marks.delete(mark);
    while ((labels.at(-1) ?? -1) >= length) labels.pop();
  };
  const word = /[\p{L}\p{N}\p{M}_]/u;
  // a formula or an `<address>` still arriving: what follows is TeX or address, every `*` in it kept
  const unhealed = /\\\(|<https?:\/\//y;
  // what the parser already reads whole (code, a formula, a link, an address, closed emphasis): its marks are spent
  const whole = inlineMarks(line);
  let next = whole.next();
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    const top = stack.at(-1);
    if (top?.mark === "`") { if (char === "`") stack.pop(); continue; }
    if (top?.target !== undefined) { if (char === ")") truncate(stack.length - 1); continue; }
    while (!next.done && next.value.index < index) next = whole.next();
    if (!next.done && next.value.index === index) { index += next.value[0].length - 1; next = whole.next(); continue; }
    unhealed.lastIndex = index;
    if ((char === "\\" || char === "<") && unhealed.test(line)) break;
    if (char === "\\") { index += 1; continue; }
    if (char === "`") { stack.push({ mark: "`", at: index, image: false }); continue; }
    // `arr[0](x` is an index and a call, not a link's words: a link's `[` follows no word
    if (char === "[") { if (line[index - 1] === "!" || !word.test(charBefore(line, index))) { labels.push(stack.length); stack.push({ mark: "[", at: index, image: line[index - 1] === "!" }); } continue; }
    if (char === "]") {
      const label = labels.at(-1);
      if (label === undefined) continue;
      // what opened inside the words closed with them
      if (line[index + 1] === "(") { truncate(label + 1); stack[label]!.target = index + 1; index += 1; }
      else truncate(label);
      continue;
    }
    if (char !== "*" && char !== "_" && char !== "~") continue;
    let run = 1;
    while (line[index + run] === char) run += 1;
    const after = line[index + run];
    // a lone `~` is a mark only as the line's last character: the first half of a `~~`
    const mark = (run === 1 && (char !== "~" || after === undefined) ? char : run === 2 ? char + char : null) as StreamMark | null;
    if (mark !== null) {
      const open = marks.get(mark);
      if (open !== undefined) {
        if (char !== "_" || (/\S/.test(line[index - 1] ?? "") && !word.test(after ?? ""))) truncate(open);
      // one at the line's end is held back whatever it follows: it may be half of a closer (`~~old~`).
      // Others open onto a word, not a glob's `*.ts`; `*` and `_` after no word (`a*b`), `**` and `~~`
      // after a letter too (`이것은**중요**`), not a digit (`2**10`)
      } else if (after === undefined || (/\S/.test(after) && !/[./]/.test(after)
        && (!word.test(charBefore(line, index)) || (run === 2 && char !== "_" && /\p{L}/u.test(charBefore(line, index)))))) {
        marks.set(mark, stack.length);
        stack.push({ mark, at: index, image: false });
      }
    }
    index += run - 1;
  }
  let healed = line;
  for (const open of stack.reverse()) {
    if (open.mark === "[") {
      // an image still arriving would be fetched from half its address: it waits whole
      if (open.image) healed = healed.slice(0, open.at - 1);
      if (open.image || open.target === undefined) continue;
      const label = healed.slice(open.at + 1, open.target - 1);
      // its words, read as text, unless they would read as more than the link's words do: an address
      // of their own, or a heading or list at a paragraph's start. Those wait as a link to nowhere,
      // which parseInline draws as its words, unread
      const plain = /<|:\/\/|www\./i.test(label) || (healed.slice(prefix.length, open.at).trim() === "" && /^\s*(?:#|>|[-*+]\s|\d+\.\s|```)/.test(label));
      healed = plain ? `${healed.slice(0, open.target + 1)}#)` : healed.slice(0, open.at) + label;
    } else if (healed.slice(open.at + open.mark.length).trim() === "") {
      healed = healed.slice(0, open.at);
    } else {
      // a closer goes after the words, not the spaces after them, or `_` would not close
      const words = open.mark === "`" ? healed : healed.trimEnd();
      healed = words + open.mark + healed.slice(words.length);
    }
  }
  return head + healed;
}

export function parseMarkdown(source: string, depth = 0, html = false, visualizations = false): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;
  const unclosedMath = { "\\[": 0, "$$": 0 };
  while (index < lines.length) {
    const line = lineAt(lines, index);
    if (line.trim() === "") { index += 1; continue; }

    const visualization = visualizations ? visualizationReference(line) : null;
    if (visualization !== null) {
      blocks.push({ type: "visualization", ...visualization });
      index += 1;
      continue;
    }

    const fence = /^( {0,3})(`{3,})\s*([^`]*)/.exec(line);
    if (fence !== null) {
      const indent = fence[1] ?? "";
      const fenceLength = fence[2]!.length;
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !closesFence(lineAt(lines, index), fenceLength, false)) {
        const bodyLine = lineAt(lines, index++);
        body.push(bodyLine.startsWith(indent) ? bodyLine.slice(indent.length) : bodyLine.trimStart());
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", language: (fence[3] ?? "").trim(), value: body.join("\n") });
      continue;
    }

    const display = /^\s*(\\\[|\$\$)(.*)$/.exec(line);
    const open = display?.[1] as keyof typeof unclosedMath | undefined;
    if (display !== null && open !== undefined && index >= unclosedMath[open]) {
      const close = open === "$$" ? "$$" : "\\]";
      const body: string[] = [];
      let next = index;
      let part = display[2] ?? "";
      let complete = false;
      while (true) {
        const at = part.indexOf(close);
        if (at !== -1 && next === index && part.slice(at + 2).trim() !== "") break;
        if (at !== -1 && part.slice(at + 2).trim() === "") {
          body.push(part.slice(0, at));
          const raw = body.join("\n");
          const value = next === index ? raw.trim() : raw.replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, "");
          blocks.push(open === "$$" ? { type: "math", value, dollar: true, ...(next === index ? { oneLine: true as const } : {}) } : { type: "math", value });
          index = next + 1;
          complete = true;
          break;
        }
        body.push(part);
        next += 1;
        if (next >= lines.length || lineAt(lines, next).trim() === "" || /^\s{0,3}```/.test(lineAt(lines, next)) || wholeFormula(lineAt(lines, next))
          || (open === "$$" ? /^\s*\\\[/ : /^\s*\$\$/).test(lineAt(lines, next))) break;
        part = lineAt(lines, next);
      }
      if (complete) continue;
      unclosedMath[open] = next;
    }

    if (html && startsHtml(line)) {
      const read = parseHtmlBlock(lines, index);
      blocks.push(...read.blocks);
      index = read.next;
      continue;
    }

    const heading = /^(#{1,6})\s+(.+)$/s.exec(line);
    if (heading !== null) {
      blocks.push({ type: "heading", level: (heading[1] ?? "#").length as 1 | 2 | 3 | 4 | 5 | 6, content: parseInline(heading[2] ?? "") });
      index += 1;
      continue;
    }

    if (/^(?:\s*[-*_]){3,}\s*$/.test(line)) {
      blocks.push({ type: "hr" });
      index += 1;
      continue;
    }

    if (/^\s*>/.test(line)) {
      const quoted: string[] = [];
      while (index < lines.length && /^\s*>/.test(lineAt(lines, index))) quoted.push(lineAt(lines, index++).replace(/^\s*>\s?/, ""));
      // a line of thousands of ">" (text nobody wrote by hand) would otherwise overflow the stack
      blocks.push({ type: "blockquote", blocks: depth < MAX_QUOTE_DEPTH ? parseMarkdown(quoted.join("\n"), depth + 1, html, visualizations)
        : [{ type: "paragraph", lines: quoted.map((quotedLine) => parseInline(quotedLine)) }] });
      continue;
    }

    if (listLine.test(line)) {
      const parsed = parseList(lines, index, visualizations);
      blocks.push(parsed.block);
      index = parsed.next;
      continue;
    }

    if (startsTable(lines, index)) {
      const table = parseTable(lines, index);
      blocks.push(table.block);
      index = table.next;
      continue;
    }

    const paragraph: InlineNode[][] = [];
    while (index < lines.length && lineAt(lines, index).trim() !== "" && (paragraph.length === 0 || !startsBlock(lines, index, html, visualizations))) {
      paragraph.push(parseInline(lineAt(lines, index)));
      index += 1;
    }
    blocks.push({ type: "paragraph", lines: paragraph });
  }
  return blocks;
}
