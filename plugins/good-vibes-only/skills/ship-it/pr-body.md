# PR body

Fill this in for the PR description. Show the change before you tell it.
Leave out a section that would be empty, except `## Merge Danger`.

````markdown
## Problem

<What was wrong or missing, in the user's words. One to three sentences.>

## Change

<A `mermaid` code block showing the whole flow the change sits in, not just the
changed part, with what's new or changed marked (a `:::new` class, a
subgraph, or "new" in the label). Pick the kind that fits:
- a `flowchart` for steps or structure: the full pipeline or call path, with
  the new piece in place
- a `sequenceDiagram` for who talks to whom: show before and after when the
  change is in the shape, such as one lane that becomes two
- a `diff` code block instead, when the change is a few key lines
No ASCII trees or file lists.>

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

Example: a retry with an idempotency key, shown inside the whole checkout.

```mermaid
flowchart LR
  cart[Cart] --> reserve[reserveStock]
  reserve --> charge["charge(cart, key)<br/>new: key reused on retry"]:::new
  charge -->|success| receipt["sendReceipt<br/>now only after charge"]:::new
  charge -->|failure| retry[retry with same key]:::new --> charge
  classDef new stroke-width:3px,stroke-dasharray:4 2
```
