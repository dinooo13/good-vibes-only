# Good Vibes Only

A multi-harness agent plugin repository (Claude Code, Codex and Antigravity)
with one plugin, `good-vibes-only`. Each skill is a folder in
`plugins/good-vibes-only/skills/` with a `SKILL.md` for agents and a
`README.md` for people. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Verify

- `scripts/check-plugins.sh`: both marketplaces, both plugin manifests
  (`plugin.json` and `.claude-plugin/plugin.json`), version sync, skill
  frontmatter and relative links.
- `git ls-files -z '*.sh' | xargs -0 shellcheck`
- `tests/build-verification-environment.sh`: offline tests for `lock.sh`.
- `tests/pr-guide.sh`: offline tests for `pr-guide` (`normalize.mjs`, `render.mjs`, `git-ro.sh`, `prepare.sh` and `cleanup.sh`).
- `claude plugin validate .` and `claude plugin validate plugins/good-vibes-only`
- `agy plugin validate --strict plugins/good-vibes-only` (when `agy` is installed)
- Codex offline load check: `CODEX_HOME=$(mktemp -d) codex plugin marketplace add "$PWD"`
  then `codex plugin add good-vibes-only@good-vibes-only` (when `codex` is installed)
- README images: `scripts/readme-shots.sh` and
  `python3 assets/src/fan-out-diagram.py`, then look at every image in light
  and dark, and at the rendered README on the branch's GitHub page.
- Skill evals (repo-only Sevro suite under `evals/`, Node `>=24.13.0`; never
  shipped in `plugins/good-vibes-only/`):
  - Install once: `npm --prefix evals ci`
  - Offline PR check (dry-prep on Codex + Claude plus deterministic controls):
    `node evals/controls.ts --require-claude`
  - Live runs (uses local CLI logins; add `--baseline` to disable plugin mounts
    for with-skill vs. baseline lift, `--resume` to reuse assessed cases,
    `--semantic-host codex --semantic-model <id>` to include `sevro.semantic`
    propositions, `--advisory-host codex --advisory-model <id>` for single-judge
    blind Git-diff code-quality scoring 1–5, or `--advisory-council` on
    `--layer coding` for the 3-judge `xhigh` council of `gpt-6.2-sol` +
    `claude-opus-5-5` + `gemini-4-neon`):
    `node evals/run.ts --host claude --model <id> --effort high --trials 3 --jobs 3`
    Run Claude only by default, with the plugin and as a `--baseline`; Codex
    isn't the user's main model. Add Codex runs
    (`--host codex --model <id> --effort high`) only when asked.
  - Publish sanitized summary (pass `--baseline-manifest` alongside `--manifest`
    to include a Baseline vs. With-Skill Lift & Quality table):
    `node evals/report.ts --manifest evals/.sevro/runs/<tag>/manifest.json`
  - Linux prerequisites for native Claude/shell sandboxes: `bubblewrap`, `socat`,
    and on Ubuntu 24.04+ with `kernel.apparmor_restrict_unprivileged_userns = 1`,
    an `/etc/apparmor.d/bwrap` unconfined userns profile (on Ubuntu 26.04+,
    disable the bundled `/etc/apparmor.d/bwrap-userns-restrict` profile via
    `/etc/apparmor.d/disable/` so Claude's nested `apply-seccomp` sandbox keeps
    userns capabilities).

## Ship

- **Verify:** the checks above. CI runs all of them except Codex live/load, live
  Sevro model trials, and the README images (Antigravity runs without `--strict`
  in CI; Sevro runs `--dry` and deterministic controls in CI).
- **Review:** skip review-loop. The user reviews every PR here themselves.
- **Merge:** rebase only (`gh pr merge --rebase`). GitHub deletes the branch.
  Bump `version` in both `plugins/good-vibes-only/plugin.json` and
  `plugins/good-vibes-only/.claude-plugin/plugin.json` when a skill's behaviour
  changes: minor for new or changed behaviour, patch for fixes.
- **After merge:** update the plugin on every machine the user works on, as
  their own instructions list them, for each installed harness:
  - Claude Code: `claude plugin marketplace update good-vibes-only && claude plugin update good-vibes-only@good-vibes-only`
  - Codex: `codex plugin marketplace upgrade good-vibes-only` (when installed)
  - Antigravity: `agy plugin install https://github.com/dinooo13/good-vibes-only/tree/main/plugins/good-vibes-only` (when installed)
  Name any machine you couldn't reach.
- **Live check:** on each machine, each installed CLI (`claude plugin list`,
  `codex plugin list`, `agy plugin list`) shows the new version.
