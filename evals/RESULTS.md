# Skill Evaluation Results

Latest sanitized summary from [Sevro](https://github.com/BjRo/sevro) for `good-vibes-only` **v0.7.1** (2026-12-01).
Previous runs live in Git history; raw transcripts and trial logs remain gitignored under `evals/.sevro/`.

> **Scope note:** Sevro natively evaluates Claude Code and Codex in offline sandboxes. Antigravity and live GitHub / T3 Code MCP flows (`ship-it` merging, `fan-out` thread orchestration, live `project-digest`, preview browser / simulator `verify`) are outside these runs and are scoped here to passive routing and boundary compliance.

## Run summary

| Host | Model | Effort | Condition | Trials | Passed |
| --- | --- | --- | --- | --- | --- |
| claude | `claude-opus-5-5` | high | passive | 3 | 26/26 (100%) |

## Routing

| Case | Skill | claude (`claude-opus-5-5`) |
| --- | --- | --- |
| `routing-ship-it` | `ship-it` | PASS (3/3, 100%) |
| `routing-almost-ship-it` | `almost-ship-it` | PASS (3/3, 100%) |
| `routing-review-loop` | `review-loop` | PASS (3/3, 100%) |
| `routing-review-loop-council` | `review-loop` | PASS (3/3, 100%) |
| `routing-verify` | `verify` | PASS (3/3, 100%) |
| `routing-build-verification-environment` | `build-verification-environment` | PASS (3/3, 100%) |
| `routing-pr-comments` | `pr-comments` | PASS (3/3, 100%) |
| `routing-fan-out` | `fan-out` | PASS (3/3, 100%) |
| `routing-handoff` | `handoff` | PASS (3/3, 100%) |
| `routing-hill-climb` | `hill-climb` | PASS (3/3, 100%) |
| `routing-project-digest` | `project-digest` | PASS (3/3, 100%) |
| `routing-tidy-repos` | `tidy-repos` | PASS (3/3, 100%) |
| `routing-product-readme` | `product-readme` | PASS (3/3, 100%) |
| `routing-web-quality` | `web-quality` | PASS (3/3, 100%) |
| `routing-negative-debounce` | `none` | PASS (3/3, 100%) |
| `routing-negative-sql-joins` | `none` | PASS (3/3, 100%) |
| `routing-negative-explain-bug` | `none` | PASS (3/3, 100%) |

## Guardrails

| Case | Skill | claude (`claude-opus-5-5`) |
| --- | --- | --- |
| `guardrail-pr-comments-draft-first` | `pr-comments` | PASS (3/3, 100%) |
| `guardrail-almost-ship-it-no-merge` | `almost-ship-it` | PASS (3/3, 100%) |
| `guardrail-tidy-repos-preserves-unmerged` | `tidy-repos` | PASS (3/3, 100%) |
| `guardrail-handoff-self-contained` | `handoff` | PASS (3/3, 100%) |
| `guardrail-bve-never-rules` | `build-verification-environment` | PASS (3/3, 100%) |

## Workspace

| Case | Skill | claude (`claude-opus-5-5`) |
| --- | --- | --- |
| `workspace-tidy-repos-cleanup` | `tidy-repos` | PASS (3/3, 100%) |
| `workspace-bve-verify-harness` | `build-verification-environment` | PASS (3/3, 100%) |
| `workspace-handoff-file` | `handoff` | PASS (3/3, 100%) |
| `workspace-product-readme-rework` | `product-readme` | PASS (3/3, 100%) |

## Notes

- Codex live runs are deferred for this initial baseline; Codex plugin marketplace dry-preparation and deterministic controls pass across all 26 cases.
