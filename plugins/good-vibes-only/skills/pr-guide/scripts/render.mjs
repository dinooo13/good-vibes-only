#!/usr/bin/env node
/**
 * Render a normalized PR guide and unified diff into a single self-contained
 * HTML page using guide-template.html.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { githubFilesUrl, parsePatchFiles, sliceDiffExcerpt } from "./normalize.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_TEMPLATE = join(SCRIPT_DIR, "..", "guide-template.html");

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeUrl(url) {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function shortSha(sha) {
  if (!sha || typeof sha !== "string") return "";
  return sha.slice(0, 7);
}

const CODE_KEYWORDS = new Set([
  "as", "async", "await", "break", "case", "catch", "class", "const", "continue",
  "def", "default", "defer", "do", "elif", "else", "enum", "export", "extends",
  "false", "fi", "finally", "fn", "for", "from", "func", "function", "go", "if",
  "impl", "import", "in", "interface", "let", "local", "match", "new", "nil",
  "none", "null", "package", "private", "pub", "public", "readonly", "return",
  "self", "struct", "super", "switch", "then", "this", "throw", "trait", "true",
  "try", "type", "typeof", "undefined", "use", "var", "void", "while", "with",
  "yield", "done", "esac", "set", "exit", "trap",
]);

function detectLang(filePath) {
  const ext = extname(filePath || "").toLowerCase();
  if ([".sh", ".bash", ".zsh", ".py", ".rb", ".yml", ".yaml", ".toml"].includes(ext)) return "hash";
  if ([".html", ".htm", ".xml", ".svg"].includes(ext)) return "markup";
  if ([".md", ".markdown", ".txt"].includes(ext)) return "plain";
  return "cstyle";
}

/** Lightweight, zero-dependency, XSS-safe line syntax highlighter. */
export function highlightLine(text, filePath) {
  const line = String(text ?? "");
  if (!line) return "";
  const lang = detectLang(filePath);
  if (lang === "plain") return escapeHtml(line);

  if (lang === "markup") {
    return escapeHtml(line).replace(
      /(&lt;\/?[A-Za-z][A-Za-z0-9:-]*|\/?&gt;)/g,
      '<span class="syn-tag">$1</span>',
    );
  }

  const pattern =
    lang === "hash"
      ? /(#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g
      : /(\/\/.*$|\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

  let out = "";
  let lastIdx = 0;
  let match;
  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIdx) {
      out += escapeHtml(line.slice(lastIdx, match.index));
    }
    const tok = match[0];
    const escaped = escapeHtml(tok);
    if (
      (lang === "hash" && tok.startsWith("#")) ||
      (lang === "cstyle" && (tok.startsWith("//") || tok.startsWith("/*")))
    ) {
      out += `<span class="syn-cmt">${escaped}</span>`;
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) {
      out += `<span class="syn-str">${escaped}</span>`;
    } else if (/^\d/.test(tok)) {
      out += `<span class="syn-num">${escaped}</span>`;
    } else if (CODE_KEYWORDS.has(tok)) {
      out += `<span class="syn-kw">${escaped}</span>`;
    } else {
      out += escaped;
    }
    lastIdx = pattern.lastIndex;
  }
  if (lastIdx < line.length) {
    out += escapeHtml(line.slice(lastIdx));
  }
  return out;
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

function formatRangeLabel(excerpt) {
  const prefix = excerpt.side === "old" ? "L" : "R";
  if (excerpt.start === excerpt.end) return `${prefix}${excerpt.start}`;
  return `${prefix}${excerpt.start}–${prefix}${excerpt.end}`;
}

function renderAttentionBadge(attention) {
  if (!attention) return "";
  const kind = escapeHtml(attention.kind);
  return `<span class="badge att-${kind}">⚠ ${kind}</span>`;
}

function renderHeader(stops, context, headSha) {
  const prUrl = safeUrl(context?.url);
  const number = context?.number;
  const title = context?.title || "Pull Request Guide";
  const repoLabel = context?.owner && context?.repo ? `${context.owner}/${context.repo}` : "";
  const fileCount = countUniqueFiles(stops, context);

  const numHtml = number ? `<span class="pr-num">#${escapeHtml(number)}</span>` : "";
  const titleHtml = prUrl
    ? `<a class="pr-title" href="${escapeHtml(prUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(title)}</a>`
    : `<span class="pr-title">${escapeHtml(title)}</span>`;

  const metaItems = [];
  if (repoLabel) metaItems.push(`<span>${escapeHtml(repoLabel)}</span>`);
  if (context?.headBranch && context?.baseBranch) {
    metaItems.push(`<span><code>${escapeHtml(context.headBranch)}</code> → <code>${escapeHtml(context.baseBranch)}</code></span>`);
  }
  if (headSha) metaItems.push(`<span><code>${escapeHtml(shortSha(headSha))}</code></span>`);
  if (context?.author) metaItems.push(`<span>by ${escapeHtml(context.author)}</span>`);
  metaItems.push(`<span>${stops.length} ${stops.length === 1 ? "stop" : "stops"} · ${fileCount} ${fileCount === 1 ? "file" : "files"}</span>`);

  return `<header class="head"><div class="head-top">${numHtml}${titleHtml}</div><div class="meta">${metaItems.join("")}</div></header>`;
}

function renderStaleBanner(headSha, currentHeadSha) {
  if (!headSha || !currentHeadSha || headSha.toLowerCase() === currentHeadSha.toLowerCase()) {
    return "";
  }
  return `<div class="stale"><strong>Stale guide:</strong> built for <code>${escapeHtml(shortSha(headSha))}</code>, but this PR is now at <code>${escapeHtml(shortSha(currentHeadSha))}</code>.</div>`;
}

function renderExcerpt(excerpt, stopNotes, claimedNoteIndices, parsedPatch, prUrl) {
  const href = safeUrl(githubFilesUrl(prUrl, excerpt.path, excerpt.side, excerpt.start, excerpt.end));
  const pathHtml = href
    ? `<a class="excerpt-path" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(excerpt.path)}</a>`
    : `<span class="excerpt-path">${escapeHtml(excerpt.path)}</span>`;
  const rangeHtml = `<span class="excerpt-range">${escapeHtml(formatRangeLabel(excerpt))}</span>`;
  const captionHtml = excerpt.caption
    ? `<div class="excerpt-caption">${escapeHtml(excerpt.caption)}</div>`
    : "";

  const notesByLine = new Map();
  for (let nIdx = 0; nIdx < stopNotes.length; nIdx += 1) {
    if (claimedNoteIndices.has(nIdx)) continue;
    const note = stopNotes[nIdx];
    if (note.path === excerpt.path && excerpt.start <= note.line && note.line <= excerpt.end) {
      claimedNoteIndices.add(nIdx);
      const bucket = notesByLine.get(note.line) ?? [];
      bucket.push({ num: nIdx + 1, note });
      notesByLine.set(note.line, bucket);
    }
  }

  const lines = sliceDiffExcerpt(parsedPatch, excerpt);
  let bodyHtml;
  if (lines.length === 0) {
    bodyHtml = `<div class="empty">Diff lines unavailable locally; open the link above to view lines ${escapeHtml(formatRangeLabel(excerpt))}.</div>`;
  } else {
    const rows = [];
    for (const line of lines) {
      const targetNum = excerpt.side === "old" ? line.oldLine : line.newLine;
      const lineNotes = targetNum !== null ? (notesByLine.get(targetNum) ?? []) : [];
      const rowClass =
        line.type === "add"
          ? "l-add"
          : line.type === "del"
            ? "l-del"
            : line.type === "gap"
              ? "l-gap"
              : "l-ctx";
      const sign = line.type === "add" ? "+" : line.type === "del" ? "-" : line.type === "gap" ? "⋮" : " ";
      const pins = lineNotes.map((item) => `<span class="note-pin" title="${escapeHtml(item.note.title)}">${item.num}</span>`).join("");
      const oldCell = excerpt.side === "old" && pins ? `${pins}${line.oldLine ?? ""}` : `${line.oldLine ?? ""}`;
      const newCell = excerpt.side === "new" && pins ? `${pins}${line.newLine ?? ""}` : `${line.newLine ?? ""}`;
      const codeHtml =
        line.type === "gap"
          ? escapeHtml(line.text)
          : highlightLine(line.text, excerpt.path);
      rows.push(
        `<tr class="${rowClass}"><td class="ln">${oldCell}</td><td class="ln">${newCell}</td><td class="sign">${sign}</td><td class="code">${codeHtml}</td></tr>`,
      );
      for (const item of lineNotes) {
        const detail = item.note.body ? ` <span class="note-body">${escapeHtml(item.note.body)}</span>` : "";
        rows.push(
          `<tr class="note-row"><td colspan="4"><div class="note-card"><span class="note-pin">${item.num}</span><div><span class="note-title">${escapeHtml(item.note.title)}</span>${detail}</div></div></td></tr>`,
        );
      }
    }
    bodyHtml = `<div class="code-scroll"><table class="diff"><tbody>${rows.join("")}</tbody></table></div>`;
  }

  return `<section class="excerpt"><div class="excerpt-head">${pathHtml}${rangeHtml}${captionHtml}</div>${bodyHtml}</section>`;
}

function renderStop(stop, idx, parsedPatch, prUrl) {
  const num = idx + 1;
  const activeClass = idx === 0 ? " is-active" : "";
  const badgeHtml = renderAttentionBadge(stop.attention);

  const parts = [];
  parts.push(
    `<div class="stop-head"><div class="stop-title-wrap"><span class="stop-idx">${num}.</span><h2 class="stop-title">${escapeHtml(stop.title)}</h2></div>${badgeHtml}</div>`,
  );
  if (stop.summary) {
    parts.push(`<p class="stop-summary">${escapeHtml(stop.summary)}</p>`);
  }
  if (stop.attention) {
    const kind = escapeHtml(stop.attention.kind);
    parts.push(
      `<div class="attention-box att-box-${kind}"><strong>⚠ ${kind}</strong><span>${escapeHtml(stop.attention.note)}</span></div>`,
    );
  }

  const excerpts = Array.isArray(stop.excerpts) ? stop.excerpts : [];
  const stopNotes = Array.isArray(stop.notes) ? stop.notes : [];
  const claimedNoteIndices = new Set();
  for (const excerpt of excerpts) {
    parts.push(renderExcerpt(excerpt, stopNotes, claimedNoteIndices, parsedPatch, prUrl));
  }

  const files = Array.isArray(stop.files) ? stop.files : [];
  if (files.length > 0) {
    const fileRows = files.map((file) => {
      const href = safeUrl(githubFilesUrl(prUrl, file.path));
      const pathHtml = href
        ? `<a class="file-path" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(file.path)}</a>`
        : `<span class="file-path">${escapeHtml(file.path)}</span>`;
      const noteHtml = file.note ? `<span class="file-note">${escapeHtml(file.note)}</span>` : "";
      return `<div class="file-row">${pathHtml}${noteHtml}</div>`;
    });
    parts.push(`<div><div class="sec-label">Other files in this stop</div><div class="files-list">${fileRows.join("")}</div></div>`);
  }

  const questions = Array.isArray(stop.questions) ? stop.questions : [];
  if (questions.length > 0) {
    const qRows = questions.map(
      (q) =>
        `<div class="q-card"><span class="q-text">${escapeHtml(q)}</span><button type="button" class="btn q-copy" data-copy="${escapeHtml(q)}">Copy</button></div>`,
    );
    parts.push(`<div><div class="sec-label">Questions about intent</div><div class="questions">${qRows.join("")}</div></div>`);
  }

  return `<article class="stop${activeClass}" id="stop-${num}">${parts.join("")}</article>`;
}

/**
 * Render a normalized guide into a self-contained HTML string.
 */
export function renderHtmlGuide({
  guide,
  context = {},
  diffPatch = "",
  templateHtml = readFileSync(DEFAULT_TEMPLATE, "utf8"),
  currentHeadSha = "",
}) {
  const stops = Array.isArray(guide?.stops) ? guide.stops : [];
  const parsedPatch = parsePatchFiles(diffPatch);
  const prUrl = context?.url ?? guide?.url ?? null;
  const headSha = context?.headSha || guide?.headSha || "";

  const pageTitle = context?.number
    ? `PR #${context.number} Guide — ${context.title || "Tour"}`
    : context?.title
      ? `PR Guide — ${context.title}`
      : "PR Guide";

  const railHtml =
    stops.length === 0
      ? `<div class="empty">No stops in this guide.</div>`
      : stops
          .map((stop, idx) => {
            const activeClass = idx === 0 ? " is-active" : "";
            const badge = renderAttentionBadge(stop.attention);
            return `<button type="button" class="rail-item${activeClass}" data-stop="${idx}"><span class="rail-num">${idx + 1}</span><span class="rail-body"><span class="rail-title">${escapeHtml(stop.title)}</span>${badge}</span></button>`;
          })
          .join("\n      ");

  const stopsHtml =
    stops.length === 0
      ? `<article class="stop is-active"><p class="empty">No changed files were found for this pull request.</p></article>`
      : stops.map((stop, idx) => renderStop(stop, idx, parsedPatch, prUrl)).join("\n      ");

  const progressText = stops.length > 0 ? `Stop 1 of ${stops.length}` : "0 stops";

  return templateHtml
    .replace("{{PAGE_TITLE}}", () => escapeHtml(pageTitle))
    .replace("{{HEADER_HTML}}", () => renderHeader(stops, context, headSha))
    .replace("{{STALE_HTML}}", () => renderStaleBanner(headSha, currentHeadSha))
    .replace("{{PROGRESS_TEXT}}", () => escapeHtml(progressText))
    .replace("{{RAIL_HTML}}", () => railHtml)
    .replace("{{STOPS_HTML}}", () => stopsHtml);
}

function usage() {
  return [
    "Usage:",
    "  render.mjs --guide <guide.json> [--context <context.json>] [--diff <diff.patch>]",
    "             [--template <guide-template.html>] [--current-head <sha>] [--out <guide.html>]",
    "",
    "Options:",
    "  --guide <file>        Normalized guide JSON (required)",
    "  --context <file>      Context JSON from prepare.sh",
    "  --diff <file>         Unified diff patch file",
    "  --template <file>     HTML template (defaults to ../guide-template.html)",
    "  --current-head <sha>  Current PR head SHA; shows stale banner if different",
    "  --out <file>          Write HTML output to file (defaults to stdout)",
    "  --help, -h            Show this help",
  ].join("\n");
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (
      arg === "--guide" ||
      arg === "--context" ||
      arg === "--diff" ||
      arg === "--template" ||
      arg === "--current-head" ||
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

function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  if (!args.guide) {
    throw new Error("Requires --guide <file> (see --help)");
  }

  const guide = JSON.parse(readFileSync(args.guide, "utf8"));
  const context = args.context ? JSON.parse(readFileSync(args.context, "utf8")) : {};
  const diffPatch = args.diff ? readFileSync(args.diff, "utf8") : "";
  const templateHtml = readFileSync(args.template || DEFAULT_TEMPLATE, "utf8");

  const html = renderHtmlGuide({
    guide,
    context,
    diffPatch,
    templateHtml,
    currentHeadSha: args.currentHead || "",
  });

  if (args.out) {
    writeFileSync(args.out, html, "utf8");
  } else {
    process.stdout.write(html);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`render.mjs: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
