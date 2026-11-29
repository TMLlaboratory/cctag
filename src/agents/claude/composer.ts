import { stripVTControlCharacters } from "node:util";
import { cellWidth } from "../../backend/side-pane.js";

/** What the input row holds, judged from its styling alone: no key is typed to find out. */
export type ComposerContent = "empty" | "suggestion" | "draft" | "ambiguous";

export interface ClaudeComposer {
  content: ComposerContent;
  stashed: boolean;
  idle: boolean;
}

export const COMPOSER_BOTTOM_RULE_RE = /^[─━]+$/u;
// /rename draws the session name into the upper rule only (Claude Code 2.1.291, #28).
export const NAMED_COMPOSER_TOP_RULE_RE = /^[─━]+ .+ [─━]+$/u;
const SGR = /\x1b\[[0-9;]*m/g;
const ALTERNATE_SCREEN = /\x1b\[\?(?:47|1047|1049)h/u;
const ALTERNATE_PAINT = /^\x1b\[\?1049h\x1b\[!p(\x1b\[\?25l)?(?:\x1b\[\?(?:1000|1002|1003|1004|1006|2004|2031)h)*\x1b\[3g(?:\x1b\[\d+G\x1bH)*\x1b\[H/u;
const ALTERNATE_TRAILER = /^\x1b\[>4;2m\x1b\[\d+;\d+H\x1b\[0m(?:\x1b\[=\d+;\d+u)?(?:\x1b\(B)?(?:\x1b\]2;[^\p{Cc}]*\x1b\\)?(?:\x1b\[\?9001l)?\x1b\]7501;[^\p{Cc}]*\x1b\\$/u;

export function parseClaudeHcComposer(ansi: string, cols: number, rows?: number): ClaudeComposer | null {
  if (!ansi.startsWith("\x18\x1b[!p") || !ansi.includes("\x1b[H\x1b[2J")) return null;
  // Accepting a caret without the final status report could accept a truncated paint.
  const position = /\x1b\[>4;2m\x1b\[(\d+);(\d+)H\x1b\[0m[^\r\n]*\x1b\]7501;[^\r\n]*:app=claude-code(?::[^\x1b\r\n]*)?\x1b\\$/u.exec(ansi);
  if (!position) return null;
  const paint = ansi.slice(0, position.index);
  const index = Number(position[1]) - 1;
  const column = Number(position[2]);
  const alternate = ALTERNATE_SCREEN.exec(paint);
  if (!alternate) return parseFrame(paint.split("\r\n"), index, cols, column);
  // The observer serializes the inactive main screen first. Cursor coordinates belong to the alternate paint.
  const prefix = ALTERNATE_PAINT.exec(paint.slice(alternate.index));
  if (!prefix || !ALTERNATE_TRAILER.test(position[0])) return null;
  const active = paint.slice(alternate.index + prefix[0].length);
  const lines = active.split("\r\n");
  if (lines.length !== rows || /[\p{Cc}]/u.test(active.replace(SGR, "").replaceAll("\r\n", ""))) return null;
  return parseFrame(lines, index, cols, column, !prefix[1]);
}

function parseFrame(lines: string[], index: number, cols: number, column?: number, visibleNativeCaret = false): ClaudeComposer | null {
  const row = lines[index];
  const upper = stripVTControlCharacters(lines[index - 1] ?? "");
  const lower = stripVTControlCharacters(lines[index + 1] ?? "");
  if (!row || !COMPOSER_BOTTOM_RULE_RE.test(lower) || lower.length !== cols) return null;
  if (upper !== lower && (!NAMED_COMPOSER_TOP_RULE_RE.test(upper) ||
    [...upper].reduce((width, char) => width + cellWidth(char.codePointAt(0)!), 0) !== cols)) return null;
  const footer = lines.slice(index + 2).map(stripVTControlCharacters).join("\n").trimEnd();
  if (footer.split("\n").some((line) => !/^ {2,}\S/u.test(line)) ||
    /(?:^|\s)❯|esc to (?:close|exit)/iu.test(footer)) return null;
  if (!row.startsWith("❯\u00a0")) return null;
  const cells = styledCells(row.slice(2));
  if (!cells) return null;
  const text = cells.map(({ char }) => char).join("");
  if (/[\p{C}\u00a0]/u.test(text) || /\[(?:Pasted|Image)\b/i.test(text)) return null;
  const carets = cells.flatMap((cell, at) => (cell.reverse ? [at] : []));
  if (carets.length > 1) return null;
  const caret = carets[0];
  const native = visibleNativeCaret && caret === undefined && column !== undefined;
  if (!native) {
    if (caret === undefined) return null;
    const caretColumn = 3 + cells.slice(0, caret).reduce((width, { char }) => width + cellWidth(char.codePointAt(0)!), 0);
    if (column !== undefined && column !== caretColumn) return null;
  }
  const atStart = native ? column === 3 : caret === 0;
  const plain = cells.some(({ char, faint, reverse }) => !faint && !reverse && char.trim());
  const faint = cells.some(({ char, faint, reverse }) => faint && !reverse && char.trim());
  // The caret cell is drawn reversed without its faint attribute, so a letter under it cannot be told apart.
  const covered = caret !== undefined && cells[caret]!.char.trim() !== "";
  const content: ComposerContent = plain ? "draft"
    : faint ? (atStart ? "suggestion" : "ambiguous")
    : covered ? "ambiguous" : "empty";
  const preceding = stripVTControlCharacters(lines.slice(1, index - 1).join("\n")).trimEnd().split("\n").at(-1) ?? "";
  const idle = !/^[✳✽✻]\s.*…/u.test(preceding.trimStart()) && !/esc to (?:interrupt|cancel)/i.test(footer);
  const banner = lines[index - 2] ?? "";
  // The fullscreen renderer right-aligns the stash banner above the rules instead of in the footer.
  const fullscreenStash = native && /^ +\x1b\[0m\x1b\[38;2;153;153;153m draft stashed\x1b\[0m$/u.test(banner) &&
    stripVTControlCharacters(banner).length === cols - 2;
  if (native && !fullscreenStash && /\bdraft stashed\s*$/u.test(stripVTControlCharacters(banner))) return null;
  const stashed = fullscreenStash || /\bdraft stashed\s*$/m.test(footer);
  return { content, stashed, idle };
}

function styledCells(row: string): { char: string; faint: boolean; reverse: boolean }[] | null {
  const cells: { char: string; faint: boolean; reverse: boolean }[] = [];
  let faint = false;
  let reverse = false;
  for (const part of row.split(/(\x1b\[[0-9;]*m)/u)) {
    const sgr = /^\x1b\[([0-9;]*)m$/u.exec(part);
    if (!sgr) {
      if (part.includes("\x1b")) return null;
      for (const char of part) cells.push({ char, faint, reverse });
      continue;
    }
    const codes = sgr[1]!.split(";");
    for (let i = 0; i < codes.length; i++) {
      const code = Number(codes[i] || "0");
      if (code === 38 || code === 48 || code === 58) i += codes[i + 1] === "5" ? 2 : 4;
      else if (code === 0) faint = reverse = false;
      else if (code === 2) faint = true;
      else if (code === 22) faint = false;
      else if (code === 7) reverse = true;
      else if (code === 27) reverse = false;
      // An attribute this reader does not model, such as underline, could mark a selection rather than input.
      else if (code !== 39 && code !== 49) return null;
    }
  }
  return cells;
}
