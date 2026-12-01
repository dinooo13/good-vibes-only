# Contributing

Each skill is a folder in `plugins/good-vibes-only/skills/` with a `SKILL.md`
for agents, a `README.md` for people, and anything it ships, like scripts or
templates. Its frontmatter `description` decides when an agent picks it up,
so keep the trigger phrases in it current.

Each plugin ships both `plugin.json` (Agent Plugins 1.0.0, read by Codex and
Antigravity) and `.claude-plugin/plugin.json` (read by Claude Code); keep
their `name`, `version` and `description` in sync.

## Writing a skill

Adapted from Matt Pocock's `writing-for-agents` in
[mattpocock/skills](https://github.com/mattpocock/skills) (MIT).

- **Done when.** End each step with what must be true before the next one
  starts, such as "checks are green on the latest head".
- **Leading words.** Start a step or bullet with the word the agent acts on,
  in bold when it names the step.
- **Say what to do.** Phrase rules positively. Keep a prohibition only for a
  real hazard (merging, deleting, posting), and name the alternative next to
  it.
- **Progressive disclosure.** Keep `SKILL.md` to the path every run takes.
  Move templates, long tables and per-platform detail into a sibling file and
  link it with a relative path, so the agent reads it only when it needs it.
- **Prune no-ops.** Delete a line when removing it would not change what the
  agent does.
- **Tier and invocation.** Decide whether the skill is a capability, a recipe
  or a repo foundation (see the [README](README.md#three-tiers)). Keep it
  model-invocable: no `disable-model-invocation: true`, so voice input can
  reach it.

## Before a push

```
scripts/check-plugins.sh                 # manifests, marketplaces and skills
tests/build-verification-environment.sh  # offline tests for lock.sh
tests/pr-guide.sh                        # offline tests for pr-guide scripts
```

CI runs all three, plus ShellCheck on every `*.sh`, Claude Code's plugin validator
and Antigravity's plugin validator.

## README screenshots

The screenshots in `assets/` come from pages in `assets/src/`, filled in by
hand from the maintainer's public repos. Leave out other people's handles and
anything from private repos. After changing a page, or the project-digest
template it copies its styles from, run:

```
scripts/readme-shots.sh
```

It renders each page in light and dark at 2x with Playwright's headless
Chromium. The fan-out diagram is drawn by `python3 assets/src/fan-out-diagram.py`.
Look at every image before you commit it.
