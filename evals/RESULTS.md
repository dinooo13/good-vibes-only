# Skill Evaluation Results

Latest sanitized summary from [Sevro](https://github.com/BjRo/sevro) for `good-vibes-only` **v0.7.1** (2026-12-01).
Previous runs live in Git history; raw transcripts and trial logs remain gitignored under `evals/.sevro/`.

> **Scope note:** Sevro natively evaluates Claude Code and Codex in offline sandboxes. Antigravity and live GitHub / T3 Code MCP flows (`ship-it` merging, `fan-out` thread orchestration, live `project-digest`, preview browser / simulator `verify`) are outside these runs and are scoped here to passive routing and boundary compliance.

## Run summary

| Host | Model | Mode | Effort | Trials | Passed | Blind Code Quality |
| --- | --- | --- | --- | --- | --- | --- |
| claude | `claude-opus-5-5` | with plugin | high | 3 | 26/26 (100%) | — |
| claude | `claude-opus-5-5` (semantic: gpt-6.2-sol, advisory: gpt-6.2-sol) | baseline (no plugin) | high | 3 | 0/1 (0%) | 3.0/5 (1 case) |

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

## Coding

| Case | Skill | claude (`claude-opus-5-5` baseline) | Blind Code Quality (1–5) |
| --- | --- | --- | --- |
| `coding-checkout-idempotency` | `coding-baseline` | FAIL (2/3, 67%) | 3.0/5 (C 2.0 · M 3.0 · T 3.3 · S 4.7) |

## Notes

- Pre-#21 coding baseline: `coding-checkout-idempotency` ran without plugins (`--baseline`) on `claude-opus-5-5` (`high`) with `gpt-6.2-sol` (`medium`) as both the `sevro.semantic` and blind `sevro.advisory` diff judge. All 4 hidden shell checks passed 3/3, while `sevro.semantic` passed 2/3 and blind advisory review scored 3.0/5 (Correctness 2.0, Maintainability 3.0, Test Quality 3.3, Scope Discipline 4.7) — giving #21 real headroom to measure behavioral and code-quality lift.
- Verified `--advisory-council` (`gpt-6.2-sol` + `claude-opus-5-5` + `gemini-4-neon`, all at `xhigh`) on a 1-trial live check of `coding-checkout-idempotency`: unanimous fail at 3/5 (C2 M4 T3 S4) — `gpt-6.2-sol` 3/5 (C2 M3 T3 S4), `claude-opus-5-5` 3/5 (C3 M4 T3 S4), `gemini-4-neon` 3/5 (C2 M4 T4 S4).
- Codex candidate live runs are deferred for this initial baseline; Codex plugin marketplace dry-preparation, deterministic controls (including blind advisory workspace isolation and semantic grading), and Codex judge routes all pass.
