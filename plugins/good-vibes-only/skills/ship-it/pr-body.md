# PR body

Fill this in for the PR description. Show the change before you tell it.
Leave out a section that would be empty, except `## Merge Danger`.

````markdown
## Problem

<What was wrong or missing, in the user's words. One to three sentences.>

## Change

<The smallest picture that makes the change clear. Pick one:
- an ASCII call tree of the new or changed path
- a file tree of what was added, changed or removed
- a structural `diff` of the key lines
- pseudocode of the new behaviour>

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

Example of a change picture:

```text
checkout(cart)
├─ reserveStock(cart)        unchanged
├─ charge(cart, idempotencyKey)   ← new key, reused on retry
└─ sendReceipt(order)        now only after charge succeeds
```
