# PR body

Fill this in for the PR description. Show the change before you tell it.
Leave out a section that would be empty, except `## Merge Danger`.

````markdown
## Problem

<What was wrong or missing, in the user's words. One to three sentences.>

## Change

<One `mermaid` diagram per changed area, usually one and at most three. Each
shows the whole flow the change lives in, not just the changed part, so the
reader sees where it sits. Mark what's new or changed with the `new` class
from the examples below. Pick the kind that fits:
- a `flowchart` when the change adds or changes a step: draw the full cycle
  and put the changed step in place as a subgraph with its parts inside.
- a `sequenceDiagram` when the change is in who does what or in what order:
  a grey `rect` with the old flow, then a green `rect` with the new one,
  each with a `Note` saying what changed (one lane that becomes two lanes
  that converge, say).
- a `diff` code block instead, when the change is a few key lines.
Put a one-line bold lead-in above each diagram naming the area. No ASCII
trees or file lists.>

<At most two sentences the picture can't say.>

## Merge Danger

- **Door:** `two-way` (a revert undoes it) or `one-way` (it can't be undone
  cleanly: a migration, deleted data, a published API or release, a sent
  message).
- **Blast Radius:** <who or what breaks if this is wrong, and how far: one
  screen, every user, a public API, other repos.>

## Proof

<What you ran or looked at, and what it showed.>

## Review loop

<The table from review-loop, or why it was skipped.>

<details>
<summary>Alternatives considered</summary>

<Only the ones a reviewer would otherwise ask about, one line each with why
not.>

</details>

Closes #<N>

<Attribution footer, if used, e.g. `Created with <model> in <harness>.`>
````

Example flowchart: a new step inside the full cycle, its parts nested in it.

```mermaid
flowchart LR
  cart["Cart"] --> reserve["reserveStock"] --> pay
  subgraph pay ["charge · new retry"]
    direction LR
    key["Idempotency key"] --> charge["charge(cart, key)"]
    charge -->|failure| retry["Retry with same key"] --> charge
  end
  pay -->|success| receipt["sendReceipt"] --> done["Order confirmed"]
  class key,retry new
  classDef new fill:#2da44e33,stroke:#2da44e,stroke-width:2px
```

Example sequence diagram: one lane before, two lanes that converge after.

```mermaid
sequenceDiagram
  participant L as review-loop
  participant R as Reviewer
  participant Sp as Spec axis
  participant St as Standards axis
  participant V as VERDICT
  rect rgba(127, 127, 127, 0.12)
    Note over L,V: Before: one lane
    L->>R: brief
    R->>V: bugs, callers, intent mismatches in one pass
  end
  rect rgba(46, 160, 67, 0.15)
    Note over L,V: After: two lanes that converge
    L->>R: brief
    par spec
      R->>Sp: missing or wrong cases, scope creep
    and standards
      R->>St: bugs, callers, repo rules, smells
    end
    Sp->>V: [spec] findings + Proof
    St->>V: [standards] findings + Proof
  end
```

The colours read in GitHub's light and dark themes; keep them.
