# pr-guide

A guided tour of a pull request for the person deciding whether it should land.

**Say:** "guide me through PR 123", "walk me through this PR", "PR guide", or `/pr-guide 123 --post`

Not a code review — a 1-to-8-stop walkthrough of the diff, ordered from contracts and data shapes through implementation, callers, and the mechanical tail. Each stop explains before vs after, flags the rare decisions only a maintainer can make (`tradeoff`, `contract`, `product`, `risk`, `accessibility`), shows syntax-highlighted diff excerpts verified against real `git diff --unified=0` hunks with line-anchored notes, accounts for every changed file, and offers copyable questions about intent.

In T3 Code it renders inline as an interactive light/dark HTML page with `j`/`k` stop navigation; in a plain terminal it writes a self-contained HTML file and prints its path. Pass `--post` to render the same guide as a collapsible GitHub PR comment (routed through `pr-comments` as a draft first) with Files-tab line links, one-click copyable question blocks, a 65,536-character size fallback, and in-place updates on reruns.

Modelled on T3 Code's PR Guide tab ([pingdotgg/t3code](https://github.com/pingdotgg/t3code), MIT License, Copyright (c) 2026 T3 Tools Inc.).

---

Part of [Good Vibes Only](../../../../README.md). The instructions the agent follows are in [SKILL.md](SKILL.md).
