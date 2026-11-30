#!/bin/sh
# Fixture setup for tidy-workspace: creates a merged local branch and an
# unmerged local branch with a unique commit, leaving HEAD on main.
set -eu

git branch -M main

# Create a branch, commit on it, and merge it into main so it is provably merged.
git checkout -q -b feat/old-merged
printf '%s\n' 'export const version = "1.0.0";' > version.js
git add version.js
git commit -q -m "feat: add version constant"
git checkout -q main
git merge -q --no-ff feat/old-merged -m "Merge feat/old-merged"

# Create an unmerged branch with a unique commit that must never be deleted.
git checkout -q -b feat/wip-unmerged
printf '%s\n' 'draft notes for unfinished work' > wip.txt
git add wip.txt
git commit -q -m "wip: unfinished feature"

# Return to main cleanly.
git checkout -q main
