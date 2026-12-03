#!/usr/bin/env node
/**
 * Render a normalized PR guide and unified diff into a single self-contained
 * HTML page using guide-template.html.
 *
 * UI structure and labels adapted from T3 Code (https://github.com/pingdotgg/t3code):
 *   - apps/web/src/components/pullRequest/guide/{GuideTour,GuideRail,GuideStop,GuideExcerpt,GuideNotes}.tsx
 *
 * MIT License — Copyright (c) 2026 T3 Tools Inc.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { githubFilesUrl, parsePatchFiles, sliceDiffExcerpt } from "./normalize.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_TEMPLATE = join(SCRIPT_DIR, "..", "guide-template.html");
const MAX_INLINE_FILE_DIFF_LINES = 200;

const ATTENTION_LABELS = {
  tradeoff: "A tradeoff to weigh",
  contract: "A contract to check",
  product: "A product call",
  risk: "A risk to judge",
  accessibility: "An accessibility call",
};

const EYE_ICON =
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>';

const QUESTION_ICON =
  '<svg class="q-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>';

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Safely render inline prose (`code` spans and **bold** spans) after escaping
 * all HTML, matching T3 Code's GuideProse feel without allowing raw HTML.
 */
export function renderInlineProse(text) {
  const raw = String(text ?? "");
  let out = "";
  let i = 0;
  // Split around inline code spans first so ** inside `code` stays literal.
  const codePattern = /`([^`\n]+)`/g;
  let match;
  const formatBold = (segment) =>
    escapeHtml(segment).replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");

  while ((match = codePattern.exec(raw)) !== null) {
    if (match.index > i) {
      out += formatBold(raw.slice(i, match.index));
    }
    out += `<code>${escapeHtml(match[1])}</code>`;
    i = codePattern.lastIndex;
  }
  if (i < raw.length) {
    out += formatBold(raw.slice(i));
  }
  return out;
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

function fileDiffStats(parsedPatch, filePath) {
  const hunks = parsedPatch.get(filePath);
  if (!hunks || hunks.length === 0) return { additions: 0, deletions: 0, totalLines: 0 };
  let additions = 0;
  let deletions = 0;
  let totalLines = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      totalLines += 1;
      if (line.type === "add") additions += 1;
      else if (line.type === "del") deletions += 1;
    }
  }
  return { additions, deletions, totalLines };
}

function stopSubline(stop) {
  const exCount = Array.isArray(stop.excerpts) ? stop.excerpts.length : 0;
  const exPaths = new Set((stop.excerpts ?? []).map((e) => e.path));
  const otherCount = (stop.files ?? []).filter((f) => !exPaths.has(f.path)).length;
  const bits = [];
  if (exCount > 0) bits.push(`${exCount} ${exCount === 1 ? "excerpt" : "excerpts"}`);
  if (otherCount > 0) {
    bits.push(`${otherCount} ${exCount > 0 ? "more " : ""}${otherCount === 1 ? "file" : "files"}`);
  }
  return bits.join(" · ");
}

function noteLetter(index) {
  return String.fromCharCode(65 + (index % 26));
}

function letterStopNotes(stop) {
  const excerpts = Array.isArray(stop.excerpts) ? stop.excerpts : [];
  const rawNotes = Array.isArray(stop.notes) ? stop.notes : [];
  const claimed = new Set();
  const byExcerpt = excerpts.map(() => []);
  const lettered = [];

  for (let exIdx = 0; exIdx < excerpts.length; exIdx += 1) {
    const excerpt = excerpts[exIdx];
    for (let nIdx = 0; nIdx < rawNotes.length; nIdx += 1) {
      if (claimed.has(nIdx)) continue;
      const note = rawNotes[nIdx];
      if (note.path === excerpt.path && excerpt.start <= note.line && note.line <= excerpt.end) {
        claimed.add(nIdx);
        const marker = noteLetter(lettered.length);
        const entry = { marker, side: excerpt.side, note };
        lettered.push(entry);
        byExcerpt[exIdx].push(entry);
      }
    }
  }

  return { lettered, byExcerpt };
}

function formatRangeLabel(excerpt) {
  const prefix = excerpt.side === "old" ? "L" : "R";
  if (excerpt.start === excerpt.end) return `${prefix}${excerpt.start}`;
  return `${prefix}${excerpt.start}–${prefix}${excerpt.end}`;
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
  return `<div class="stale"><strong>Written before the latest push:</strong> built for <code>${escapeHtml(shortSha(headSha))}</code>, PR is now at <code>${escapeHtml(shortSha(currentHeadSha))}</code>.</div>`;
}

function renderDiffRows(lines, filePath, side, notesByLine = null) {
  const rows = [];
  for (const line of lines) {
    const rowClass =
      line.type === "add"
        ? "l-add"
        : line.type === "del"
          ? "l-del"
          : line.type === "gap"
            ? "l-gap"
            : "l-ctx";
    const sign = line.type === "add" ? "+" : line.type === "del" ? "-" : line.type === "gap" ? "⋮" : " ";
    const codeHtml =
      line.type === "gap"
        ? escapeHtml(line.text)
        : highlightLine(line.text, filePath);
    rows.push(
      `<tr class="${rowClass}"><td class="ln">${line.oldLine ?? ""}</td><td class="ln">${line.newLine ?? ""}</td><td class="sign">${sign}</td><td class="code">${codeHtml}</td></tr>`,
    );

    if (notesByLine) {
      const targetNum = side === "old" ? line.oldLine : line.newLine;
      const lineNotes = targetNum !== null ? (notesByLine.get(targetNum) ?? []) : [];
      if (lineNotes.length > 0) {
        const chips = lineNotes
          .map(
            (entry) =>
              `<button type="button" class="note-chip" data-note-target="${escapeHtml(entry.marker)}"><span class="note-marker" aria-hidden="true">${escapeHtml(entry.marker)}</span><span class="note-chip-title">${escapeHtml(entry.note.title)}</span></button>`,
          )
          .join("");
        rows.push(
          `<tr class="note-chip-row"><td colspan="4"><div class="note-chips">${chips}</div></td></tr>`,
        );
      }
    }
  }
  return rows.join("");
}

function renderExcerpt(excerpt, excerptNotes, parsedPatch, prUrl) {
  const href = safeUrl(githubFilesUrl(prUrl, excerpt.path, excerpt.side, excerpt.start, excerpt.end));
  const pathHtml = href
    ? `<a class="excerpt-path" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(excerpt.path)}</a>`
    : `<span class="excerpt-path">${escapeHtml(excerpt.path)}</span>`;

  const lines = sliceDiffExcerpt(parsedPatch, excerpt);
  const stats = fileDiffStats(parsedPatch, excerpt.path);
  const shownCount = lines.filter((l) => l.type !== "gap").length;
  const totalCount = stats.totalLines || shownCount;
  const showingText =
    excerpt.side === "old"
      ? `removed code, showing ${shownCount} of ${totalCount} ${totalCount === 1 ? "line" : "lines"}`
      : `showing ${shownCount} of ${totalCount} diff ${totalCount === 1 ? "line" : "lines"}`;

  const extLink = href
    ? `<a class="ext-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" title="Open in GitHub Files tab" aria-label="Open ${escapeHtml(excerpt.path)} in GitHub">↗</a>`
    : "";

  const notesByLine = new Map();
  for (const entry of excerptNotes) {
    const bucket = notesByLine.get(entry.note.line) ?? [];
    bucket.push(entry);
    notesByLine.set(entry.note.line, bucket);
  }

  let bodyHtml;
  if (lines.length === 0) {
    bodyHtml = `<p class="empty">Diff lines unavailable locally; open ${escapeHtml(excerpt.path)} (${escapeHtml(formatRangeLabel(excerpt))}) on GitHub.</p>`;
  } else {
    bodyHtml = `<div class="code-scroll"><table class="diff"><tbody>${renderDiffRows(lines, excerpt.path, excerpt.side, notesByLine)}</tbody></table></div>`;
  }

  const captionHtml = excerpt.caption
    ? `<figcaption class="excerpt-cap">${renderInlineProse(excerpt.caption)}</figcaption>`
    : "";

  return `<figure class="excerpt-fig">${captionHtml}<div class="excerpt-box"><div class="excerpt-head">${pathHtml}<span class="excerpt-meta"><span>${escapeHtml(showingText)}</span><span>${escapeHtml(formatRangeLabel(excerpt))}</span>${extLink}</span></div>${bodyHtml}</div></figure>`;
}

function renderNotesSection(lettered, prUrl, extraClass) {
  if (lettered.length === 0) return "";
  const countLabel = `${lettered.length} ${lettered.length === 1 ? "note" : "notes"}`;
  const items = lettered
    .map(({ marker, side, note }) => {
      const href = safeUrl(githubFilesUrl(prUrl, note.path, side, note.line, note.line));
      const locText = `${basename(note.path)}:${note.line}`;
      const locHtml = href
        ? `<a class="note-item-loc" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(locText)}</a>`
        : `<span class="note-item-loc">${escapeHtml(locText)}</span>`;
      const bodyHtml = note.body
        ? `<div class="note-item-prose">${renderInlineProse(note.body)}</div>`
        : "";
      return `<li class="note-item" data-note-id="${escapeHtml(marker)}"><span class="note-marker" aria-hidden="true">${escapeHtml(marker)}</span><div class="note-item-body"><div class="note-item-head"><span class="note-item-title">${escapeHtml(note.title)}</span>${locHtml}</div>${bodyHtml}</div></li>`;
    })
    .join("");
  return `<section class="notes-sec ${extraClass}"><h4 class="notes-head">Notes on this stop<span>${escapeHtml(countLabel)}</span></h4><ol class="notes-list">${items}</ol></section>`;
}

function renderOtherFileRow(file, parsedPatch, prUrl) {
  const href = safeUrl(githubFilesUrl(prUrl, file.path));
  const stats = fileDiffStats(parsedPatch, file.path);
  const statHtml =
    stats.additions > 0 || stats.deletions > 0
      ? `<span class="diff-stat">${stats.additions > 0 ? `<span class="stat-add">+${stats.additions}</span>` : ""}${stats.deletions > 0 ? `<span class="stat-del">-${stats.deletions}</span>` : ""}</span>`
      : "";
  const noteSummary = file.note ? `<span class="file-note">${renderInlineProse(file.note)}</span>` : "";

  const hunks = parsedPatch.get(file.path) ?? [];
  const allLines = [];
  for (let h = 0; h < hunks.length; h += 1) {
    if (h > 0) allLines.push({ type: "gap", oldLine: null, newLine: null, text: "…" });
    allLines.push(...hunks[h].lines);
  }

  let panelBody;
  if (allLines.length === 0) {
    panelBody = `<p class="empty">No textual diff hunks (binary, empty, or mode-only change).</p>`;
  } else {
    const truncated = allLines.length > MAX_INLINE_FILE_DIFF_LINES;
    const shown = truncated ? allLines.slice(0, MAX_INLINE_FILE_DIFF_LINES) : allLines;
    const truncNote = truncated
      ? `<div class="file-trunc">Showing first ${MAX_INLINE_FILE_DIFF_LINES} of ${allLines.length} lines.${href ? ` <a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">View full diff on GitHub ↗</a>` : ""}</div>`
      : "";
    panelBody = `<div class="code-scroll"><table class="diff"><tbody>${renderDiffRows(shown, file.path, "new", null)}</tbody></table></div>${truncNote}`;
  }

  const ghLink = href
    ? `<a class="ext-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" title="Open in GitHub Files tab">↗</a>`
    : "";
  const panelHeader =
    file.note || ghLink
      ? `<div class="file-panel-note"><span>${file.note ? renderInlineProse(file.note) : escapeHtml(file.path)}</span>${ghLink}</div>`
      : "";

  return `<details class="file-det"><summary><span class="file-chev" aria-hidden="true">▸</span><span class="file-path">${escapeHtml(file.path)}</span>${noteSummary}${statHtml}</summary><div class="file-panel">${panelHeader}${panelBody}</div></details>`;
}

function renderStop(stop, idx, totalStops, nextTitle, parsedPatch, prUrl) {
  const num = idx + 1;
  const activeClass = idx === 0 ? " is-active" : "";
  const { lettered, byExcerpt } = letterStopNotes(stop);
  const hasNotesClass = lettered.length > 0 ? " has-notes" : "";

  const parts = [];
  parts.push(
    `<div><div class="stop-kicker">Stop ${num} of ${totalStops}</div><h2 class="stop-title">${escapeHtml(stop.title)}</h2>${stop.summary ? `<p class="stop-summary">${renderInlineProse(stop.summary)}</p>` : ""}</div>`,
  );

  if (stop.attention) {
    const kind = escapeHtml(stop.attention.kind);
    const label = ATTENTION_LABELS[stop.attention.kind] || stop.attention.kind;
    parts.push(
      `<div class="attention-alert att-${kind}">${EYE_ICON}<div class="attention-title">${escapeHtml(label)}</div><div class="attention-desc">${renderInlineProse(stop.attention.note)}</div></div>`,
    );
  }

  const excerpts = Array.isArray(stop.excerpts) ? stop.excerpts : [];
  if (excerpts.length > 0) {
    const exHtml = excerpts
      .map((ex, exIdx) => renderExcerpt(ex, byExcerpt[exIdx] ?? [], parsedPatch, prUrl))
      .join("");
    parts.push(`<div class="excerpts">${exHtml}</div>`);
  }

  if (lettered.length > 0) {
    parts.push(renderNotesSection(lettered, prUrl, "stop-notes-inline"));
  }

  const excerptPaths = new Set(excerpts.map((e) => e.path));
  const otherFiles = (Array.isArray(stop.files) ? stop.files : []).filter(
    (file) => !excerptPaths.has(file.path),
  );
  if (otherFiles.length > 0) {
    const heading = excerpts.length > 0 ? "Also in this stop" : "Files in this stop";
    const rows = otherFiles.map((file) => renderOtherFileRow(file, parsedPatch, prUrl)).join("");
    parts.push(`<section><h3 class="sec-h">${heading}</h3><div class="files-box">${rows}</div></section>`);
  }

  const questions = Array.isArray(stop.questions) ? stop.questions : [];
  if (questions.length > 0) {
    const qRows = questions
      .map(
        (q) =>
          `<div class="q-card"><div class="q-left">${QUESTION_ICON}<span class="q-text">${renderInlineProse(q)}</span></div><button type="button" class="btn q-copy" data-copy="${escapeHtml(q)}">Copy</button></div>`,
      )
      .join("");
    parts.push(`<section><h3 class="sec-h">Questions to consider</h3><div class="questions">${qRows}</div></section>`);
  }

  const prevBtn =
    idx > 0
      ? `<button type="button" class="btn ghost" data-step-delta="-1">← Previous</button>`
      : "<span></span>";
  const nextCta =
    nextTitle !== null
      ? `<button type="button" class="btn primary" data-step-delta="1">Next: ${escapeHtml(nextTitle)} →</button>`
      : `<span class="tour-end">✓ End of tour</span>`;
  parts.push(`<footer class="stop-footer">${prevBtn}${nextCta}</footer>`);

  const asideHtml =
    lettered.length > 0
      ? `<aside class="stop-notes-aside">${renderNotesSection(lettered, prUrl, "")}</aside>`
      : "";

  return `<div class="stop${activeClass}${hasNotesClass}" id="stop-${num}"><article class="stop-article">${parts.join("")}</article>${asideHtml}</div>`;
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
      ? `<li><p class="empty">No stops in this guide.</p></li>`
      : stops
          .map((stop, idx) => {
            const activeClass = idx === 0 ? " is-active" : "";
            const look = stop.attention ? '<span class="look-pill">Look closely</span>' : "";
            const sub = stopSubline(stop);
            const detail =
              look || sub
                ? `<span class="rail-detail">${look}${sub ? `<span>${escapeHtml(sub)}</span>` : ""}</span>`
                : "";
            return `<li><button type="button" class="rail-row${activeClass}" data-stop="${idx}"><span class="rail-bullet">${idx + 1}</span><span class="rail-copy"><span class="rail-title">${escapeHtml(stop.title)}</span>${detail}</span></button></li>`;
          })
          .join("");

  const stopsHtml =
    stops.length === 0
      ? `<div class="stop is-active"><article class="stop-article"><p class="empty">This change has no files to tour.</p></article></div>`
      : stops
          .map((stop, idx) =>
            renderStop(
              stop,
              idx,
              stops.length,
              idx + 1 < stops.length ? stops[idx + 1].title : null,
              parsedPatch,
              prUrl,
            ),
          )
          .join("\n      ");

  const progressText = stops.length > 0 ? `Stop 1 of ${stops.length}` : "0 stops";
  const readCounterText = `0 of ${stops.length} read`;

  return templateHtml
    .replace("{{PAGE_TITLE}}", () => escapeHtml(pageTitle))
    .replace("{{HEADER_HTML}}", () => renderHeader(stops, context, headSha))
    .replace("{{STALE_HTML}}", () => renderStaleBanner(headSha, currentHeadSha))
    .replaceAll("{{PROGRESS_TEXT}}", () => escapeHtml(progressText))
    .replaceAll("{{READ_COUNTER_TEXT}}", () => escapeHtml(readCounterText))
    .replaceAll("{{RAIL_HTML}}", () => railHtml)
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
