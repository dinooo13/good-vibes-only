# PR body

Fill this in for the PR description. Show the change before you tell it.
Leave out a section that would be empty, except `## Merge Danger`.

````markdown
## Problem

<What was wrong or missing, in the user's words. One to three sentences.>

## Change

<The visual that fits the change, one per changed area (usually one, at
most three), each under a one-line bold lead-in naming the area. Ask what a
reviewer needs to see, then pick:
- UI or anything on screen: before and after screenshots, or a short
  recording for a flow (attach them with `gh ... --attach`).
- A step added to or changed in a flow: a `mermaid` flowchart of the whole
  cycle with the changed step nested and highlighted in place (first
  example below).
- Who does what, or in what order: a `mermaid` sequence diagram with the old
  flow and the new one side by side in time (second example below).
- Output, a CLI, an error message or a prompt: the before and after text in
  code blocks.
- Data, config, a schema or a rename: a `diff` of the key lines, or a small
  before/after table.
- Performance or size: a table of the numbers before and after.
Show where the change sits, not just the changed part. Leave out file lists
and ASCII trees; the diff already shows the files.>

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

Two Mermaid examples, for when a diagram is the right fit. A flowchart with
a new step inside the full cycle, its parts nested in it:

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

A sequence diagram with one lane before and two lanes that converge after:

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

The colours read in GitHub's light and dark themes; reuse them.
