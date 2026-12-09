import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseClaudeHcComposer } from "./composer.js";

const namedCapture: { cols: number; frame: string; inverseFrame: string } = JSON.parse(
  readFileSync(new URL("./__fixtures__/hc-named-composer.ansi.json", import.meta.url), "utf8"),
);
const alternateCapture: { cols: number; rows: number; frame: string } = JSON.parse(
  readFileSync(new URL("./__fixtures__/hc-alternate-native-composer.ansi.json", import.meta.url), "utf8"),
);
const japaneseSuggestion: { cols: number; rows: number; frame: string } = JSON.parse(
  readFileSync(new URL("./__fixtures__/hc-alternate-japanese-suggestion.ansi.json", import.meta.url), "utf8"),
);
const suggestionText = "それでお願い、A4横1ページで作って";
const fullscreen: { cols: number; rows: number; paints: Record<string, string> } = JSON.parse(
  readFileSync(new URL("./__fixtures__/hc-fullscreen-composer.ansi.json", import.meta.url), "utf8"),
);

for (const [backend, parse, width] of [
  ["hc", parseClaudeHcComposer, 200],
] as const) {
  const captures: Record<"mode-default" | "mode-auto" | "slash-dropdown", string> = JSON.parse(
    readFileSync(new URL(`./__fixtures__/${backend}-composer.ansi.json`, import.meta.url), "utf8"),
  );

  test(`${backend} recognizes the captured default and auto Claude composers`, () => {
    assert.doesNotMatch(captures["mode-default"], /shift\+tab to cycle/iu);
    assert.match(captures["mode-auto"], /shift\+tab to cycle/iu);
    for (const mode of ["mode-default", "mode-auto"] as const) {
      const parsed = parse(captures[mode], width);
      assert.deepEqual(parsed, { content: "empty", stashed: false, idle: true }, mode);
    }
  });

  test(`${backend} recognizes a named upper rule`, () => {
    const rows = namedCapture.inverseFrame.split("\r\n");
    const prompt = rows.findIndex((row) => row.startsWith("❯\u00a0"));
    assert.ok(prompt > 0);
    const parseNamed = (paint: string) => parse(paint, width, rows.length);
    const paint = rows.join("\r\n");
    const parsed = parseNamed(paint);
    assert.ok(parsed?.idle);
    assert.ok(parseNamed(paint.replace("test-name", "next-name"))?.idle);
    assert.equal(parseNamed(paint.replace("test-name", "short")), null);
    assert.ok(parseNamed(paint.replace("test-name", "テスト名a"))?.idle);

    rows[prompt + 1] = rows[prompt - 1]!;
    assert.equal(parseNamed(rows.join("\r\n")), null);
  });

  test(`${backend} refuses the captured slash dropdown and a composer without focus or complete bounds`, () => {
    const paint = captures["mode-default"];
    assert.equal(parse(captures["slash-dropdown"], width), null);
    assert.equal(parse(paint.replace("\x1b[7m", ""), width), null);
    assert.equal(parse(paint.replace(/─+/u, "─"), width), null);
    assert.equal(parse(paint, width - 1), null);
  });

  test(`${backend} refuses a synthetic footerless composer with intact rules and caret`, () => {
    const paint = captures["mode-default"];
    const rows = paint.split("\r\n");
    const composer = rows.findIndex((row) => row.startsWith("❯\u00a0"));
    assert.ok(composer >= 0);
    const trailer = paint.indexOf("\x1b[>4;2m");
    const synthetic = rows.slice(0, composer + 2).join("\r\n") + "\r\n" +
      (trailer < 0 ? "" : paint.slice(trailer));
    assert.equal(parse(synthetic, width), null);
  });
}

test("hc still refuses the captured inline native caret", () => {
  assert.equal(parseClaudeHcComposer(namedCapture.frame, namedCapture.cols), null);
});

test("hc reads the native caret in the captured named alternate screen", () => {
  const { frame, cols, rows } = alternateCapture;
  assert.deepEqual(parseClaudeHcComposer(frame, cols, rows), { content: "empty", stashed: false, idle: true });
  assert.match(frame, /Update available/u);
});

test("hc tells a faint suggestion from typed text by styling alone", () => {
  const { frame, cols, rows } = japaneseSuggestion;
  assert.equal(parseClaudeHcComposer(frame, cols, rows)?.content, "suggestion");
  assert.equal(parseClaudeHcComposer(frame.replace("\x1b[2m", ""), cols, rows)?.content, "draft");
  // Faint text away from the caret's start could follow a hidden typed space.
  assert.equal(parseClaudeHcComposer(frame.replace("\x1b[65;3H", "\x1b[65;5H"), cols, rows)?.content, "ambiguous");
  for (const draft of ["🚀", "か\u3099", "ｶﾞ", "ー・！Ａｱ｡￥"]) {
    assert.equal(parseClaudeHcComposer(frame.replace(`\x1b[2m${suggestionText}`, draft), cols, rows)?.content, "draft", draft);
  }
});

test("hc classifies the captured fullscreen composers", () => {
  const { cols, rows, paints } = fullscreen;
  const read = (name: string) => parseClaudeHcComposer(paints[name]!, cols, rows);
  assert.deepEqual(read("empty"), { content: "empty", stashed: false, idle: true });
  assert.deepEqual(read("suggestion"), { content: "suggestion", stashed: false, idle: true });
  assert.deepEqual(read("placeholder"), { content: "suggestion", stashed: false, idle: true });
  assert.deepEqual(read("typed"), { content: "draft", stashed: false, idle: true });
  assert.deepEqual(read("typed-start"), { content: "draft", stashed: false, idle: true });
  assert.deepEqual(read("stashed"), { content: "empty", stashed: true, idle: true });
  assert.deepEqual(read("stashed-placeholder"), { content: "suggestion", stashed: true, idle: true });
});

test("hc classifies the captured classic composers, where the caret cell hides its letter's style", () => {
  const paints = JSON.parse(readFileSync(new URL("./__fixtures__/hc-composer.ansi.json", import.meta.url), "utf8")) as Record<string, string>;
  const read = (paint: string) => parseClaudeHcComposer(paint, 200)?.content;
  assert.equal(read(paints["suggestion"]!), "suggestion");
  assert.equal(read(paints["caret-middle"]!), "draft");
  assert.equal(read(paints["space"]!), "empty");
  assert.equal(read(paints["review-empty"]!.replace("\x1b[7m \x1b[0m", "\x1b[7mO\x1b[0m")), "ambiguous");
});

test("hc refuses incomplete or ambiguous alternate screen cursor evidence", () => {
  const { frame, cols, rows } = alternateCapture;
  assert.equal(parseClaudeHcComposer(frame, cols, rows + 1), null);
  for (const paint of [
    frame.replace("\x1b[?1049h\x1b[!p", "\x1b[?1049h\x1b[!p\x1b[?25l"),
    frame.replace("\x1b[65;3H", "\x1b[66;3H"),
    frame.replace("❯\u00a0", "❯\u00a0\x1b[4mselected"),
    frame.replace("❯\u00a0", "\x1b[2J❯\u00a0"),
    frame.replace("\x1b[?9001l", "\x1b[?25l"),
    frame.slice(0, -2),
  ]) {
    assert.notEqual(paint, frame);
    assert.equal(parseClaudeHcComposer(paint, cols, rows), null);
  }
});

test("hc reads the stash marker above the rules whatever its styling", () => {
  const { frame, cols, rows } = alternateCapture;
  const lines = frame.split("\r\n");
  const prompt = lines.findIndex((row) => row.startsWith("❯ "));
  assert.ok(prompt > 1);
  for (const banner of [
    " ".repeat(cols - 16) + "\x1b[0m\x1b[38;2;153;153;153m draft stashed\x1b[0m",
    " ".repeat(cols - 17) + "\x1b[0m\x1b[38;2;153;153;153m draft stashed\x1b[0m",
    " ".repeat(cols - 30) + "\x1b[0m\x1b[38;2;255;107;128mother hint\x1b[0m\x1b[38;2;153;153;153m · draft stashed\x1b[0m",
  ]) {
    lines[prompt - 2] = banner;
    assert.equal(parseClaudeHcComposer(lines.join("\r\n"), cols, rows)?.stashed, true, banner);
  }
  lines[prompt - 2] = "";
  assert.equal(parseClaudeHcComposer(lines.join("\r\n"), cols, rows)?.stashed, false);
});

const shapes: { cols: number; rows: number; paints: Record<string, string> } = JSON.parse(
  readFileSync(new URL("./__fixtures__/hc-composer-shapes.ansi.json", import.meta.url), "utf8"),
);
const readShape = (name: string, paint = shapes.paints[name]!) => parseClaudeHcComposer(paint, shapes.cols, shapes.rows);

test("hc sees a captured stash marker in the footer, beside another hint, and over a reversed caret", () => {
  assert.deepEqual(readShape("classic-stashed-draft"), { content: "draft", stashed: true, idle: true });
  assert.deepEqual(readShape("fullscreen-ctrl-y"), { content: "suggestion", stashed: true, idle: true });
  assert.deepEqual(readShape("fullscreen-reverse-caret-stashed"), { content: "empty", stashed: true, idle: true });
});

test("hc reports captured multi-line and wrapped drafts as unreadable input, not as an unread screen", () => {
  for (const name of ["classic-multiline", "fullscreen-multiline-end", "fullscreen-multiline-first", "fullscreen-wrapped"]) {
    assert.equal(readShape(name)?.content, "unreadable", name);
  }
  const draft = shapes.paints["classic-stashed-draft"]!;
  const pasted = draft.replace("❯ def", "❯ [Pasted text #1 +12 lines]");
  assert.notEqual(pasted, draft);
  assert.equal(readShape("", pasted)?.content, "unreadable");
});

test("hc returns null when the reported caret lies below the painted rows", () => {
  const paint = shapes.paints["classic-stashed-draft"]!;
  assert.equal(parseClaudeHcComposer(paint.replace(/\x1b\[>4;2m\x1b\[\d+;/u, "\x1b[>4;2m\x1b[999;"), shapes.cols, shapes.rows), null);
});

test("hc reads a spinner above a Tip row as a running turn", () => {
  const lines = shapes.paints["classic-stashed-draft"]!.split("\r\n");
  const prompt = lines.findIndex((row) => row.startsWith("❯ "));
  // The rows a running turn showed on Claude Code 2.1.330.
  lines[prompt - 4] = "✶ Moonwalking…";
  lines[prompt - 3] = "  ⎿  Tip: Try the fullscreen renderer";
  assert.equal(parseClaudeHcComposer(lines.join("\r\n"), shapes.cols, shapes.rows)?.idle, false);
  lines[prompt - 4] = "✻ Worked for 3s";
  assert.equal(parseClaudeHcComposer(lines.join("\r\n"), shapes.cols, shapes.rows)?.idle, true);
});

test("hc reads the fullscreen composer while background tasks add their own status records", () => {
  const capture: { cols: number; rows: number; frame: string } = JSON.parse(
    readFileSync(new URL("./__fixtures__/hc-background-shells.ansi.json", import.meta.url), "utf8"),
  );
  assert.equal(capture.frame.match(/\x1b\]7501;/gu)?.length, 3);
  assert.deepEqual(parseClaudeHcComposer(capture.frame, capture.cols, capture.rows), { content: "empty", stashed: false, idle: true });
});

test("hc reads the fullscreen composer above a background agent list that a blank footer row sets apart", () => {
  const capture: { cols: number; rows: number; frame: string } = JSON.parse(
    readFileSync(new URL("./__fixtures__/hc-background-agent.ansi.json", import.meta.url), "utf8"),
  );
  assert.match(capture.frame, /↓ to manage\x1b\[0m\r\n {2}\r\n {2}\x1b\[0m\x1b\[1m⏺ main/u);
  assert.deepEqual(parseClaudeHcComposer(capture.frame, capture.cols, capture.rows), { content: "empty", stashed: false, idle: true });
  // The list can also follow a row with nothing on it at all.
  const emptyRow = capture.frame.replace("↓ to manage\x1b[0m\r\n  \r\n", "↓ to manage\x1b[0m\r\n\r\n");
  assert.notEqual(emptyRow, capture.frame);
  assert.deepEqual(parseClaudeHcComposer(emptyRow, capture.cols, capture.rows), { content: "empty", stashed: false, idle: true });
});

const fileLinks: { cols: number; rows: number; frame: string } = JSON.parse(
  readFileSync(new URL("./__fixtures__/hc-file-links.ansi.json", import.meta.url), "utf8"),
);

test("hc reads the fullscreen composer under file links drawn with a dotted underline", () => {
  assert.equal(fileLinks.frame.match(/\x1b\[4:4m/gu)?.length, 3);
  assert.deepEqual(parseClaudeHcComposer(fileLinks.frame, fileLinks.cols, fileLinks.rows), { content: "empty", stashed: false, idle: true });
});

test("hc still refuses a dotted underline on the input row", () => {
  const linked = fileLinks.frame.replace("❯ \r\n", "❯ \x1b[4:4mREADME.md\x1b[0m\r\n");
  assert.notEqual(linked, fileLinks.frame);
  assert.equal(parseClaudeHcComposer(linked, fileLinks.cols, fileLinks.rows), null);
});
