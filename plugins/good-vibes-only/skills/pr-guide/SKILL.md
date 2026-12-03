---
name: pr-guide
description: >-
  Write a guided tour of a GitHub pull request for the person deciding whether
  it should land, shown as an interactive HTML page (inline in T3 Code, or a
  self-contained HTML file path in a plain terminal) and optionally posted as a
  collapsible GitHub PR comment with `--post`. Covers 1 to 8 ordered stops with
  hunk-verified diff excerpts, attention flags, line-anchored notes, file
  coverage, and copyable intent questions — not a code review. Use when the
  user says "guide me through PR 123", "PR guide", "walk me through this PR",
  "tour of this change", or "/pr-guide".
---

# PR guide

Write an ordered guided tour of a GitHub pull request so a maintainer can
decide whether it should land. This is not a code review (for code review, use
`review-loop`): do not hunt for bugs or nitpick style. Explain before vs after,
how the pieces fit together, and the few calls only the maintainer can make.

Modelled on T3 Code's PR Guide tab (`pingdotgg/t3code`, MIT). GitHub PRs only;
stacked PRs and inline review comments are out of scope.

## Scripts

All paths below are relative to this skill's directory:

- [scripts/prepare.sh](scripts/prepare.sh): fetch PR metadata, settled review
  threads, `## PR guide` repo preferences, merge-base, a detached worktree with
  hooks off, `change.json` (`--unified=0` hunks), and `diff.patch`.
- [scripts/git-ro.sh](scripts/git-ro.sh): read-only git wrapper (`diff`, `log`,
  `show` only; blocks `--output`, `-o`, `--ext-diff`, `-c`).
- [scripts/normalize.mjs](scripts/normalize.mjs): clamp and merge excerpts to
  real `--unified=0` hunks (max 25 lines), drop out-of-range notes, deduplicate
  files, cover uncovered files in "Other files", and update cache `latest.json`.
- [scripts/render.mjs](scripts/render.mjs) + [guide-template.html](guide-template.html):
  render a self-contained light/dark HTML tour with `j`/`k` navigation.
- [scripts/render-md.mjs](scripts/render-md.mjs): render the same guide as a
  GitHub PR comment with collapsed `<details>`, Files-tab diff links, copyable
  `text` question blocks, `<!-- pr-guide:sha=... -->` marker, and 65,536-char
  size fallback.
- [scripts/cleanup.sh](scripts/cleanup.sh): remove the temporary worktree and
  `refs/gvo/pr-guide/*` refs.

## Flow

1. **Prepare.** Run `scripts/prepare.sh <pr-number-or-url>` (omit the argument
   for the current branch's PR; pass `--force` to ignore cache).
   - Guides are cached by head SHA under
     `~/.cache/good-vibes-only/pr-guide/<owner>/<repo>/<number>/`.
   - If `cacheStatus` is `"hit"`, reuse the cached `guide.json`, `context.json`
     and `diff.patch` and jump to step 4 (or step 5 if `guide.html` already
     exists), unless the user asked to regenerate.
   - If `cacheStatus` is `"stale"`, tell the user the cached guide was for
     `previousHeadSha` while the PR is now at `headSha`, and offer to
     regenerate (or proceed with regenerating when they asked for a fresh tour).
   - Repo-specific tone or skip rules come from a `## PR guide` section in the
     repo's `CLAUDE.md` or `AGENTS.md` (already loaded into `context.json`).

2. **Investigate (read-only subagent).** Keep raw diff dumps out of the main
   thread by delegating to a fresh read-only subagent with the prompt in
   [prompt.md](prompt.md), filled from `context.json`.
   - The investigator must never modify files or run write-capable git flags.
   - In **Claude Code**, restrict the investigator to `Read,Grep,Glob` plus
     read-only `Bash(git diff:*)`, `Bash(git log:*)`, `Bash(git show:*)` with
     `Bash(git * --output*)` and `Bash(git * -o *)` denied (or route git calls
     through `scripts/git-ro.sh <worktreeDir> <diff|log|show> ...`).
   - In **Antigravity / T3 Code**, invoke the read-only `research` subagent and
     point it at `<runDir>/context.json`, `<runDir>/change.json`,
     `<runDir>/diff-stat.txt`, `<runDir>/commits.txt`, `<runDir>/diff.patch`
     and `<worktreeDir>`.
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
     errors, staleness notes, or posted comment links.
   - **Elsewhere:** print the absolute path to `<runDir>/guide.html` plus a
     brief one-line summary (stop count, file count, and any attention flags).

6. **Post (opt-in, `--post`).** Render the GitHub Markdown view from the same
   normalized `guide.json`:

   ```bash
   node scripts/render-md.mjs \
     --guide "<runDir>/guide.json" \
     --context "<runDir>/context.json" \
     --diff "<runDir>/diff.patch" \
     --out "<runDir>/comment.md"
   ```

   Follow [pr-comments](../pr-comments/SKILL.md): show the user the draft
   before posting unless they explicitly asked to post without reviewing the
   text first (when posting without prior wording approval, pass
   `--attribution "<model> responding on behalf of <user>"`).

   Update an existing PR guide comment in place instead of creating a duplicate:

   ```bash
   existing_id=$(gh api --paginate "repos/<owner>/<repo>/issues/<number>/comments" \
     --jq '[.[] | select(.body | contains("<!-- pr-guide:sha="))] | last | .id // empty')
   if [ -n "$existing_id" ]; then
     gh api -X PATCH "repos/<owner>/<repo>/issues/comments/$existing_id" \
       -F body=@"<runDir>/comment.md" --jq '.html_url'
   else
     # In T3 Code, prefer pull_request_respond; standalone falls back to gh:
     gh api -X POST "repos/<owner>/<repo>/issues/<number>/comments" \
       -F body=@"<runDir>/comment.md" --jq '.html_url'
   fi
   ```

   Report the comment URL GitHub returns.

7. **Clean up (always).** Always run cleanup when done — including on failure
   or error — so no detached worktree or temporary ref is left behind:

   ```bash
   scripts/cleanup.sh "<runDir>"
   ```

   Cleanup removes only the temporary worktree and `refs/gvo/pr-guide/*` refs;
   the cached `guide.json`, `guide.html`, `context.json` and `diff.patch` stay
   in `~/.cache/good-vibes-only/pr-guide/` for fast re-opens or later `--post`.
