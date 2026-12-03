#!/bin/bash
# Remove the temporary detached worktree and temporary refs created by prepare.sh.
# Idempotent: safe to call repeatedly, including after partial failures.
#
# Usage: scripts/cleanup.sh <run-dir-or-worktree.json>
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: cleanup.sh <run-dir-or-worktree.json>

Remove the detached temporary git worktree and refs/gvo/pr-guide/* refs
recorded in worktree.json. Safe to run even if already cleaned up.
EOF
}

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
  usage
  exit 0
fi

if [ "$#" -ne 1 ]; then
  usage >&2
  exit 2
fi

target=$1
if [ -d "$target" ]; then
  state_file="$target/worktree.json"
else
  state_file=$target
fi

if [ ! -f "$state_file" ]; then
  exit 0
fi

repo_root=$(jq -r '.repoRoot // ""' "$state_file" 2>/dev/null || true)
worktree_dir=$(jq -r '.worktreeDir // ""' "$state_file" 2>/dev/null || true)
worktree_parent=$(jq -r '.worktreeParentDir // ""' "$state_file" 2>/dev/null || true)

if [ -n "$repo_root" ] && [ -d "$repo_root" ] && [ -n "$worktree_dir" ]; then
  git -C "$repo_root" worktree remove --force "$worktree_dir" >/dev/null 2>&1 || true
fi

if [ -n "$worktree_dir" ] && [ -d "$worktree_dir" ]; then
  rm -rf "$worktree_dir"
fi

if [ -n "$worktree_parent" ] && [ -d "$worktree_parent" ]; then
  case "$(basename "$worktree_parent")" in
    pr-guide-wt.*)
      rm -rf "$worktree_parent"
      ;;
  esac
fi

if [ -n "$repo_root" ] && [ -d "$repo_root" ]; then
  while IFS= read -r ref; do
    [ -n "$ref" ] || continue
    case "$ref" in
      refs/gvo/pr-guide/*)
        git -C "$repo_root" update-ref -d "$ref" >/dev/null 2>&1 || true
        ;;
    esac
  done < <(jq -r '.tempRefs[]? // empty' "$state_file" 2>/dev/null || true)
  git -C "$repo_root" worktree prune >/dev/null 2>&1 || true
fi

rm -f "$state_file"
