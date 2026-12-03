---
name: pr-guide
description: >-
  Write a guided tour of a GitHub pull request for the person deciding whether
  it should land, shown as an interactive HTML page (inline in T3 Code, or a
  self-contained HTML file path in a plain terminal). Covers 1 to 8 ordered
  stops with hunk-verified diff excerpts, attention flags, line-anchored notes,
  file coverage, and copyable intent questions — not a code review. Use when
  the user says "guide me through PR 123", "PR guide", "walk me through this
  PR", "tour of this change", or "/pr-guide".
---

# PR guide

Write an ordered guided tour of a GitHub pull request so a maintainer can
decide whether it should land. This is not a code review (for code review, use
`review-loop`): do not hunt for bugs or nitpick style. Explain before vs after,
how the pieces fit together, and the few calls only the maintainer can make.

Modelled on T3 Code's PR Guide tab (`pingdotgg/t3code`, MIT). GitHub PRs only;
stacked PRs, PR comments and inline review comments are out of scope.

## Scripts

All paths below are relative to this skill's directory:

- [scripts/prepare.sh](scripts/prepare.sh): fetch PR metadata, settled review
  threads, `## PR guide` repo preferences (from the base branch), merge-base, a
  detached worktree with hooks off, `change.json` (`--unified=0` hunks), and
  `diff.patch`.
- [scripts/git-ro.sh](scripts/git-ro.sh): read-only git wrapper (`diff`, `log`,
  `show` only, with an explicit allowlist of read-only flags before `--`).
- [scripts/normalize.mjs](scripts/normalize.mjs): clamp and merge excerpts to
  real `--unified=0` hunks (max 25 lines), drop out-of-range notes, deduplicate
  files, cover uncovered files in "Other files", and update cache `latest.json`.
- [scripts/render.mjs](scripts/render.mjs) + [guide-template.html](guide-template.html):
  render a self-contained light/dark HTML tour with `j`/`k` navigation.
- [scripts/cleanup.sh](scripts/cleanup.sh): remove the temporary worktree and
  `refs/gvo/pr-guide/*` refs.

## Flow

1. **Prepare.** Run `scripts/prepare.sh <pr-number-or-url>` (omit the argument
   for the current branch's PR; pass `--force` to ignore cache).
   - Guides are cached by head SHA + merge-base under
     `~/.cache/good-vibes-only/pr-guide/<owner>/<repo>/<number>/`.
   - If `cacheStatus` is `"hit"`, reuse the cached `guide.json`, `context.json`
     and `diff.patch` and jump to step 4 (or step 5 if `guide.html` already
     exists), unless the user asked to regenerate.
   - If `cacheStatus` is `"stale"`, tell the user the cached guide was for an
     older head or merge-base (`previousHeadSha`), and offer to regenerate (or
     proceed with regenerating when they asked for a fresh tour).
   - Repo-specific tone or skip rules come from a `## PR guide` section in the
     base branch's `CLAUDE.md` or `AGENTS.md` (already loaded into
     `context.json`).

2. **Investigate (read-only subagent).** Keep raw diff dumps out of the main
   thread by delegating to a fresh read-only subagent with the prompt in
   [prompt.md](prompt.md), filled from `context.json`.
   - The investigator must never modify files or run write-capable git flags.
     Route any git inspection through
     `scripts/git-ro.sh <worktreeDir> <diff|log|show> ...` (strict option
     allowlist) or read the prepared files directly.
   - In **Claude Code**, restrict the investigator to `Read,Grep,Glob` plus
     `scripts/git-ro.sh` (or read-only `Bash(git diff:*)`, `Bash(git log:*)`,
     `Bash(git show:*)` with `Bash(git * --output*)` and `Bash(git * -o *)`
     denied as defense-in-depth).
   - In **Antigravity / T3 Code**, invoke the read-only `research` subagent
     (or delegate to Opus via `delegate_task` with `role: "research"` when
     cross-provider models are available) and point it at
     `<runDir>/context.json`, `<runDir>/change.json`, `<runDir>/diff-stat.txt`,
     `<runDir>/commits.txt`, `<runDir>/diff.patch` and `<worktreeDir>`.
   - In **Codex**, run a read-only subagent using `scripts/git-ro.sh` and the
     prepared files above.
   - Save the subagent's JSON output to `<runDir>/guide.raw.json`.

3. **Normalize (required).** Never skip this step — models get line numbers
   wrong:

   ```bash
   node scripts/normalize.mjs \
     --guide "<runDir>/guide.raw.json" \
     --change "<runDir>/change.json" \
     --context "<runDir>/context.json" \
     --out "<runDir>/guide.json"
   ```

4. **Render HTML.**

   ```bash
   node scripts/render.mjs \
     --guide "<runDir>/guide.json" \
     --context "<runDir>/context.json" \
     --diff "<runDir>/diff.patch" \
     --out "<runDir>/guide.html"
   ```

5. **Show.**
   - **In T3 Code:** pass `<runDir>/guide.html` to `html_preview` first, then
     show it inline with `html_render` using the returned `contentHeight`
     (clamped to `80`–`2000`). Do not restate every stop in chat; add only
     errors or staleness notes.
   - **Elsewhere:** print the absolute path to `<runDir>/guide.html` plus a
     brief one-line summary (stop count, file count, and any attention flags).

6. **Clean up (always).** Always run cleanup when done — including on failure
   or error — so no detached worktree or temporary ref is left behind:

   ```bash
   scripts/cleanup.sh "<runDir>"
   ```

   Cleanup removes only the temporary worktree and `refs/gvo/pr-guide/*` refs;
   the cached `guide.json`, `guide.html`, `context.json` and `diff.patch` stay
   in `~/.cache/good-vibes-only/pr-guide/` for fast re-opens.
