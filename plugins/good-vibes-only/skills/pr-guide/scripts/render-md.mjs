#!/usr/bin/env node
/**
 * Render a normalized PR guide into a single GitHub PR comment using Markdown
 * and the subset of HTML GitHub allows (no <script>, <style>, iframes, class,
 * or style attributes).
 */

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { githubFilesUrl, parsePatchFiles, sliceDiffExcerpt } from "./normalize.mjs";

export const DEFAULT_MAX_CHARS = 65536;

function escapeHtmlSummary(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeTableCell(text) {
  return String(text ?? "")
    .replace(/\r?\n+/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

function inlineCode(text) {
  const str = String(text ?? "");
  const runs = str.match(/`+/g);
  const maxRun = runs ? Math.max(...runs.map((r) => r.length)) : 0;
  const ticks = "`".repeat(maxRun + 1);
  const pad = str.startsWith("`") || str.endsWith("`") ? " " : "";
  return `${ticks}${pad}${str}${pad}${ticks}`;
}

function fencedBlock(content, lang) {
  const str = String(content ?? "").replace(/\r\n/g, "\n");
  const runs = str.match(/`+/g);
  const maxRun = runs ? Math.max(...runs.map((r) => r.length)) : 0;
  const fence = "`".repeat(Math.max(3, maxRun + 1));
  return `${fence}${lang}\n${str}\n${fence}`;
}

function shortSha(sha) {
  if (!sha || typeof sha !== "string") return "";
  return sha.slice(0, 7);
}

function countUniqueFiles(stops, context) {
  if (typeof context?.filesCount === "number" && context.filesCount >= 0) {
    return context.filesCount;
  }
  const paths = new Set();
  for (const stop of stops) {
    for (const excerpt of stop.excerpts ?? []) paths.add(excerpt.path);
    for (const file of stop.files ?? []) paths.add(file.path);
  }
  return paths.size;
}

function formatDiffLines(lines) {
  return lines
    .map((line) => {
      if (line.type === "add") return `+${line.text}`;
      if (line.type === "del") return `-${line.text}`;
      if (line.type === "gap") return " ...";
      return ` ${line.text}`;
    })
    .join("\n");
}

function formatRangeLabel(excerpt) {
  const prefix = excerpt.side === "old" ? "L" : "R";
  if (excerpt.start === excerpt.end) return `${prefix}${excerpt.start}`;
  return `${prefix}${excerpt.start}–${prefix}${excerpt.end}`;
}

function buildCommentDocument({
  guide,
  context,
  parsedPatch,
  headSha,
  currentHeadSha,
  attribution,
  includeExcerptCode,
  fileLimitPerStop,
}) {
  const stops = Array.isArray(guide?.stops) ? guide.stops : [];
  const prUrl = context?.url ?? guide?.url ?? null;
  const parts = [];

  parts.push(`<!-- pr-guide:sha=${headSha || "unknown"} -->`);

  if (attribution && attribution.trim()) {
    parts.push(`> [!NOTE]\n> 🤖 **${attribution.trim()}**`);
  }

  const isStale =
    Boolean(currentHeadSha) &&
    Boolean(headSha) &&
    currentHeadSha.toLowerCase() !== headSha.toLowerCase();

  if (isStale) {
    parts.push(
      `> [!WARNING]\n> This guide was generated for ${inlineCode(shortSha(headSha))}, but the PR head is now ${inlineCode(shortSha(currentHeadSha))} and may be stale.`,
    );
  }

  const fileCount = countUniqueFiles(stops, context);
  const attentionCount = stops.filter((s) => s.attention !== null && s.attention !== undefined).length;
  const metaPieces = [
    `${stops.length} ${stops.length === 1 ? "stop" : "stops"}`,
    `${fileCount} ${fileCount === 1 ? "file" : "files"}`,
  ];
  if (headSha) metaPieces.push(inlineCode(shortSha(headSha)));
  if (attentionCount > 0) {
    metaPieces.push(`${attentionCount} ${attentionCount === 1 ? "stop" : "stops"} need attention`);
  }
  if (isStale) metaPieces.push("**stale**");

  parts.push(`## PR Guide\n\n${metaPieces.join(" · ")}`);

  let anyExcerptOmitted = false;

  for (let stopIdx = 0; stopIdx < stops.length; stopIdx += 1) {
    const stop = stops[stopIdx];
    const num = stopIdx + 1;
    const attentionBadge = stop.attention ? ` — ⚠ ${escapeHtmlSummary(stop.attention.kind)}` : "";
    const summaryLine = `<summary><strong>${num}. ${escapeHtmlSummary(stop.title)}</strong>${attentionBadge}</summary>`;

    const bodyBlocks = [];

    if (stop.summary) {
      bodyBlocks.push(stop.summary);
    }

    if (stop.attention) {
      bodyBlocks.push(`> **⚠ ${stop.attention.kind}:** ${stop.attention.note}`);
    }

    const excerpts = Array.isArray(stop.excerpts) ? stop.excerpts : [];
    const notes = Array.isArray(stop.notes) ? stop.notes : [];
    const claimedNoteIndices = new Set();

    for (let exIdx = 0; exIdx < excerpts.length; exIdx += 1) {
      const excerpt = excerpts[exIdx];
      const href = githubFilesUrl(prUrl, excerpt.path, excerpt.side, excerpt.start, excerpt.end);
      const label = `${inlineCode(excerpt.path)} (${inlineCode(formatRangeLabel(excerpt))})`;
      const linkText = href ? `[${label}](${href})` : label;
      const caption = excerpt.caption ? ` — ${excerpt.caption}` : "";
      const showCode = includeExcerptCode[stopIdx]?.[exIdx] ?? true;

      if (showCode) {
        const lines = sliceDiffExcerpt(parsedPatch, excerpt);
        if (lines.length > 0) {
          bodyBlocks.push(`${linkText}${caption}\n\n${fencedBlock(formatDiffLines(lines), "diff")}`);
        } else {
          bodyBlocks.push(`${linkText}${caption}`);
        }
      } else {
        anyExcerptOmitted = true;
        bodyBlocks.push(`${linkText}${caption} _(excerpt omitted for size)_`);
      }

      const matchedNotes = [];
      for (let nIdx = 0; nIdx < notes.length; nIdx += 1) {
        if (claimedNoteIndices.has(nIdx)) continue;
        const note = notes[nIdx];
        if (
          note.path === excerpt.path &&
          excerpt.start <= note.line &&
          note.line <= excerpt.end
        ) {
          claimedNoteIndices.add(nIdx);
          matchedNotes.push(note);
        }
      }

      if (matchedNotes.length > 0) {
        const noteLines = matchedNotes.map((note) => {
          const sideChar = excerpt.side === "old" ? "L" : "R";
          const lineHref = githubFilesUrl(prUrl, note.path, excerpt.side, note.line, note.line);
          const lineRef = lineHref
            ? `[${inlineCode(`${sideChar}${note.line}`)}](${lineHref})`
            : inlineCode(`${sideChar}${note.line}`);
          const detail = note.body ? ` ${note.body}` : "";
          return `- ${lineRef} **${note.title}:**${detail}`;
        });
        bodyBlocks.push(noteLines.join("\n"));
      }
    }

    const files = Array.isArray(stop.files) ? stop.files : [];
    if (files.length > 0) {
      const limit = fileLimitPerStop[stopIdx];
      const shown = limit === null ? files : files.slice(0, limit);
      const omittedFiles = files.length - shown.length;
      if (shown.length > 0) {
        const rows = ["| File | Note |", "| --- | --- |"];
        for (const file of shown) {
          const fileHref = githubFilesUrl(prUrl, file.path);
          const fileCell = fileHref
            ? `[${inlineCode(file.path)}](${fileHref})`
            : inlineCode(file.path);
          const noteCell = file.note ? escapeTableCell(file.note) : "—";
          rows.push(`| ${fileCell} | ${noteCell} |`);
        }
        if (omittedFiles > 0) {
          rows.push(`| _…and ${omittedFiles} more ${omittedFiles === 1 ? "file" : "files"}_ | — |`);
        }
        bodyBlocks.push(rows.join("\n"));
      } else if (omittedFiles > 0) {
        bodyBlocks.push(`_${omittedFiles} changed ${omittedFiles === 1 ? "file" : "files"} omitted for size._`);
      }
    }

    const questions = Array.isArray(stop.questions) ? stop.questions : [];
    if (questions.length > 0) {
      const qBlocks = ["**Questions**", ...questions.map((q) => fencedBlock(q, "text"))];
      bodyBlocks.push(qBlocks.join("\n\n"));
    }

    parts.push(`<details>\n${summaryLine}\n\n${bodyBlocks.join("\n\n")}\n\n</details>`);
  }

  if (anyExcerptOmitted) {
    parts.push("_Some diff excerpts were omitted to stay within GitHub's comment size limit; follow the line links above to view them in the Files tab._");
  }

  return `${parts.join("\n\n")}\n`;
}

/**
 * Render a normalized guide to GitHub PR comment Markdown, capping length to
 * `maxChars` (default 65,536) by dropping excerpt blocks from the last stops
 * first while keeping their Files-tab links.
 */
export function renderMarkdownGuide({
  guide,
  context = {},
  diffPatch = "",
  currentHeadSha = "",
  maxChars = DEFAULT_MAX_CHARS,
  attribution = "",
}) {
  const stops = Array.isArray(guide?.stops) ? guide.stops : [];
  const parsedPatch = parsePatchFiles(diffPatch);
  const headSha = context?.headSha || guide?.headSha || "";
  const includeExcerptCode = stops.map((stop) =>
    (Array.isArray(stop.excerpts) ? stop.excerpts : []).map(() => true),
  );
  const fileLimitPerStop = stops.map(() => null);

  const render = () =>
    buildCommentDocument({
      guide,
      context,
      parsedPatch,
      headSha,
      currentHeadSha,
      attribution,
      includeExcerptCode,
      fileLimitPerStop,
    });

  let output = render();
  if (output.length <= maxChars) return output;

  // Phase 1: drop excerpt diff blocks from the last stops first, keeping links and notes.
  for (let stopIdx = stops.length - 1; stopIdx >= 0 && output.length > maxChars; stopIdx -= 1) {
    const flags = includeExcerptCode[stopIdx];
    for (let exIdx = flags.length - 1; exIdx >= 0 && output.length > maxChars; exIdx -= 1) {
      flags[exIdx] = false;
      output = render();
    }
  }
  if (output.length <= maxChars) return output;

  // Phase 2: trim file tables from the last stops first if a huge PR still exceeds maxChars.
  for (let stopIdx = stops.length - 1; stopIdx >= 0 && output.length > maxChars; stopIdx -= 1) {
    const files = Array.isArray(stops[stopIdx]?.files) ? stops[stopIdx].files : [];
    if (files.length === 0) continue;
    fileLimitPerStop[stopIdx] = 0;
    output = render();
  }
  if (output.length <= maxChars) return output;

  // Phase 3: guaranteed hard ceiling.
  const suffix = "\n\n_(Truncated to fit GitHub's comment size limit.)_\n";
  const keep = Math.max(0, maxChars - suffix.length);
  return `${output.slice(0, keep)}${suffix}`.slice(0, maxChars);
}

function usage() {
  return [
    "Usage:",
    "  render-md.mjs --guide <guide.json> [--context <context.json>] [--diff <diff.patch>]",
    "                [--current-head <sha>] [--max-chars <n>] [--attribution <text>] [--out <comment.md>]",
    "",
    "Options:",
    "  --guide <file>        Normalized guide JSON (required)",
    "  --context <file>      Context JSON from prepare.sh (url, headSha, filesCount)",
    "  --diff <file>         Unified diff patch file",
    "  --current-head <sha>  Current PR head SHA; marks comment stale if different from guide SHA",
    "  --max-chars <n>       Maximum comment length in characters (default: 65536)",
    "  --attribution <text>  Optional attribution line for pr-comments note banner",
    "  --out <file>          Write Markdown output to file (defaults to stdout)",
    "  --help, -h            Show this help",
  ].join("\n");
}

function parseCliArgs(argv) {
  const args = { maxChars: DEFAULT_MAX_CHARS };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (
      arg === "--guide" ||
      arg === "--context" ||
      arg === "--diff" ||
      arg === "--current-head" ||
      arg === "--max-chars" ||
      arg === "--attribution" ||
      arg === "--out"
    ) {
      const next = argv[i + 1];
      if (next === undefined) throw new Error(`Missing value for ${arg}`);
      const key = arg.slice(2).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      args[key] = key === "maxChars" ? Number(next) : next;
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  if (!args.guide) {
    throw new Error("Requires --guide <file> (see --help)");
  }
  if (!Number.isInteger(args.maxChars) || args.maxChars < 128) {
    throw new Error("--max-chars must be an integer >= 128");
  }

  const guide = JSON.parse(readFileSync(args.guide, "utf8"));
  const context = args.context ? JSON.parse(readFileSync(args.context, "utf8")) : {};
  const diffPatch = args.diff ? readFileSync(args.diff, "utf8") : "";

  const markdown = renderMarkdownGuide({
    guide,
    context,
    diffPatch,
    currentHeadSha: args.currentHead || "",
    maxChars: args.maxChars,
    attribution: args.attribution || "",
  });

  if (args.out) {
    writeFileSync(args.out, markdown, "utf8");
  } else {
    process.stdout.write(markdown);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`render-md.mjs: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
