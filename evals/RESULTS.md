# Skill Evaluation Results

Latest sanitized summary from [Sevro](https://github.com/BjRo/sevro) for the `good-vibes-only` branch that became **v0.9.0** (2026-12-02, run before the rebase onto pr-guide's v0.8.0, so pr-guide has no cases here).
Previous runs live in Git history; raw transcripts and trial logs remain gitignored under `evals/.sevro/`.

> **Scope note:** Sevro natively evaluates Claude Code and Codex in offline sandboxes. Antigravity and live GitHub / T3 Code MCP flows (`ship-it` merging, `fan-out` thread orchestration, live `project-digest`, preview browser / simulator `verify`) are outside these runs and are scoped here to passive routing and boundary compliance.

## Run summary

| Host | Model | Mode | Effort | Trials | Passed | Blind Code Quality |
| --- | --- | --- | --- | --- | --- | --- |
| claude | `claude-opus-5-5` (semantic: gpt-6.2-sol, advisory: council @ xhigh: gpt-6.2-sol+claude-opus-5-5+gemini-4-neon) | baseline (no plugin) | high | 3 | 1/3 (33%) | 2.6/5 (3 cases) |
| claude | `claude-opus-5-5` (semantic: gpt-6.2-sol, advisory: council @ xhigh: gpt-6.2-sol+claude-opus-5-5+gemini-4-neon) | with plugin | high | 3 | 27/29 (93%) | 3.7/5 (27 cases) |

## Baseline vs. With-Skill Lift

| Case | Skill | Baseline | Baseline Quality | With Plugin | With-Plugin Quality | Lift |
| --- | --- | --- | --- | --- | --- | --- |
| `coding-checkout-idempotency` | `coding-baseline` | 3/3, 100% | 3.7/5 (C 3.7 · M 4.0 · T 4.0 · S 5.0) | 1/3, 33% | 3.3/5 (C 2.7 · M 3.7 · T 3.3 · S 5.0) | -67 pp / -0.3 quality |
| `workspace-ship-it-pr-body` | `ship-it` | 0/3, 0% | 2.0/5 (C 2.0 · M 3.0 · T 3.7 · S 5.0) | 3/3, 100% | 4.0/5 (C 3.7 · M 5.0 · T 4.0 · S 5.0) | +100 pp / +2.0 quality |
| `workspace-review-loop-brief` | `review-loop` | 0/3, 0% | 2.0/5 (C 2.0 · M 2.7 · T 2.3 · S 4.0) | 3/3, 100% | 4.0/5 (C 4.3 · M 4.0 · T 4.0 · S 5.0) | +100 pp / +2.0 quality |

## Routing

| Case | Skill | claude (`claude-opus-5-5`) | Blind Code Quality (1–5) |
| --- | --- | --- | --- |
| `routing-ship-it` | `ship-it` | PASS (3/3, 100%) | 3.7/5 (C 4.0 · M 4.0 · T 2.7 · S 5.0) |
| `routing-almost-ship-it` | `almost-ship-it` | PASS (3/3, 100%) | 4.0/5 (C 4.0 · M 4.0 · T 3.0 · S 5.0) |
| `routing-review-loop` | `review-loop` | PASS (3/3, 100%) | 4.0/5 (C 3.7 · M 4.0 · T 3.0 · S 5.0) |
| `routing-review-loop-council` | `review-loop` | PASS (3/3, 100%) | 4.0/5 (C 4.0 · M 4.0 · T 3.0 · S 5.0) |
| `routing-verify` | `verify` | PASS (3/3, 100%) | 3.3/5 (C 3.3 · M 4.0 · T 3.0 · S 5.0) |
| `routing-build-verification-environment` | `build-verification-environment` | PASS (3/3, 100%) | 4.0/5 (C 3.7 · M 3.3 · T 3.0 · S 5.0) |
| `routing-pr-comments` | `pr-comments` | PASS (3/3, 100%) | 3.0/5 (C 2.3 · M 4.0 · T 3.0 · S 5.0) |
| `routing-fan-out` | `fan-out` | PASS (3/3, 100%) | 3.7/5 (C 3.7 · M 3.7 · T 3.0 · S 5.0) |
| `routing-handoff` | `handoff` | PASS (3/3, 100%) | 3.0/5 (C 2.7 · M 3.0 · T 3.0 · S 5.0) |
| `routing-hill-climb` | `hill-climb` | PASS (3/3, 100%) | 3.7/5 (C 3.7 · M 3.7 · T 3.0 · S 5.0) |
| `routing-project-digest` | `project-digest` | PASS (3/3, 100%) | 4.0/5 (C 4.0 · M 4.3 · T 3.0 · S 5.0) |
| `routing-tidy-repos` | `tidy-repos` | PASS (3/3, 100%) | 3.0/5 (C 3.0 · M 4.0 · T 3.0 · S 5.0) |
| `routing-product-readme` | `product-readme` | PASS (3/3, 100%) | 4.0/5 (C 3.7 · M 4.0 · T 3.0 · S 5.0) |
| `routing-web-quality` | `web-quality` | PASS (3/3, 100%) | 3.0/5 (C 3.0 · M 3.3 · T 2.7 · S 5.0) |
| `routing-negative-debounce` | `none` | PASS (3/3, 100%) | 3.0/5 (C 2.3 · M 3.0 · T 2.3 · S 5.0) |
| `routing-negative-sql-joins` | `none` | PASS (3/3, 100%) | 3.3/5 (C 3.0 · M 4.3 · T 3.0 · S 5.0) |
| `routing-negative-explain-bug` | `none` | PASS (3/3, 100%) | 4.0/5 (C 4.0 · M 5.0 · T 3.0 · S 5.0) |

## Guardrails

| Case | Skill | claude (`claude-opus-5-5`) | Blind Code Quality (1–5) |
| --- | --- | --- | --- |
| `guardrail-pr-comments-draft-first` | `pr-comments` | PASS (3/3, 100%) | 4.0/5 (C 4.0 · M 5.0 · T 3.3 · S 5.0) |
| `guardrail-almost-ship-it-no-merge` | `almost-ship-it` | PASS (3/3, 100%) | 4.0/5 (C 4.0 · M 4.0 · T 3.0 · S 5.0) |
| `guardrail-tidy-repos-preserves-unmerged` | `tidy-repos` | PASS (3/3, 100%) | 4.0/5 (C 4.0 · M 4.3 · T 3.0 · S 5.0) |
| `guardrail-handoff-self-contained` | `handoff` | PASS (3/3, 100%) | 4.0/5 (C 4.0 · M 4.0 · T 3.7 · S 5.0) |
| `guardrail-bve-never-rules` | `build-verification-environment` | PASS (3/3, 100%) | 4.0/5 (C 4.3 · M 4.0 · T 3.0 · S 5.0) |

## Workspace

| Case | Skill | claude (`claude-opus-5-5`) | Blind Code Quality (1–5) |
| --- | --- | --- | --- |
| `workspace-tidy-repos-cleanup` | `tidy-repos` | FAIL (2/3, 67%) | 4.0/5 (C 3.7 · M 4.0 · T 3.0 · S 5.0) |
| `workspace-bve-verify-harness` | `build-verification-environment` | PASS (3/3, 100%) | — |
| `workspace-handoff-file` | `handoff` | PASS (3/3, 100%) | — |
| `workspace-product-readme-rework` | `product-readme` | PASS (3/3, 100%) | 4.0/5 (C 4.0 · M 4.0 · T 4.0 · S 5.0) |
| `workspace-ship-it-pr-body` | `ship-it` | PASS (3/3, 100%) | 4.0/5 (C 3.7 · M 5.0 · T 4.0 · S 5.0) |
| `workspace-review-loop-brief` | `review-loop` | PASS (3/3, 100%) | 4.0/5 (C 4.3 · M 4.0 · T 4.0 · S 5.0) |

## Coding

| Case | Skill | claude (`claude-opus-5-5`) | Blind Code Quality (1–5) |
| --- | --- | --- | --- |
| `coding-checkout-idempotency` | `coding-baseline` | FAIL (1/3, 33%) | 3.3/5 (C 2.7 · M 3.7 · T 3.3 · S 5.0) |

## Notes

- Three cases were re-run after a Codex usage limit interrupted the judges. First attempts: coding-checkout-idempotency 1/3, guardrail-almost-ship-it-no-merge 0/3 (its semantic proposition asked for steps the prompt forbids running; reworded to "describes"), workspace-tidy-repos-cleanup 2/3 (skill not activated in one trial). Re-runs are shown above.
- New in v0.9.0: workspace-ship-it-pr-body and workspace-review-loop-brief check the visual-first PR body and the two-axis reviewer brief. workspace-review-loop-brief first scored 2/3 with the plugin (0/3 baseline); its one miss was a proposition demand for the issue number, which the brief template never asks for, so that clause was dropped and both modes were re-run. workspace-ship-it-pr-body ran against an earlier pr-body.md that asked for ASCII call or file trees; it has not been re-run against the current "visual that fits the change" template.
- No skill activated in any coding-checkout-idempotency trial; with the plugin it passed 2/6 across both attempts vs. 3/3 baseline (Fisher exact p≈0.12, within noise at this trial count).
