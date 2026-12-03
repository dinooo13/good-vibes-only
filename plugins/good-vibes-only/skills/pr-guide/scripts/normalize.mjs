#!/usr/bin/env node
/**
 * Parse git diff hunks and normalize a PR review guide against real changed
 * files and hunk line ranges.
 *
 * Adapted from T3 Code (https://github.com/pingdotgg/t3code):
 *   - apps/server/src/pullRequest/pullRequestReviewGuideNormalize.ts
 *   - packages/shared/src/gitPatchPath.ts
 *
 * MIT License
 *
 * Copyright (c) 2026 T3 Tools Inc.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_EXCERPT_LINES = 25;
export const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export const VALID_ATTENTION_KINDS = new Set([
  "tradeoff",
  "contract",
  "product",
  "risk",
  "accessibility",
]);

const VALID_SIDES = new Set(["new", "old"]);

const CHARACTER_BY_ESCAPE = {
  '"': 0x22,
  "\\": 0x5c,
  a: 0x07,
  b: 0x08,
  f: 0x0c,
  n: 0x0a,
  r: 0x0d,
  t: 0x09,
  v: 0x0b,
};

const QUOTE = '"';
const BACKSLASH = 0x5c;
const utf8 = new TextEncoder();
// A leading U+FEFF is part of the filename, not an encoding marker.
const fromUtf8 = new TextDecoder("utf-8", { ignoreBOM: true });

function unescapeBody(body) {
  if (!body.includes("\\")) return body;
  const bytes = [];
  let literal = "";
  const flush = () => {
    if (literal.length === 0) return;
    bytes.push(...utf8.encode(literal));
    literal = "";
  };
  let at = 0;
  while (at < body.length) {
    const ch = body.charAt(at);
    if (ch !== "\\") {
      literal += ch;
      at += 1;
      continue;
    }
    const escaped = body.charAt(at + 1);
    if (escaped === "") {
      flush();
      bytes.push(BACKSLASH);
      break;
    }
    const named = CHARACTER_BY_ESCAPE[escaped];
    if (named !== undefined) {
      flush();
      bytes.push(named);
      at += 2;
      continue;
    }
    const octal = body.slice(at + 1, at + 4);
    if (/^[0-7]{3}$/.test(octal)) {
      flush();
      bytes.push(Number.parseInt(octal, 8));
      at += 4;
      continue;
    }
    literal += escaped;
    at += 2;
  }
  flush();
  return fromUtf8.decode(new Uint8Array(bytes));
}

/** Unescape a git diff path token with or without surrounding double quotes. */
export function unquoteGitPatchPath(token) {
  if (token.length >= 2 && token.startsWith(QUOTE) && token.endsWith(QUOTE)) {
    return unescapeBody(token.slice(1, -1));
  }
  return unescapeBody(token);
}

/**
 * Git quotes a name holding a tab, quote or backslash, and ends an unquoted
 * name holding a space with a tab, so the first literal tab is never part of
 * what the file is called.
 */
export function headerPath(line, prefix) {
  const rest = line.slice(4);
  const tab = rest.indexOf("\t");
  const token = tab === -1 ? rest : rest.slice(0, tab);
  const path = token.startsWith(QUOTE) ? unquoteGitPatchPath(token) : token;
  return path.startsWith(prefix) ? path.slice(prefix.length) : null;
}

function hunkRange(start, count) {
  const lines = count === undefined ? 1 : Number(count);
  return lines === 0 ? null : { start: Number(start), end: Number(start) + lines - 1 };
}

/**
 * Parse `git diff --name-only -z` and `git diff --unified=0` into changed
 * files and per-file old/new hunk ranges.
 */
export function parseReviewGuideChange(nameOnly, patch) {
  const hunks = Object.create(null);
  let oldPath = null;
  let current = null;
  // Inside a file's hunks a `--- ` or `+++ ` line is a removed or added source line, not a header.
  let inHunks = false;

  for (const rawLine of patch.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.startsWith("diff --git ")) {
      oldPath = null;
      current = null;
      inHunks = false;
    } else if (!inHunks && line.startsWith("--- ")) {
      oldPath = headerPath(line, "a/");
    } else if (!inHunks && line.startsWith("+++ ")) {
      const path = headerPath(line, "b/") ?? oldPath;
      if (path === null) continue;
      if (!Object.prototype.hasOwnProperty.call(hunks, path)) {
        hunks[path] = { new: [], old: [] };
      }
      current = hunks[path];
    } else if (current !== null) {
      const header = HUNK_HEADER.exec(line);
      if (header === null) continue;
      inHunks = true;
      const removed = hunkRange(header[1], header[2]);
      const added = hunkRange(header[3], header[4]);
      if (removed !== null) current.old.push(removed);
      if (added !== null) current.new.push(added);
    }
  }

  const files = nameOnly.split("\0").filter((p) => p !== "");
  return { files, hunks };
}

/**
 * Parse a unified diff patch into per-file hunks with exact old/new line numbers.
 * Used by render.mjs to extract diff excerpts cleanly.
 */
export function parsePatchFiles(patch) {
  const files = new Map();
  let oldPath = null;
  let currentHunks = null;
  let currentHunk = null;
  let oldLine = 0;
  let newLine = 0;
  let inHunks = false;

  for (const rawLine of (patch || "").split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.startsWith("diff --git ")) {
      oldPath = null;
      currentHunks = null;
      currentHunk = null;
      inHunks = false;
      continue;
    }
    if (!inHunks && line.startsWith("--- ")) {
      oldPath = headerPath(line, "a/");
      continue;
    }
    if (!inHunks && line.startsWith("+++ ")) {
      const path = headerPath(line, "b/") ?? oldPath;
      if (path === null) continue;
      currentHunks = files.get(path);
      if (!currentHunks) {
        currentHunks = [];
        files.set(path, currentHunks);
      }
      continue;
    }
    if (currentHunks === null) continue;

    const header = HUNK_HEADER.exec(line);
    if (header !== null) {
      inHunks = true;
      const oldStart = Number(header[1]);
      const oldCount = header[2] === undefined ? 1 : Number(header[2]);
      const newStart = Number(header[3]);
      const newCount = header[4] === undefined ? 1 : Number(header[4]);
      oldLine = oldStart;
      newLine = newStart;
      currentHunk = { oldStart, oldCount, newStart, newCount, header: line, lines: [] };
      currentHunks.push(currentHunk);
      continue;
    }

    if (currentHunk === null) continue;

    if (line.startsWith("+")) {
      currentHunk.lines.push({ type: "add", oldLine: null, newLine, text: line.slice(1) });
      newLine += 1;
    } else if (line.startsWith("-")) {
      currentHunk.lines.push({ type: "del", oldLine, newLine: null, text: line.slice(1) });
      oldLine += 1;
    } else if (line.startsWith(" ")) {
      currentHunk.lines.push({ type: "ctx", oldLine, newLine, text: line.slice(1) });
      oldLine += 1;
      newLine += 1;
    } else if (line.startsWith("\\")) {
      // "\ No newline at end of file" — metadata line, does not advance line numbers.
      continue;
    }
  }

  return files;
}

/**
 * Extract the diff lines covering a normalized excerpt `{ path, side, start, end }`
 * from a parsed patch map.
 */
export function sliceDiffExcerpt(parsedPatch, excerpt) {
  const fileHunks = parsedPatch.get(excerpt.path);
  if (!fileHunks || fileHunks.length === 0) return [];

  const slices = [];
  for (const hunk of fileHunks) {
    const lines = hunk.lines;
    let firstMatch = -1;
    let lastMatch = -1;

    for (let i = 0; i < lines.length; i += 1) {
      const entry = lines[i];
      const num = excerpt.side === "old" ? entry.oldLine : entry.newLine;
      if (num !== null && num >= excerpt.start && num <= excerpt.end) {
        if (firstMatch === -1) firstMatch = i;
        lastMatch = i;
      }
    }

    if (firstMatch === -1) continue;

    let sliceStart = firstMatch;
    let sliceEnd = lastMatch;

    if (excerpt.side === "new" && lines[firstMatch].type === "add") {
      // Include immediately preceding deleted lines that were replaced by this add block.
      while (sliceStart > 0 && lines[sliceStart - 1].type === "del") {
        sliceStart -= 1;
      }
    } else if (excerpt.side === "old" && lines[lastMatch].type === "del") {
      // Include immediately following added lines that replaced this deleted block.
      while (sliceEnd + 1 < lines.length && lines[sliceEnd + 1].type === "add") {
        sliceEnd += 1;
      }
    }

    slices.push(lines.slice(sliceStart, sliceEnd + 1));
  }

  if (slices.length === 0) return [];

  const out = [];
  for (let i = 0; i < slices.length; i += 1) {
    if (i > 0) {
      out.push({ type: "gap", oldLine: null, newLine: null, text: "…" });
    }
    out.push(...slices[i]);
  }
  return out;
}

/** Compute GitHub's Files-tab diff anchor hash (`sha256(path)`). */
export function githubDiffHash(filePath) {
  return createHash("sha256").update(filePath, "utf8").digest("hex");
}

/**
 * Build a GitHub PR Files-tab URL for a file, line, or line range.
 * Examples:
 *   pull/12/files#diff-<sha256>
 *   pull/12/files#diff-<sha256>R10
 *   pull/12/files#diff-<sha256>R10-R20
 */
export function githubFilesUrl(prUrl, filePath, side = null, start = null, end = null) {
  if (!prUrl || typeof prUrl !== "string") return null;
  const trimmed = prUrl.replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(trimmed)) return null;
  const hash = githubDiffHash(filePath);
  if (side === null || start === null) {
    return `${trimmed}/files#diff-${hash}`;
  }
  const sideChar = side === "old" ? "L" : "R";
  if (end === null || end === start) {
    return `${trimmed}/files#diff-${hash}${sideChar}${start}`;
  }
  return `${trimmed}/files#diff-${hash}${sideChar}${start}-${sideChar}${end}`;
}

function getFileHunks(change, path) {
  if (!change || !change.hunks) return null;
  if (change.hunks instanceof Map) {
    return change.hunks.get(path) ?? null;
  }
  if (Object.prototype.hasOwnProperty.call(change.hunks, path)) {
    return change.hunks[path] ?? null;
  }
  return null;
}

function toPositiveInt(value) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) return null;
  return value;
}

function clampExcerpt(rawExcerpt, change) {
  if (!rawExcerpt || typeof rawExcerpt !== "object") return null;
  const path = typeof rawExcerpt.path === "string" ? rawExcerpt.path : "";
  const side = typeof rawExcerpt.side === "string" ? rawExcerpt.side : "";
  if (!path || !VALID_SIDES.has(side)) return null;

  const rawStart = toPositiveInt(rawExcerpt.start);
  const rawEnd = toPositiveInt(rawExcerpt.end);
  if (rawStart === null || rawEnd === null) return null;

  const start = Math.min(rawStart, rawEnd);
  const end = Math.max(rawStart, rawEnd);

  const fileHunks = getFileHunks(change, path);
  const sideHunks = (fileHunks && Array.isArray(fileHunks[side]) ? fileHunks[side] : []);
  const overlapping = sideHunks.filter((hunk) => hunk.start <= end && start <= hunk.end);
  const first = overlapping[0];
  const last = overlapping[overlapping.length - 1];
  if (first === undefined || last === undefined) return null;

  return {
    path,
    side,
    start: Math.max(start, first.start),
    end: Math.min(end, last.end),
    caption: typeof rawExcerpt.caption === "string" ? rawExcerpt.caption.trim() : "",
  };
}

function mergeExcerpts(excerpts) {
  let merged = [];
  for (const excerpt of excerpts) {
    const touches = (other) =>
      other.path === excerpt.path &&
      other.side === excerpt.side &&
      other.start <= excerpt.end + 1 &&
      excerpt.start <= other.end + 1;
    // An excerpt can bridge several earlier ones; fold them all into the first.
    const group = merged.filter(touches);
    const first = group[0];
    if (first === undefined) {
      merged.push(excerpt);
      continue;
    }
    const combined = {
      ...first,
      start: Math.min(excerpt.start, ...group.map((other) => other.start)),
      end: Math.max(excerpt.end, ...group.map((other) => other.end)),
      caption: group.find((other) => other.caption)?.caption || excerpt.caption || "",
    };
    merged = merged.flatMap((other) =>
      other === first ? [combined] : touches(other) ? [] : [other],
    );
  }
  return merged.map((excerpt) => ({
    ...excerpt,
    end: Math.min(excerpt.end, excerpt.start + MAX_EXCERPT_LINES - 1),
  }));
}

const nonEmpty = (value) => typeof value === "string" && value.trim() !== "";

/**
 * Clamp/merge excerpts against real diff hunks, drop out-of-range notes and
 * invalid paths, deduplicate file ownership, and cover every changed file.
 */
export function normalizeReviewGuide(guide, change) {
  const changedFiles = Array.isArray(change?.files) ? change.files : [];
  const changed = new Set(changedFiles);
  const inChange = (path) => typeof path === "string" && changed.has(path);

  const rawStops = Array.isArray(guide?.stops) ? guide.stops : [];

  const shaped = rawStops
    .filter((stop) => stop && typeof stop === "object" && nonEmpty(stop.title))
    .map((stop) => {
      const rawExcerpts = Array.isArray(stop.excerpts) ? stop.excerpts : [];
      const excerpts = mergeExcerpts(
        rawExcerpts.flatMap((excerpt) => {
          const clamped =
            excerpt && inChange(excerpt.path) ? clampExcerpt(excerpt, change) : null;
          return clamped === null ? [] : [clamped];
        }),
      );

      const attention =
        stop.attention &&
        typeof stop.attention === "object" &&
        VALID_ATTENTION_KINDS.has(stop.attention.kind) &&
        nonEmpty(stop.attention.note)
          ? { kind: stop.attention.kind, note: stop.attention.note.trim() }
          : null;

      const rawFiles = Array.isArray(stop.files) ? stop.files : [];
      const files = rawFiles
        .filter((file) => file && typeof file === "object" && inChange(file.path))
        .map((file) => {
          const note = typeof file.note === "string" ? file.note.trim() : "";
          return note ? { path: file.path, note } : { path: file.path, note: "" };
        });

      const rawNotes = Array.isArray(stop.notes) ? stop.notes : [];
      const notes = rawNotes
        .filter((note) => {
          if (!note || typeof note !== "object" || !nonEmpty(note.title)) return false;
          const line = toPositiveInt(note.line);
          if (line === null) return false;
          return excerpts.some(
            (excerpt) =>
              excerpt.path === note.path &&
              excerpt.start <= line &&
              line <= excerpt.end &&
              (note.side === undefined || note.side === excerpt.side),
          );
        })
        .map((note) => ({
          path: note.path,
          line: note.line,
          title: note.title.trim(),
          body: typeof note.body === "string" ? note.body.trim() : "",
        }));

      const rawQuestions = Array.isArray(stop.questions) ? stop.questions : [];
      const questions = rawQuestions
        .filter(nonEmpty)
        .map((q) => q.trim());

      return {
        title: stop.title.trim(),
        summary: typeof stop.summary === "string" ? stop.summary.trim() : "",
        attention,
        excerpts,
        files,
        notes,
        questions,
      };
    });

  const placed = new Set(shaped.flatMap((stop) => stop.excerpts.map((excerpt) => excerpt.path)));
  const stops = shaped.map((stop) => {
    const files = [];
    for (const file of stop.files) {
      if (placed.has(file.path)) continue;
      placed.add(file.path);
      files.push(file);
    }
    return { ...stop, files };
  });

  const unplaced = changedFiles.filter((path) => !placed.has(path));
  if (unplaced.length > 0) {
    stops.push({
      title: "Other files",
      summary: "Changed files the tour does not otherwise cover.",
      attention: null,
      excerpts: [],
      files: unplaced.map((path) => ({ path, note: "" })),
      notes: [],
      questions: [],
    });
  }

  return { ...(guide && typeof guide === "object" ? guide : {}), stops };
}

/** Parse JSON text, stripping optional UTF-8 BOM or surrounding markdown code fences. */
export function parseGuideJson(rawText) {
  let text = rawText.replace(/^\uFEFF/, "").trim();
  const fenced = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(text);
  if (fenced) {
    text = fenced[1].trim();
  }
  return JSON.parse(text);
}

function usage() {
  return [
    "Usage:",
    "  normalize.mjs --guide <guide.json> --change <change.json> [--context <context.json>] [--out <cleaned.json>]",
    "  normalize.mjs --parse-change --name-only <files.z> --patch <u0.patch> [--out <change.json>]",
    "",
    "Options:",
    "  --guide <file>       Raw guide JSON produced by the investigator",
    "  --change <file>      Change JSON produced by --parse-change (files + --unified=0 hunks)",
    "  --context <file>     Optional context.json (stamps headSha/generatedAt and updates cache latest.json)",
    "  --parse-change       Parse git diff --name-only -z and --unified=0 patch into change JSON",
    "  --name-only <file>   Output of `git diff --name-only -z`",
    "  --patch <file>       Output of `git diff --unified=0`",
    "  --out <file>         Write output to file (defaults to stdout)",
    "  --help, -h           Show this help",
  ].join("\n");
}

function parseCliArgs(argv) {
  const args = { parseChange: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg === "--parse-change") {
      args.parseChange = true;
    } else if (
      arg === "--guide" ||
      arg === "--change" ||
      arg === "--context" ||
      arg === "--name-only" ||
      arg === "--patch" ||
      arg === "--out"
    ) {
      const next = argv[i + 1];
      if (next === undefined) throw new Error(`Missing value for ${arg}`);
      const key = arg.slice(2).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      args[key] = next;
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

function writeOutput(outPath, value) {
  const json = `${JSON.stringify(value, null, 2)}\n`;
  if (outPath) {
    writeFileSync(outPath, json, "utf8");
  } else {
    process.stdout.write(json);
  }
}

function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }

  if (args.parseChange) {
    if (!args.nameOnly || !args.patch) {
      throw new Error("--parse-change requires --name-only <file> and --patch <file>");
    }
    const nameOnly = readFileSync(args.nameOnly, "utf8");
    const patch = readFileSync(args.patch, "utf8");
    writeOutput(args.out, parseReviewGuideChange(nameOnly, patch));
    return;
  }

  if (!args.guide || !args.change) {
    throw new Error("Requires --guide <file> and --change <file> (see --help)");
  }

  const rawGuide = parseGuideJson(readFileSync(args.guide, "utf8"));
  const change = JSON.parse(readFileSync(args.change, "utf8"));
  const normalized = normalizeReviewGuide(rawGuide, change);

  if (args.context) {
    const context = JSON.parse(readFileSync(args.context, "utf8"));
    const generatedAt = new Date().toISOString();
    if (context.headSha) normalized.headSha = context.headSha;
    if (context.mergeBase) normalized.mergeBase = context.mergeBase;
    normalized.generatedAt = generatedAt;
    if (context.cacheDir && context.headSha) {
      mkdirSync(context.cacheDir, { recursive: true });
      writeFileSync(
        join(context.cacheDir, "latest.json"),
        `${JSON.stringify(
          {
            headSha: context.headSha,
            mergeBase: context.mergeBase || null,
            generatedAt,
          },
          null,
          2,
        )}\n`,
        "utf8",
      );
    }
  }

  writeOutput(args.out, normalized);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`normalize.mjs: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
